import fs from 'fs';
import path from 'path';
import ExcelJS from 'exceljs';
import { config } from '../config';
import { formatDateTime } from '../utils/dates';
import { getSettings } from './settings.service';

export type ReportColumn = { header: string; key: string; width: number; text?: boolean; wrap?: boolean };

const BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FFBFBFBF' } },
  left: { style: 'thin', color: { argb: 'FFBFBFBF' } },
  bottom: { style: 'thin', color: { argb: 'FFBFBFBF' } },
  right: { style: 'thin', color: { argb: 'FFBFBFBF' } },
};

/**
 * Rapor başlığının sol üstüne uygulama logosunu ekler.
 * Ayarlar'dan yüklenen logo (PNG/JPG) varsa o, yoksa varsayılan logo (frontend/dist/logo.png) kullanılır.
 * Excel'in desteklemediği biçimlerde (WEBP) logo eklenmez; rapor yine oluşturulur.
 */
function addLogo(wb: ExcelJS.Workbook, ws: ExcelJS.Worksheet, customLogo: string | null | undefined) {
  try {
    let image: { buffer: Buffer; extension: 'png' | 'jpeg' } | null = null;
    if (customLogo) {
      const m = /^data:image\/(png|jpeg);base64,(.+)$/.exec(customLogo);
      if (m) image = { extension: m[1] as 'png' | 'jpeg', buffer: Buffer.from(m[2], 'base64') };
    } else {
      const file = path.join(config.frontendDist, 'logo.png');
      if (fs.existsSync(file)) image = { extension: 'png', buffer: fs.readFileSync(file) };
    }
    if (!image) return;
    // ExcelJS tipleri eski Buffer tanımını bekliyor
    const id = wb.addImage({ buffer: image.buffer as unknown as ExcelJS.Buffer, extension: image.extension });
    ws.addImage(id, { tl: { col: 0.1, row: 0.1 }, ext: { width: 76, height: 76 }, editAs: 'oneCell' });
  } catch {
    // Logo eklenemezse rapor logosuz oluşturulur
  }
}

/** Kurumsal biçimli Excel raporu oluşturur */
export async function buildReport(opts: {
  title: string;
  sheetName: string;
  columns: ReportColumn[];
  rows: Record<string, unknown>[];
  subtitle?: string;
}): Promise<Buffer> {
  const settings = await getSettings();
  const wb = new ExcelJS.Workbook();
  wb.creator = settings.libraryName || 'Kütüphane Yönetim Sistemi';
  wb.created = new Date();
  const ws = wb.addWorksheet(opts.sheetName.slice(0, 31), {
    pageSetup: {
      paperSize: 9,
      orientation: opts.columns.length > 5 ? 'landscape' : 'portrait',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.3, footer: 0.3 },
    },
    headerFooter: { oddFooter: '&LSayfa &P / &N&R&D' },
  });

  const colCount = opts.columns.length;
  ws.columns = opts.columns.map((c) => ({ key: c.key, width: c.width }));

  const lastCol = ws.getColumn(colCount).letter;
  const titleRows: [string, number, boolean][] = [
    [(settings.schoolName || 'OKUL ADI').toLocaleUpperCase('tr-TR'), 14, true],
    [settings.libraryName || 'Okul Kütüphanesi', 12, false],
    [opts.title, 13, true],
  ];
  titleRows.forEach(([text, size, bold], i) => {
    const r = i + 1;
    ws.mergeCells(`A${r}:${lastCol}${r}`);
    const cell = ws.getCell(`A${r}`);
    cell.value = text;
    cell.font = { name: 'Calibri', size, bold };
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
    ws.getRow(r).height = size + 8;
  });
  addLogo(wb, ws, settings.schoolLogo);
  ws.mergeCells(`A4:${lastCol}4`);
  const info = ws.getCell('A4');
  info.value = `Rapor Tarihi: ${formatDateTime(new Date())}    |    Kayıt Sayısı: ${opts.rows.length}${opts.subtitle ? `    |    ${opts.subtitle}` : ''}`;
  info.font = { name: 'Calibri', size: 10, color: { argb: 'FF555555' } };
  info.alignment = { horizontal: 'center' };

  const headerRowNo = 6;
  const header = ws.getRow(headerRowNo);
  opts.columns.forEach((c, i) => {
    const cell = header.getCell(i + 1);
    cell.value = c.header;
    cell.font = { name: 'Calibri', size: 11, bold: true };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE7E7E7' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = BORDER;
  });
  header.height = 22;

  opts.rows.forEach((row, idx) => {
    const r = ws.getRow(headerRowNo + 1 + idx);
    opts.columns.forEach((c, i) => {
      const cell = r.getCell(i + 1);
      const v = row[c.key];
      cell.value = c.text ? (v == null ? '' : String(v)) : (v as ExcelJS.CellValue) ?? '';
      if (c.text) cell.numFmt = '@';
      cell.font = { name: 'Calibri', size: 11 };
      cell.border = BORDER;
      cell.alignment = { vertical: 'middle', horizontal: c.key === 'rowNo' ? 'center' : 'left', wrapText: c.wrap === true };
    });
  });

  ws.autoFilter = {
    from: { row: headerRowNo, column: 1 },
    to: { row: headerRowNo + Math.max(opts.rows.length, 1), column: colCount },
  };
  ws.views = [{ state: 'frozen', ySplit: headerRowNo }];
  ws.pageSetup.printTitlesRow = `${headerRowNo}:${headerRowNo}`;

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf as ArrayBuffer);
}

