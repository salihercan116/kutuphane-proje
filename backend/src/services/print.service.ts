import fs from 'fs';
import path from 'path';
import PDFDocument from 'pdfkit';
import { config } from '../config';
import { formatDate, formatDateTime } from '../utils/dates';
import { SHELF_NONE_LABEL, trCollator } from '../utils/text';
import { statusText } from '../utils/bookStatus';
import { badRequest } from '../utils/errors';
import { SHELF_NONE } from '../validators/book.validator';
import { collectBooks, describeFilter, type BookFilter } from './book.service';
import { getSettings } from './settings.service';

/**
 * YAZDIRILABİLİR ENVANTER
 * Yazdırma önizlemesi (JSON) ve PDF aynı veriyi kullanır. Öğrenci bilgisi İÇERMEZ.
 */

export type PrintKind = 'all' | 'shelf' | 'available' | 'loaned' | 'damaged' | 'lost' | 'meb' | 'filtered';

export const PRINT_KINDS: { kind: PrintKind; title: string; description: string }[] = [
  { kind: 'all', title: 'Tüm Kitaplar', description: 'Kayıtlı bütün kitaplar, kitap adına göre.' },
  { kind: 'shelf', title: 'Raf Bazlı Envanter', description: 'Kitaplar raf numarasına göre gruplanır; tek raf da seçilebilir.' },
  { kind: 'available', title: 'Kütüphanede Bulunan Kitaplar', description: 'Şu anda rafta bulunan sağlam kitaplar.' },
  { kind: 'loaned', title: 'Ödünç Verilen Kitaplar', description: 'Öğrencide bulunan kitaplar (öğrenci bilgisi yazılmaz).' },
  { kind: 'damaged', title: 'Hasarlı Kitaplar', description: 'Hasarlı olarak işaretlenen kitaplar.' },
  { kind: 'lost', title: 'Kayıp Kitaplar', description: 'Kayıp olarak işaretlenen kitaplar.' },
  { kind: 'meb', title: 'MEB Envanter Listesi', description: 'Milli Eğitim sütun yapısı: Sıra No, Kitap Adı, Yazar Adı, Kitap Barkod Kodu.' },
];

export type PrintColumn = { key: string; header: string; weight: number; align?: 'left' | 'center' };

const FULL_COLS: PrintColumn[] = [
  { key: 'rowNo', header: 'Sıra No', weight: 6, align: 'center' },
  { key: 'name', header: 'Kitap Adı', weight: 32 },
  { key: 'author', header: 'Yazar Adı', weight: 20 },
  { key: 'barcode', header: 'Barkod Kodu', weight: 14 },
  { key: 'shelf', header: 'Raf Numarası', weight: 11 },
  { key: 'status', header: 'Kitap Durumu', weight: 17 },
];

/** MEB rapor sütun yapısı (Excel raporu ile aynı; değiştirilmez) */
const MEB_COLS: PrintColumn[] = [
  { key: 'rowNo', header: 'Sıra No', weight: 8, align: 'center' },
  { key: 'name', header: 'Kitap Adı', weight: 44 },
  { key: 'author', header: 'Yazar Adı', weight: 28 },
  { key: 'barcode', header: 'Kitap Barkod Kodu', weight: 20 },
];

export type PrintRow = { rowNo: number; name: string; author: string; barcode: string; shelf: string; status: string };
export type PrintGroup = { title: string | null; rows: PrintRow[] };

export type PrintData = {
  title: string;
  subtitle: string;
  schoolName: string;
  libraryName: string;
  generatedAt: string;
  date: string;
  total: number;
  filters: string[];
  columns: PrintColumn[];
  groups: PrintGroup[];
  logo: string | null;
};

const EMPTY_FILTER: BookFilter = { field: 'all', status: 'all', sort: 'name_asc' };

