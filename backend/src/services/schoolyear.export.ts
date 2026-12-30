import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { badRequest } from '../utils/errors';
import { findFonts } from './print.service';
import { mebLogo, summaryRows, type SchoolYearReport } from './schoolyear.service';

/**
 * Kütüphane Faaliyet Raporu çıktıları (Excel ve PDF).
 * A4, beyaz zemin, siyah yazı; grafikler siyah-beyaz ve sade. Yıl raporunda en aktif okuyucular yer alır.
 */

const REPORT_TITLE = 'Kütüphane Faaliyet Raporu';
const THIN = { style: 'thin' as const, color: { argb: 'FF000000' } };
const BORDER: Partial<ExcelJS.Borders> = { top: THIN, left: THIN, bottom: THIN, right: THIN };

function periodLine(r: SchoolYearReport) {
  return r.period.custom ? r.period.title : `${r.period.label} Eğitim Öğretim Yılı (${r.period.fromText} – ${r.period.toText})`;
}

// ---------------------------------------------------------------------------
// EXCEL
// ---------------------------------------------------------------------------

export async function buildSchoolYearExcel(r: SchoolYearReport): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = r.libraryName || 'Kütüphane Yönetim Sistemi';
  wb.created = new Date();
  const ws = wb.addWorksheet('Faaliyet Raporu', {
    pageSetup: {
      paperSize: 9,
      orientation: 'portrait',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      margins: { left: 0.5, right: 0.5, top: 0.6, bottom: 0.6, header: 0.3, footer: 0.3 },
    },
    headerFooter: { oddFooter: `&L${REPORT_TITLE}&RSayfa &P / &N` },
    views: [{ showGridLines: false }],
  });
  ws.columns = [{ width: 8 }, { width: 38 }, { width: 26 }, { width: 18 }, { width: 18 }, { width: 18 }];
  const font = (size = 11, bold = false) => ({ name: 'Calibri', size, bold, color: { argb: 'FF000000' } });

  const merged = (row: number, text: string, size: number, bold: boolean) => {
    ws.mergeCells(`A${row}:F${row}`);
    const c = ws.getCell(`A${row}`);
    c.value = text;
    c.font = font(size, bold);
    c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    ws.getRow(row).height = size + 9;
  };

  merged(1, (r.schoolName || 'OKUL ADI').toLocaleUpperCase('tr-TR'), 14, true);
  merged(2, r.libraryName || 'Okul Kütüphanesi', 11, false);
  merged(3, REPORT_TITLE, 14, true);
  merged(4, periodLine(r), 12, true);
  merged(5, `Rapor Tarihi: ${r.generatedAt}`, 10, false);
  const logo = mebLogo();
  if (logo) {
    const id = wb.addImage({ buffer: logo as unknown as ExcelJS.Buffer, extension: 'png' });
    ws.addImage(id, { tl: { col: 0.1, row: 0.1 }, ext: { width: 80, height: 80 }, editAs: 'oneCell' });
  }

  let row = 7;
  const section = (title: string) => {
    ws.mergeCells(`A${row}:F${row}`);
    const c = ws.getCell(`A${row}`);
    c.value = title;
    c.font = font(12, true);
    ws.getRow(row).height = 20;
    row++;
  };
  const table = (headers: string[], spans: number[], rows: (string | number)[][]) => {
    const write = (values: (string | number)[], header: boolean) => {
      let col = 1;
      values.forEach((v, i) => {
        const span = spans[i];
        if (span > 1) ws.mergeCells(row, col, row, col + span - 1);
        const cell = ws.getCell(row, col);
        cell.value = v;
        cell.font = font(header ? 11 : 11, header);
        cell.alignment = { vertical: 'middle', horizontal: typeof v === 'number' ? 'right' : header ? 'center' : 'left', wrapText: true };
        for (let k = 0; k < span; k++) {
          const cc = ws.getCell(row, col + k);
          cc.border = BORDER;
          if (header) cc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6E6E6' } };
        }
        col += span;
      });
      row++;
    };
    write(headers, true);
    rows.forEach((x) => write(x, false));
    row++;
  };

  if (!r.available) {
    section('Sonuç');
    ws.mergeCells(`A${row}:F${row}`);
    ws.getCell(`A${row}`).value = r.unavailableReason;
    ws.getCell(`A${row}`).font = font(11);
    ws.getCell(`A${row}`).alignment = { wrapText: true };
    ws.getRow(row).height = 32;
    row += 2;
  } else {
    section('Genel Değerlendirme');
    table(
      ['Gösterge', 'Değer', 'Açıklama'],
      [2, 1, 3],
      summaryRows(r).map(([k, v, d]) => [k, v, d]),
    );
    if (r.busiestMonths.length) {
      section('En Yoğun Aylar (Ödünç Verme)');
      table(['Sıra', 'Ay', 'Ödünç Verilen'], [1, 2, 3], r.busiestMonths.map((m, i) => [i + 1, m.label, m.loans]));
    }
    section('Aylık Dağılım');
    table(['Ay', 'Ödünç Verilen', 'İade Alınan', 'Eklenen Kitap'], [2, 2, 1, 1], r.monthly.map((m) => [m.label, m.loans, m.returns, m.added]));
    section('En Çok Ödünç Alınan 10 Kitap');
    table(
      ['Sıra', 'Kitap Adı', 'Yazar Adı', 'Ödünç Sayısı'],
      [1, 2, 2, 1],
      r.topBooks.length ? r.topBooks.map((b) => [b.rank, b.name, b.author, b.count]) : [['', 'Bu dönemde ödünç işlemi yapılmadı.', '', '']],
    );
    if (r.types.length) {
      section('Türlere Göre Ödünç Dağılımı');
      table(['Sıra', 'Tür', 'Ödünç Sayısı'], [1, 4, 1], r.types.map((t, i) => [i + 1, t.name, t.count]));
    }
    if (r.topReaders.length) {
      section('En Aktif 10 Okuyucu');
      table(['Sıra', 'Öğrenci', 'Okul No', 'Ödünç Sayısı'], [1, 2, 2, 1], r.topReaders.map((x) => [x.rank, x.name, x.schoolNo, x.count]));
    }
    if (r.summary?.inventoryCounts != null) {
      section('Kitap Sayımları');
      table(
        ['Tarih', 'Kapsam', 'Durum', 'Beklenen', 'Bulunan', 'Bulunamayan'],
        [1, 1, 1, 1, 1, 1],
        r.counts.length
          ? r.counts.map((c) => [c.date, c.scope, c.status, c.expected, c.found ?? '—', c.missing ?? '—'])
          : [['', 'Bu dönemde kitap sayımı yapılmadı.', '', '', '', '']],
      );
    }
  }
  if (r.notes.length) {
    section('Notlar');
    for (const n of r.notes) {
      ws.mergeCells(`A${row}:F${row}`);
      const c = ws.getCell(`A${row}`);
      c.value = `• ${n}`;
      c.font = font(10);
      c.alignment = { wrapText: true, vertical: 'top' };
      ws.getRow(row).height = 30;
      row++;
    }
  }
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf as ArrayBuffer);
}

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