/** Toplu kitap ekleme şablonu */
export async function buildImportTemplate(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Kitaplar');
  ws.columns = [
    { header: 'Kitap Adı', key: 'name', width: 45 },
    { header: 'Yazar Adı', key: 'author', width: 30 },
    { header: 'Kitap Barkod Kodu', key: 'barcode', width: 24, style: { numFmt: '@' } },
    { header: 'Tür', key: 'type', width: 20 },
    { header: 'Raf Numarası', key: 'shelfNumber', width: 16, style: { numFmt: '@' } },
  ];
  const header = ws.getRow(1);
  header.font = { bold: true };
  header.eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE7E7E7' } };
    c.border = BORDER;
  });
  // Barkod ve raf sütunlarını metin biçiminde hazırla (baştaki sıfırlar korunur)
  for (let r = 2; r <= 3000; r++) {
    ws.getCell(`C${r}`).numFmt = '@';
    ws.getCell(`E${r}`).numFmt = '@';
  }
  ws.views = [{ state: 'frozen', ySplit: 1 }];

  const help = wb.addWorksheet('Açıklama');
  help.getColumn(1).width = 100;
  [
    'TOPLU KİTAP EKLEME ŞABLONU',
    '',
    '1. Kitapları "Kitaplar" sayfasına, 2. satırdan başlayarak giriniz.',
    '2. Bütün sütunlar zorunludur: Kitap Adı, Yazar Adı, Kitap Barkod Kodu, Tür ve Raf Numarası. Eksik bilgisi olan satır eklenmez.',
    '3. Tür örnekleri: Roman, Hikâye, Şiir, Tarih. Listede olmayan tür otomatik eklenir. Raf numarası örnekleri: 1, A1, B-05, RAF-12.',
    '4. Barkod ve raf sütunları metin biçimindedir; baştaki sıfırlar korunur (ör. 000123).',
    '5. Aynı barkod dosyada birden fazla kez veya sistemde kayıtlıysa o satır eklenmez.',
    '6. Aynı ad ve yazara sahip kitaplar farklı barkodlarla eklenebilir.',
    '7. Sütun başlıklarını değiştirmeyiniz. Eski şablon kullanıyorsanız Tür ve Raf Numarası sütunlarını ekleyiniz.',
  ].forEach((t, i) => {
    const c = help.getCell(`A${i + 1}`);
    c.value = t;
    if (i === 0) c.font = { bold: true, size: 13 };
  });

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf as ArrayBuffer);
}