/** Raporda kullanılacak logo: Ayarlar'daki okul logosu, yoksa uygulamanın MEB logosu */
async function logoDataUri(custom: string | null): Promise<string | null> {
  if (custom && /^data:image\/(png|jpeg);base64,/.test(custom)) return custom;
  try {
    const file = path.join(config.frontendDist, 'logo.png');
    if (fs.existsSync(file)) return 'data:image/png;base64,' + fs.readFileSync(file).toString('base64');
  } catch {
    /* logosuz devam */
  }
  return null;
}

export async function buildPrintData(kind: PrintKind, filter: BookFilter = EMPTY_FILTER): Promise<PrintData> {
  const settings = await getSettings();
  let f: BookFilter;
  let title: string;
  let filters: string[] = [];
  switch (kind) {
    case 'all':
      f = { ...EMPTY_FILTER };
      title = 'Kütüphane Envanter Listesi';
      break;
    case 'shelf':
      f = { ...EMPTY_FILTER, shelf: filter.shelf, sort: 'shelf_asc' };
      title = 'Kütüphane Envanter Listesi – Raf Bazlı';
      if (filter.shelf) filters.push(`Raf: ${filter.shelf === SHELF_NONE ? SHELF_NONE_LABEL : filter.shelf}`);
      break;
    case 'available':
      f = { ...EMPTY_FILTER, status: 'AVAILABLE' };
      title = 'Kütüphane Envanter Listesi – Kütüphanede Bulunan Kitaplar';
      break;
    case 'loaned':
      f = { ...EMPTY_FILTER, status: 'LOANED' };
      title = 'Kütüphane Envanter Listesi – Ödünç Verilen Kitaplar';
      break;
    case 'damaged':
      f = { ...EMPTY_FILTER, status: 'DAMAGED' };
      title = 'Kütüphane Envanter Listesi – Hasarlı Kitaplar';
      break;
    case 'lost':
      f = { ...EMPTY_FILTER, status: 'LOST' };
      title = 'Kütüphane Envanter Listesi – Kayıp Kitaplar';
      break;
    case 'meb':
      f = { ...EMPTY_FILTER };
      title = 'Milli Eğitim Kitap Envanter Listesi';
      break;
    case 'filtered':
      f = filter;
      title = 'Kütüphane Envanter Listesi';
      filters = await describeFilter(filter);
      break;
    default:
      throw badRequest('Geçersiz liste türü.');
  }

  const books = await collectBooks(f);
  const rows: PrintRow[] = books.map((b, i) => ({
    rowNo: i + 1,
    name: b.name,
    author: b.author,
    barcode: b.barcode,
    shelf: b.shelfNumber || SHELF_NONE_LABEL,
    status: statusText(b),
  }));

  let groups: PrintGroup[];
  if (kind === 'shelf' && !filter.shelf) {
    // Raflara göre gruplanır; sıra numarası liste boyunca devam eder
    const map = new Map<string, PrintRow[]>();
    for (const r of rows) {
      const list = map.get(r.shelf) ?? [];
      list.push(r);
      map.set(r.shelf, list);
    }
    groups = [...map.entries()]
      .sort(([a], [b]) => (a === b ? 0 : a === SHELF_NONE_LABEL ? 1 : b === SHELF_NONE_LABEL ? -1 : trCollator.compare(a, b)))
      .map(([shelf, list]) => ({ title: shelf === SHELF_NONE_LABEL ? SHELF_NONE_LABEL : `Raf ${shelf} (${list.length} kitap)`, rows: list }));
    let n = 0;
    for (const g of groups) for (const r of g.rows) r.rowNo = ++n;
  } else {
    groups = [{ title: null, rows }];
  }

  const now = new Date();
  return {
    title,
    subtitle: PRINT_KINDS.find((k) => k.kind === kind)?.title ?? 'Filtrelenmiş Liste',
    schoolName: settings.schoolName || '',
    libraryName: settings.libraryName || '',
    generatedAt: formatDateTime(now),
    date: formatDate(now),
    total: rows.length,
    filters,
    columns: kind === 'meb' ? MEB_COLS : FULL_COLS,
    groups,
    logo: await logoDataUri(settings.schoolLogo),
  };
}

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

