import { Prisma } from '@prisma/client';
import { prisma } from '../db';
import { badRequest } from '../utils/errors';
import { dateStamp, endOfDay, formatDate, overdueDays, startOfDay } from '../utils/dates';
import { SHELF_NONE_LABEL, trCollator } from '../utils/text';
import { statusText, statusWhere, DISPLAY_STATUS_LABEL, type DisplayStatus } from '../utils/bookStatus';
import { SHELF_NONE } from '../validators/book.validator';
import { buildReport, ReportColumn } from './excel.service';

export type ReportType = 'meb' | 'inventory' | 'all' | 'available' | 'loaned' | 'overdue' | 'returned' | 'range';
export type ReportOptions = { from?: string; to?: string; status?: DisplayStatus; shelf?: string };

export const REPORT_TYPES: { type: ReportType; title: string; description: string; containsStudentData: boolean }[] = [
  { type: 'meb', title: 'Milli Eğitim Kitap Envanter Raporu', description: 'Sıra No, Kitap Adı, Yazar Adı, Kitap Barkod Kodu. Öğrenci bilgisi içermez.', containsStudentData: false },
  { type: 'inventory', title: 'Ayrıntılı Kitap Envanter Raporu', description: 'Sıra No, Kitap Adı, Yazar Adı, Kitap Barkod Kodu, Raf Numarası ve Kitap Durumu. Raf ve durum filtresi uygulanabilir. Öğrenci bilgisi içermez.', containsStudentData: false },
  { type: 'all', title: 'Tüm Kitaplar', description: 'Sistemde kayıtlı bütün kitaplar ve durumları. Durum filtresi uygulanabilir.', containsStudentData: false },
  { type: 'available', title: 'Kütüphanede Bulunan Kitaplar', description: 'Şu anda rafta bulunan kitaplar.', containsStudentData: false },
  { type: 'loaned', title: 'Ödünç Verilen Kitaplar', description: 'Öğrencide bulunan kitaplar ve öğrenci bilgileri.', containsStudentData: true },
  { type: 'overdue', title: 'İade Süresi Geçen Kitaplar', description: 'Planlanan iade tarihi geçmiş ödünç işlemleri.', containsStudentData: true },
  { type: 'returned', title: 'İade Edilen Kitaplar', description: 'Tamamlanmış ödünç işlemleri.', containsStudentData: true },
  { type: 'range', title: 'Tarih Aralığına Göre Ödünç İşlemleri', description: 'Seçilen tarihler arasında yapılan ödünç işlemleri.', containsStudentData: true },
];

const bookCols: ReportColumn[] = [
  { header: 'Sıra No', key: 'rowNo', width: 9 },
  { header: 'Kitap Adı', key: 'name', width: 48 },
  { header: 'Yazar Adı', key: 'author', width: 32 },
  { header: 'Kitap Barkod Kodu', key: 'barcode', width: 22, text: true },
];

const loanCols: ReportColumn[] = [
  { header: 'Sıra No', key: 'rowNo', width: 8 },
  { header: 'Kitap Adı', key: 'name', width: 40 },
  { header: 'Yazar Adı', key: 'author', width: 26 },
  { header: 'Kitap Barkod Kodu', key: 'barcode', width: 20, text: true },
  { header: 'Öğrenci Adı', key: 'firstName', width: 18 },
  { header: 'Öğrenci Soyadı', key: 'lastName', width: 18 },
  { header: 'Okul Numarası', key: 'schoolNumber', width: 14, text: true },
  { header: 'Verilme Tarihi', key: 'loanDate', width: 15 },
  { header: 'Planlanan İade Tarihi', key: 'dueDate', width: 18 },
  { header: 'İade Tarihi', key: 'returnDate', width: 15 },
  { header: 'Gecikme (Gün)', key: 'delay', width: 13 },
  { header: 'Durum', key: 'status', width: 18 },
];

async function bookRows(where: Prisma.BookWhereInput, byShelf = false) {
  const books = await prisma.book.findMany({
    where: { isArchived: false, ...where },
    select: { name: true, author: true, barcode: true, status: true, condition: true, shelfNumber: true },
  });
  const byName = (a: (typeof books)[number], b: (typeof books)[number]) => trCollator.compare(a.name, b.name) || trCollator.compare(a.barcode, b.barcode);
  books.sort(
    byShelf
      ? (a, b) =>
          (a.shelfNumber === b.shelfNumber ? 0 : a.shelfNumber == null ? 1 : b.shelfNumber == null ? -1 : trCollator.compare(a.shelfNumber, b.shelfNumber)) ||
          byName(a, b)
      : byName,
  );
  return books.map((b, i) => ({ rowNo: i + 1, ...b, shelfText: b.shelfNumber || SHELF_NONE_LABEL, statusText: statusText(b) }));
}

const inventoryCols: ReportColumn[] = [
  ...bookCols,
  { header: 'Raf Numarası', key: 'shelfText', width: 18, text: true },
  { header: 'Kitap Durumu', key: 'statusText', width: 26 },
];

