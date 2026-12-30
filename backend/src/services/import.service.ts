import ExcelJS from 'exceljs';
import { prisma } from '../db';
import { badRequest } from '../utils/errors';
import { authorSearchKey, bookSearchKey, cleanText, normalizeSearch } from '../utils/text';
import { bookInputSchema } from '../validators/book.validator';
import { requiredShelfSchema } from '../validators/common';
import { typeNameSchema } from '../validators/type.validator';
import { logActivity } from './activity.service';
import { ensureShelves } from './shelf.service';
import { ensureTypes } from './type.service';

export type ImportRow = {
  rowNumber: number;
  name: string;
  author: string;
  barcode: string;
  shelfNumber: string;
  /** Tür adı; listede yoksa ekleme sırasında oluşturulur */
  type: string;
  valid: boolean;
  errors: string[];
};

/** Excel hücresini metne çevirir; sayısal barkodlarda biçim sıfırlarını korur */
function cellToString(cell: ExcelJS.Cell): string {
  const v = cell.value;
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number') {
    let s = Number.isInteger(v) ? BigInt(Math.round(v)).toString() : String(v);
    const fmt = cell.numFmt || '';
    if (/^0+$/.test(fmt) && s.length < fmt.length) s = s.padStart(fmt.length, '0');
    return s;
  }
  if (typeof v === 'boolean') return v ? 'DOĞRU' : 'YANLIŞ';
  if (v instanceof Date) return v.toLocaleDateString('tr-TR');
  if (typeof v === 'object') {
    if ('richText' in v) return v.richText.map((t) => t.text).join('');
    if ('text' in v && typeof (v as { text: unknown }).text === 'string') return (v as { text: string }).text;
    if ('result' in v) {
      const r = (v as { result?: unknown }).result;
      return r == null ? '' : String(r);
    }
  }
  return String(cell.text ?? '');
}

const MAX_ROWS = 20000;

export async function parseImportFile(buffer: Buffer): Promise<ImportRow[]> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    throw badRequest('Excel dosyası okunamadı. Lütfen .xlsx formatında geçerli bir dosya yükleyin.');
  }
  const ws = wb.worksheets[0];
  if (!ws) throw badRequest('Excel dosyasında sayfa bulunamadı.');

  // Başlık satırını bul (ilk 10 satır)
  let headerRow = 0;
  let cols: { name: number; author: number; barcode: number; shelf?: number; type?: number } = { name: 1, author: 2, barcode: 3 };
  for (let r = 1; r <= Math.min(10, ws.rowCount); r++) {
    const found: Partial<typeof cols> = {};
    ws.getRow(r).eachCell((cell, colNumber) => {
      const t = normalizeSearch(cellToString(cell));
      if (t.includes('barkod')) found.barcode = colNumber;
      else if (/\btur(u)?\b/.test(t)) found.type = colNumber;
      else if (/^raf\b/.test(t) || t.includes(' raf')) found.shelf = colNumber;
      else if (t.includes('yazar')) found.author = colNumber;
      else if (t.includes('kitap') || t === 'ad' || t.includes('eser')) found.name = colNumber;
    });
    if (found.name && found.author && found.barcode) {
      headerRow = r;
      cols = found as typeof cols;
      break;
    }
  }
  if (!headerRow) {
    throw badRequest('Başlık satırı bulunamadı. Dosyada "Kitap Adı", "Yazar Adı" ve "Kitap Barkod Kodu" sütunları olmalıdır.');
  }

  const rows: ImportRow[] = [];
  for (let r = headerRow + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const name = cleanText(cellToString(row.getCell(cols.name)));
    const author = cleanText(cellToString(row.getCell(cols.author)));
    const barcode = cleanText(cellToString(row.getCell(cols.barcode))).replace(/\s/g, '');
    const shelfNumber = cols.shelf ? cleanText(cellToString(row.getCell(cols.shelf))) : '';
    const type = cols.type ? cleanText(cellToString(row.getCell(cols.type))) : '';
    if (!name && !author && !barcode) continue;
    rows.push({ rowNumber: r, name, author, barcode, shelfNumber, type, valid: true, errors: [] });
    if (rows.length > MAX_ROWS) throw badRequest(`Tek dosyada en fazla ${MAX_ROWS} kitap bulunabilir.`);
  }
  if (rows.length === 0) throw badRequest('Excel dosyasında kitap satırı bulunamadı.');
  return rows;
}