/** Türkçe karakterleri (ğ, ş, ı, İ, ç, ö, ü) eksiksiz gösteren Windows yazı tipi */
export function findFonts(): { regular: string; bold: string } | null {
  const dir = path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts');
  const pairs: [string, string][] = [
    ['arial.ttf', 'arialbd.ttf'],
    ['segoeui.ttf', 'segoeuib.ttf'],
    ['tahoma.ttf', 'tahomabd.ttf'],
    ['calibri.ttf', 'calibrib.ttf'],
    ['verdana.ttf', 'verdanab.ttf'],
  ];
  for (const [r, b] of pairs) {
    const regular = path.join(dir, r);
    const bold = path.join(dir, b);
    if (fs.existsSync(regular)) return { regular, bold: fs.existsSync(bold) ? bold : regular };
  }
  return null;
}

export async function buildPdf(data: PrintData, orientation: 'portrait' | 'landscape'): Promise<Buffer> {
  const fonts = findFonts();
  if (!fonts) throw badRequest('PDF oluşturmak için gerekli Türkçe yazı tipi bu bilgisayarda bulunamadı.');

  const margin = 36;
  const doc = new PDFDocument({
    size: 'A4',
    layout: orientation,
    margins: { top: margin, bottom: margin + 14, left: margin, right: margin },
    bufferPages: true,
    autoFirstPage: true,
    info: {
      Title: data.title,
      Author: data.schoolName || 'Kütüphane Yönetim Sistemi',
      Creator: 'Kütüphane Yönetim Sistemi',
      CreationDate: new Date(),
    },
  });
  doc.registerFont('R', fonts.regular);
  doc.registerFont('B', fonts.bold);

  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const pageW = doc.page.width;
  const pageH = doc.page.height;
  const contentW = pageW - margin * 2;
  const bottomLimit = pageH - margin - 18;
  const totalWeight = data.columns.reduce((s, c) => s + c.weight, 0);
  const widths = data.columns.map((c) => (c.weight / totalWeight) * contentW);
  const PAD = 4;
  const FONT_SIZE = 9;

  // ---- Başlık (yalnızca ilk sayfada) ----
  let y = margin;
  const logoSize = 54;
  if (data.logo) {
    try {
      const buf = Buffer.from(data.logo.split(',')[1], 'base64');
      doc.image(buf, margin, y, { fit: [logoSize, logoSize] });
    } catch {
      /* logo çizilemezse başlık logosuz devam eder */
    }
  }
  const textX = margin + logoSize + 10;
  const textW = contentW - (logoSize + 10) * 2;
  doc.fillColor('#000000');
  doc.font('B').fontSize(13).text((data.schoolName || '').toLocaleUpperCase('tr-TR'), textX, y + 2, { width: textW, align: 'center' });
  if (data.libraryName) doc.font('R').fontSize(10).text(data.libraryName, textX, doc.y + 1, { width: textW, align: 'center' });
  doc.font('B').fontSize(12).text(data.title, textX, doc.y + 3, { width: textW, align: 'center' });
  y = Math.max(doc.y, margin + logoSize) + 8;

  doc.font('R').fontSize(9);
  const info = `Tarih: ${data.generatedAt}     Toplam Kitap: ${data.total}`;
  doc.text(info, margin, y, { width: contentW, align: 'left' });
  y = doc.y + 2;
  const filterText = data.filters.length ? `Uygulanan Filtreler: ${data.filters.join('  ·  ')}` : 'Uygulanan Filtreler: Yok';
  doc.text(filterText, margin, y, { width: contentW, align: 'left' });
  y = doc.y + 8;

  // ---- Tablo ----
  const drawHeader = () => {
    doc.font('B').fontSize(FONT_SIZE);
    const h = Math.max(...data.columns.map((c, i) => doc.heightOfString(c.header, { width: widths[i] - PAD * 2 }))) + PAD * 2;
    let x = margin;
    doc.save();
    doc.rect(margin, y, contentW, h).fillAndStroke('#E6E6E6', '#000000');
    doc.restore();
    doc.fillColor('#000000');
    data.columns.forEach((c, i) => {
      doc.rect(x, y, widths[i], h).lineWidth(0.6).stroke('#000000');
      doc.text(c.header, x + PAD, y + PAD, { width: widths[i] - PAD * 2, align: 'center' });
      x += widths[i];
    });
    y += h;
    doc.font('R').fontSize(FONT_SIZE);
  };

  const newPage = () => {
    doc.addPage();
    y = margin;
    drawHeader();
  };

  const cellText = (r: PrintRow, key: string) => String((r as unknown as Record<string, unknown>)[key] ?? '');

  drawHeader();
  for (const g of data.groups) {
    if (g.title) {
      doc.font('B').fontSize(FONT_SIZE + 0.5);
      const h = doc.heightOfString(g.title, { width: contentW - PAD * 2 }) + PAD * 2;
      if (y + h + 20 > bottomLimit) newPage();
      doc.save();
      doc.rect(margin, y, contentW, h).fillAndStroke('#F3F3F3', '#000000');
      doc.restore();
      doc.fillColor('#000000').text(g.title, margin + PAD, y + PAD, { width: contentW - PAD * 2 });
      y += h;
      doc.font('R').fontSize(FONT_SIZE);
    }
    for (const r of g.rows) {
      // Uzun kitap adları hücre içinde alt satıra kayar; satır yüksekliği en uzun hücreye göre belirlenir
      const h = Math.max(...data.columns.map((c, i) => doc.heightOfString(cellText(r, c.key) || ' ', { width: widths[i] - PAD * 2 }))) + PAD * 2;
      if (y + h > bottomLimit) newPage();
      let x = margin;
      data.columns.forEach((c, i) => {
        doc.rect(x, y, widths[i], h).lineWidth(0.5).stroke('#000000');
        doc.fillColor('#000000').text(cellText(r, c.key), x + PAD, y + PAD, { width: widths[i] - PAD * 2, align: c.align ?? 'left' });
        x += widths[i];
      });
      y += h;
    }
  }
  if (data.total === 0) {
    doc.font('R').fontSize(10).text('Seçilen ölçütlere uyan kitap bulunamadı.', margin, y + 10, { width: contentW, align: 'center' });
  }

  // ---- Sayfa numaraları ----
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    // Alt bilgi kenar boşluğuna yazılır; pdfkit'in otomatik yeni sayfa açmaması için alt kenar geçici olarak sıfırlanır
    doc.page.margins.bottom = 0;
    doc.font('R').fontSize(8).fillColor('#000000');
    const footerY = pageH - margin;
    doc.text(`${data.schoolName ? data.schoolName + ' – ' : ''}${data.title}`, margin, footerY, { width: contentW / 2, align: 'left', lineBreak: false, height: 10 });
    doc.text(`Sayfa ${i - range.start + 1} / ${range.count}`, margin + contentW / 2, footerY, {
      width: contentW / 2,
      align: 'right',
      lineBreak: false,
      height: 10,
    });
  }
  doc.end();
  return done;
}

export function pdfFileName(kind: PrintKind, date = new Date()) {
  const p = (n: number) => String(n).padStart(2, '0');
  const stamp = `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
  const names: Record<PrintKind, string> = {
    all: 'Tum_Kitaplar',
    shelf: 'Raf_Bazli',
    available: 'Kutuphanedeki_Kitaplar',
    loaned: 'Odunc_Verilen_Kitaplar',
    damaged: 'Hasarli_Kitaplar',
    lost: 'Kayip_Kitaplar',
    meb: 'MEB_Envanter_Listesi',
    filtered: 'Filtrelenmis_Liste',
  };
  return `Kutuphane_Envanter_${names[kind]}_${stamp}.pdf`;
}