function filterSubtitle(opts: ReportOptions) {
  const parts: string[] = [];
  if (opts.shelf) parts.push('Raf: ' + (opts.shelf === SHELF_NONE ? SHELF_NONE_LABEL : opts.shelf));
  if (opts.status) parts.push('Durum: ' + DISPLAY_STATUS_LABEL[opts.status]);
  return parts.length ? parts.join('    |    ') : undefined;
}

async function loanRows(where: Prisma.LoanWhereInput, orderBy: Prisma.LoanOrderByWithRelationInput) {
  const now = new Date();
  const loans = await prisma.loan.findMany({ where, include: { book: true }, orderBy });
  return loans.map((l, i) => {
    const delay = l.status === 'ACTIVE' ? overdueDays(l.dueDate, now) : l.returnDate ? overdueDays(l.dueDate, l.returnDate) : 0;
    return {
      rowNo: i + 1,
      name: l.book.name,
      author: l.book.author,
      barcode: l.book.barcode,
      firstName: l.studentFirstName,
      lastName: l.studentLastName,
      schoolNumber: l.studentSchoolNumber,
      loanDate: formatDate(l.loanDate),
      dueDate: formatDate(l.dueDate),
      returnDate: formatDate(l.returnDate),
      delay: delay || '',
      status: l.status === 'RETURNED' ? 'İade Edildi' : delay > 0 ? 'İade Süresi Geçti' : 'Öğrencide',
    };
  });
}

function parseDay(s: string | undefined, label: string) {
  if (!s) throw badRequest(`${label} zorunludur.`);
  const [y, m, d] = s.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  if (Number.isNaN(date.getTime())) throw badRequest(`${label} geçersiz.`);
  return date;
}

export async function generateReport(type: ReportType, opts: ReportOptions = {}) {
  const { from, to } = opts;
  const meta = REPORT_TYPES.find((r) => r.type === type)!;
  const stamp = dateStamp();
  const now = new Date();
  switch (type) {
    case 'meb': {
      const rows = await bookRows({});
      return {
        filename: `MEB_Kitap_Envanter_Raporu_${stamp}.xlsx`,
        buffer: await buildReport({ title: meta.title, sheetName: 'Kitap Envanteri', columns: bookCols, rows }),
      };
    }
    case 'inventory': {
      const where: Prisma.BookWhereInput = opts.status ? { ...statusWhere(opts.status) } : {};
      if (opts.shelf) where.shelfNumber = opts.shelf === SHELF_NONE ? null : opts.shelf;
      const rows = await bookRows(where, true);
      return {
        filename: `Ayrintili_Kitap_Envanteri_${stamp}.xlsx`,
        buffer: await buildReport({
          title: meta.title,
          sheetName: 'Ayrıntılı Envanter',
          columns: inventoryCols,
          rows,
          subtitle: filterSubtitle(opts),
        }),
      };
    }
    case 'all':
    case 'available': {
      const where = type === 'available' ? statusWhere('AVAILABLE') : opts.status ? statusWhere(opts.status) : {};
      const rows = await bookRows(where);
      const cols = type === 'all' ? [...bookCols, { header: 'Kitap Durumu', key: 'statusText', width: 26 }] : bookCols;
      return {
        filename: `${type === 'all' ? 'Tum_Kitaplar' : 'Kutuphanedeki_Kitaplar'}_${stamp}.xlsx`,
        buffer: await buildReport({
          title: meta.title,
          sheetName: meta.title,
          columns: cols,
          rows,
          subtitle: type === 'all' ? filterSubtitle({ status: opts.status }) : undefined,
        }),
      };
    }
    case 'loaned': {
      const rows = await loanRows({ status: 'ACTIVE' }, { loanDate: 'asc' });
      return { filename: `Odunc_Verilen_Kitaplar_${stamp}.xlsx`, buffer: await buildReport({ title: meta.title, sheetName: 'Ödünç Verilenler', columns: loanCols, rows }) };
    }
    case 'overdue': {
      const rows = await loanRows({ status: 'ACTIVE', dueDate: { lt: now } }, { dueDate: 'asc' });
      return { filename: `Iade_Suresi_Gecenler_${stamp}.xlsx`, buffer: await buildReport({ title: meta.title, sheetName: 'İade Süresi Geçenler', columns: loanCols, rows }) };
    }
    case 'returned': {
      const rows = await loanRows({ status: 'RETURNED' }, { returnDate: 'desc' });
      return { filename: `Iade_Edilen_Kitaplar_${stamp}.xlsx`, buffer: await buildReport({ title: meta.title, sheetName: 'İade Edilenler', columns: loanCols, rows }) };
    }
    case 'range': {
      const f = startOfDay(parseDay(from, 'Başlangıç tarihi'));
      const t = endOfDay(parseDay(to, 'Bitiş tarihi'));
      if (f > t) throw badRequest('Başlangıç tarihi bitiş tarihinden sonra olamaz.');
      const rows = await loanRows({ loanDate: { gte: f, lte: t } }, { loanDate: 'asc' });
      return {
        filename: `Odunc_Islemleri_${from}_${to}.xlsx`,
        buffer: await buildReport({
          title: meta.title,
          sheetName: 'Ödünç İşlemleri',
          columns: loanCols,
          rows,
          subtitle: `Tarih Aralığı: ${formatDate(f)} - ${formatDate(t)}`,
        }),
      };
    }
  }
}