/** Satırları doğrular: eksik alan, dosya içi tekrar, sistemde mevcut barkod */
export async function validateRows(rows: ImportRow[]): Promise<ImportRow[]> {
  const counts = new Map<string, number>();
  for (const r of rows) if (r.barcode) counts.set(r.barcode, (counts.get(r.barcode) || 0) + 1);

  const barcodes = [...counts.keys()];
  const existing = new Set<string>();
  for (let i = 0; i < barcodes.length; i += 500) {
    const chunk = barcodes.slice(i, i + 500);
    // Geri Dönüşüm Kutusundaki kitapların barkodları yeni kitaplarda kullanılabilir
    const found = await prisma.book.findMany({ where: { barcode: { in: chunk }, isArchived: false }, select: { barcode: true } });
    found.forEach((b) => existing.add(b.barcode));
  }

  for (const r of rows) {
    r.errors = [];
    if (!r.name) r.errors.push('Kitap adı eksik');
    if (!r.author) r.errors.push('Yazar adı eksik');
    if (!r.barcode) r.errors.push('Barkod eksik');
    if (r.name || r.author || r.barcode) {
      const parsed = bookInputSchema.pick({ name: true, author: true, barcode: true }).safeParse({ name: r.name, author: r.author, barcode: r.barcode });
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          if (!issue.message.includes('zorunludur')) r.errors.push(issue.message);
        }
      }
    }
    if (!r.type) r.errors.push('Tür eksik');
    else {
      const type = typeNameSchema.safeParse(r.type);
      if (!type.success) r.errors.push(...type.error.issues.map((i) => i.message));
    }
    if (!r.shelfNumber) r.errors.push('Raf numarası eksik');
    else {
      const shelf = requiredShelfSchema.safeParse(r.shelfNumber);
      if (shelf.success) r.shelfNumber = shelf.data;
      else r.errors.push(...shelf.error.issues.map((i) => i.message));
    }
    if (r.barcode && (counts.get(r.barcode) || 0) > 1) r.errors.push('Barkod dosyada birden fazla kez geçiyor');
    if (r.barcode && existing.has(r.barcode)) r.errors.push('Barkod sistemde zaten kayıtlı');
    r.valid = r.errors.length === 0;
  }
  return rows;
}

export function summarize(rows: ImportRow[]) {
  const valid = rows.filter((r) => r.valid).length;
  return { total: rows.length, valid, invalid: rows.length - valid };
}

export async function confirmImport(
  input: { name: string; author: string; barcode: string | number; shelfNumber?: string | number | null; type?: string | number | null }[],
  userId: number,
) {
  const rows: ImportRow[] = input.map((r, i) => ({
    rowNumber: i + 1,
    name: cleanText(String(r.name ?? '')),
    author: cleanText(String(r.author ?? '')),
    barcode: cleanText(String(r.barcode ?? '')).replace(/\s/g, ''),
    shelfNumber: cleanText(String(r.shelfNumber ?? '')),
    type: cleanText(String(r.type ?? '')),
    valid: true,
    errors: [],
  }));
  await validateRows(rows);
  const valid = rows.filter((r) => r.valid);
  const skipped = rows.filter((r) => !r.valid).map((r) => ({ barcode: r.barcode, name: r.name, errors: r.errors }));

  let inserted = 0;
  if (valid.length) {
    await prisma.$transaction(
      async (tx) => {
        const logDetails: { field: string; before: string; after: string }[] = [];
        // Excel'de yeni bir tür varsa tür listesine eklenir
        const newTypes: string[] = [];
        const typeIdOf = await ensureTypes(valid.map((r) => r.type), tx, newTypes);
        for (let i = 0; i < valid.length; i += 500) {
          const chunk = valid.slice(i, i + 500);
          const res = await tx.book.createMany({
            data: chunk.map((r) => ({
              name: r.name,
              author: r.author,
              barcode: r.barcode,
              shelfNumber: r.shelfNumber,
              typeId: typeIdOf(r.type),
              status: 'AVAILABLE',
              condition: 'GOOD',
              searchKey: bookSearchKey(r),
              authorKey: authorSearchKey(r.author),
            })),
          });
          inserted += res.count;
        }
        // Excel'de yeni bir raf numarası varsa raf kaydı otomatik oluşturulur
        const names: string[] = [];
        const newShelves = await ensureShelves(
          valid.map((r) => r.shelfNumber),
          tx,
          names,
        );
        const short = (l: string[]) => `${l.length} (${l.slice(0, 15).join(', ')}${l.length > 15 ? ', …' : ''})`;
        if (newShelves) logDetails.push({ field: 'Oluşturulan Yeni Raf', before: '—', after: short(names) });
        if (newTypes.length) logDetails.push({ field: 'Oluşturulan Yeni Tür', before: '—', after: short(newTypes) });
        await logActivity(userId, 'BOOK_IMPORT', `Excel üzerinden ${inserted} kitap eklendi.`, tx, {
          details: [
            { field: 'Eklenen Kitap', before: '—', after: String(inserted) },
            ...(skipped.length ? [{ field: 'Eklenmeyen Satır', before: '—', after: String(skipped.length) }] : []),
            ...logDetails,
          ],
        });
      },
      { timeout: 60000 },
    );
  }
  return { inserted, skippedCount: skipped.length, skipped: skipped.slice(0, 500) };
}