export async function buildSchoolYearPdf(r: SchoolYearReport): Promise<Buffer> {
  const fonts = findFonts();
  if (!fonts) throw badRequest('PDF oluşturmak için gerekli Türkçe yazı tipi bu bilgisayarda bulunamadı.');
  const margin = 40;
  const doc = new PDFDocument({
    size: 'A4',
    layout: 'portrait',
    margins: { top: margin, bottom: margin + 14, left: margin, right: margin },
    bufferPages: true,
    info: { Title: `${REPORT_TITLE} – ${r.period.label}`, Author: r.schoolName || 'Kütüphane Yönetim Sistemi', Creator: 'Kütüphane Yönetim Sistemi' },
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
  const bottom = pageH - margin - 20;
  let y = margin;
  const ensure = (h: number) => {
    if (y + h > bottom) {
      doc.addPage();
      y = margin;
    }
  };

  // ---- Başlık ----
  const logo = mebLogo();
  const logoSize = 60;
  if (logo) {
    try {
      doc.image(logo, margin, y, { fit: [logoSize, logoSize] });
    } catch {
      /* logo çizilemezse başlık logosuz devam eder */
    }
  }
  const tx = margin + logoSize + 10;
  const tw = contentW - (logoSize + 10) * 2;
  doc.fillColor('#000000');
  doc.font('B').fontSize(13).text((r.schoolName || '').toLocaleUpperCase('tr-TR'), tx, y, { width: tw, align: 'center' });
  if (r.libraryName) doc.font('R').fontSize(10).text(r.libraryName, tx, doc.y + 1, { width: tw, align: 'center' });
  doc.font('B').fontSize(14).text(REPORT_TITLE, tx, doc.y + 3, { width: tw, align: 'center' });
  doc.font('B').fontSize(11).text(periodLine(r), tx, doc.y + 2, { width: tw, align: 'center' });
  y = Math.max(doc.y, margin + logoSize) + 6;
  doc.font('R').fontSize(9).text(`Rapor Tarihi: ${r.generatedAt}`, margin, y, { width: contentW, align: 'right' });
  y = doc.y + 6;
  doc.moveTo(margin, y).lineTo(margin + contentW, y).lineWidth(0.8).stroke('#000000');
  y += 10;

  const heading = (t: string) => {
    ensure(40);
    doc.font('B').fontSize(11.5).fillColor('#000000').text(t, margin, y, { width: contentW });
    y = doc.y + 5;
  };

  const PAD = 4;
  const table = (headers: string[], weights: number[], rows: string[][], align: ('left' | 'right' | 'center')[] = []) => {
    const total = weights.reduce((s, w) => s + w, 0);
    const widths = weights.map((w) => (w / total) * contentW);
    const drawRow = (cells: string[], header: boolean) => {
      doc.font(header ? 'B' : 'R').fontSize(9);
      const h = Math.max(...cells.map((c, i) => doc.heightOfString(c || ' ', { width: widths[i] - PAD * 2 }))) + PAD * 2;
      if (y + h > bottom) {
        doc.addPage();
        y = margin;
        if (!header) drawRow(headers, true);
        doc.font(header ? 'B' : 'R').fontSize(9);
      }
      let x = margin;
      cells.forEach((c, i) => {
        if (header) {
          doc.save();
          doc.rect(x, y, widths[i], h).fill('#E6E6E6');
          doc.restore();
        }
        doc.rect(x, y, widths[i], h).lineWidth(0.5).stroke('#000000');
        doc.fillColor('#000000').text(c, x + PAD, y + PAD, { width: widths[i] - PAD * 2, align: header ? 'center' : align[i] ?? 'left' });
        x += widths[i];
      });
      y += h;
    };
    drawRow(headers, true);
    rows.forEach((row) => drawRow(row, false));
    y += 10;
  };

  /** Dikey çubuk grafik (siyah çubuk, gri kılavuz çizgileri) */
  const barChart = (title: string, labels: string[], values: number[]) => {
    const h = 150;
    ensure(h + 50);
    doc.font('B').fontSize(10).fillColor('#000000').text(title, margin, y, { width: contentW });
    y = doc.y + 4;
    const chartX = margin + 28;
    const chartW = contentW - 28;
    const chartH = h - 34;
    const max = Math.max(1, ...values);
    const step = Math.max(1, Math.ceil(max / 4));
    const top = step * 4;
    doc.font('R').fontSize(7);
    for (let i = 0; i <= 4; i++) {
      const gy = y + chartH - (chartH * i) / 4;
      doc.moveTo(chartX, gy).lineTo(chartX + chartW, gy).lineWidth(0.3).stroke(i === 0 ? '#000000' : '#BBBBBB');
      doc.fillColor('#000000').text(String(step * i), margin, gy - 4, { width: 24, align: 'right' });
    }
    const n = Math.max(1, values.length);
    const slot = chartW / n;
    const bw = Math.min(26, slot * 0.6);
    values.forEach((v, i) => {
      const bh = (v / top) * chartH;
      const bx = chartX + slot * i + (slot - bw) / 2;
      if (bh > 0) doc.rect(bx, y + chartH - bh, bw, bh).fill('#000000');
      if (v > 0) doc.fillColor('#000000').font('R').fontSize(7).text(String(v), bx - 6, y + chartH - bh - 9, { width: bw + 12, align: 'center' });
      const lbl = labels[i];
      doc.fillColor('#000000').font('R').fontSize(6.5).text(lbl, chartX + slot * i, y + chartH + 3, { width: slot, align: 'center' });
    });
    y += h + 4;
  };

  /** Yatay çubuk grafik (ilk 10 kitap) */
  const hBarChart = (title: string, labels: string[], values: number[]) => {
    const rowH = 15;
    const h = Math.max(1, values.length) * rowH + 24;
    ensure(h + 20);
    doc.font('B').fontSize(10).fillColor('#000000').text(title, margin, y, { width: contentW });
    y = doc.y + 4;
    const labelW = contentW * 0.42;
    const barX = margin + labelW + 6;
    const barW = contentW - labelW - 36;
    const max = Math.max(1, ...values);
    values.forEach((v, i) => {
      const ry = y + i * rowH;
      doc.font('R').fontSize(7.5).fillColor('#000000').text(labels[i], margin, ry + 3, { width: labelW, height: rowH, ellipsis: true, lineBreak: false });
      const w = (v / max) * barW;
      doc.rect(barX, ry + 2, Math.max(w, 0.5), rowH - 5).fill('#000000');
      doc.fillColor('#000000').fontSize(7.5).text(String(v), barX + w + 4, ry + 3, { width: 30 });
    });
    y += values.length * rowH + 10;
  };

  if (!r.available) {
    heading('Sonuç');
    doc.font('R').fontSize(10).fillColor('#000000').text(r.unavailableReason || '', margin, y, { width: contentW });
    y = doc.y + 10;
  } else {
    heading('Genel Değerlendirme');
    table(['Gösterge', 'Değer', 'Açıklama'], [36, 16, 48], summaryRows(r).map(([k, v, d]) => [k, v, d]), ['left', 'right', 'left']);
    if (r.busiestMonths.length) {
      heading('En Yoğun Aylar (Ödünç Verme)');
      table(['Sıra', 'Ay', 'Ödünç Verilen'], [12, 50, 38], r.busiestMonths.map((m, i) => [String(i + 1), m.label, String(m.loans)]), ['center', 'left', 'right']);
    }
    const short = r.monthly.map((m) => m.label.replace(/^(\S{3})\S*\s(\d{2})(\d{2})$/, '$1 $3'));
    heading('Grafikler');
    barChart('Aylık Ödünç Verilen Kitap Sayısı', short, r.monthly.map((m) => m.loans));
    barChart('Aylık İade Alınan Kitap Sayısı', short, r.monthly.map((m) => m.returns));
    if (r.topBooks.length) hBarChart('En Çok Ödünç Alınan 10 Kitap', r.topBooks.map((b) => `${b.rank}. ${b.name}`), r.topBooks.map((b) => b.count));
    barChart('Aylık Eklenen Kitap Sayısı', short, r.monthly.map((m) => m.added));
    heading('Aylık Dağılım');
    table(['Ay', 'Ödünç Verilen', 'İade Alınan', 'Eklenen Kitap'], [34, 22, 22, 22], r.monthly.map((m) => [m.label, String(m.loans), String(m.returns), String(m.added)]), [
      'left',
      'right',
      'right',
      'right',
    ]);
    heading('En Çok Ödünç Alınan 10 Kitap');
    table(
      ['Sıra', 'Kitap Adı', 'Yazar Adı', 'Ödünç Sayısı'],
      [8, 46, 30, 16],
      r.topBooks.length ? r.topBooks.map((b) => [String(b.rank), b.name, b.author, String(b.count)]) : [['', 'Bu dönemde ödünç işlemi yapılmadı.', '', '']],
      ['center', 'left', 'left', 'right'],
    );
    if (r.types.length) {
      heading('Türlere Göre Ödünç Dağılımı');
      table(['Sıra', 'Tür', 'Ödünç Sayısı'], [8, 76, 16], r.types.map((t, i) => [String(i + 1), t.name, String(t.count)]), ['center', 'left', 'right']);
    }
    if (r.topReaders.length) {
      heading('En Aktif 10 Okuyucu');
      table(['Sıra', 'Öğrenci', 'Okul No', 'Ödünç Sayısı'], [8, 46, 30, 16], r.topReaders.map((x) => [String(x.rank), x.name, x.schoolNo, String(x.count)]), ['center', 'left', 'left', 'right']);
    }
    if (r.summary?.inventoryCounts != null) {
      heading('Kitap Sayımları');
      table(
        ['Tarih', 'Kapsam', 'Durum', 'Beklenen', 'Bulunan', 'Bulunamayan'],
        [15, 22, 17, 15, 15, 16],
        r.counts.length
          ? r.counts.map((c) => [c.date, c.scope, c.status, String(c.expected), c.found == null ? '—' : String(c.found), c.missing == null ? '—' : String(c.missing)])
          : [['', 'Bu dönemde kitap sayımı yapılmadı.', '', '', '', '']],
        ['left', 'left', 'left', 'right', 'right', 'right'],
      );
    }
  }
  if (r.notes.length) {
    heading('Notlar');
    doc.font('R').fontSize(9).fillColor('#000000');
    for (const n of r.notes) {
      ensure(30);
      doc.text(`• ${n}`, margin, y, { width: contentW });
      y = doc.y + 3;
    }
  }

  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    doc.page.margins.bottom = 0;
    doc.font('R').fontSize(8).fillColor('#000000');
    const fy = pageH - margin;
    doc.text(`${r.schoolName ? r.schoolName + ' – ' : ''}${REPORT_TITLE} (${r.period.label})`, margin, fy, { width: contentW * 0.7, align: 'left', lineBreak: false, height: 10 });
    doc.text(`Sayfa ${i - range.start + 1} / ${range.count}`, margin + contentW * 0.7, fy, { width: contentW * 0.3, align: 'right', lineBreak: false, height: 10 });
  }
  doc.end();
  return done;
}
