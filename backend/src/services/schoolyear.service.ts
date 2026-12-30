import fs from 'fs';
import path from 'path';
import { prisma } from '../db';
import { config } from '../config';
import { badRequest } from '../utils/errors';
import { endOfDay, formatDate, formatDateTime, startOfDay } from '../utils/dates';
import { normalizeSearch } from '../utils/text';
import { diff, logActivity } from './activity.service';
import { getSettings } from './settings.service';

/**
 * EĞİTİM ÖĞRETİM YILI RAPORLARI (Kütüphane Faaliyet Raporu)
 * - Tüm sayılar veritabanındaki GEÇMİŞ kayıtlardan hesaplanır (ödünç verilme/iade tarihleri, kitap kayıt tarihi,
 *   durum değişikliği tarihçesi, sayım kayıtları). Kitapların bugünkü durumu kullanılmaz.
 * - Veri yetersizse değer tahmin edilmez; hesaplanamadığı açıkça belirtilir.
 * - Yıl raporu en aktif okuyucuların adını ve okul numarasını içerir; özel tarih aralığı raporu öğrenci bilgisi içermez.
 */

/** Kitap durumu tarihçesi ve sayım kayıtlarının tutulmaya başlandığı veritabanı güncellemesi */
const CONDITION_TRACKING_MIGRATION = '20261204000000_raf_durum_sayim';

const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const MAX_RANGE_DAYS = 3660;

export type MonthDay = { month: number; day: number };

export function parseMonthDay(s: string): MonthDay {
  const [m, d] = s.split('-').map(Number);
  return { month: m, day: d };
}

/** Başlangıç yılı verilen eğitim öğretim yılının tarih aralığı */
export function schoolYearRange(startYear: number, startMd: MonthDay, endMd: MonthDay) {
  const spans = endMd.month * 100 + endMd.day <= startMd.month * 100 + startMd.day;
  const from = startOfDay(new Date(startYear, startMd.month - 1, startMd.day));
  const to = endOfDay(new Date(spans ? startYear + 1 : startYear, endMd.month - 1, endMd.day));
  return { from, to, label: spans ? `${startYear}-${startYear + 1}` : String(startYear) };
}

/** Bugünü içeren (veya en son başlamış) eğitim öğretim yılının başlangıç yılı */
function currentStartYear(startMd: MonthDay, now = new Date()) {
  const thisYearStart = new Date(now.getFullYear(), startMd.month - 1, startMd.day);
  return now >= thisYearStart ? now.getFullYear() : now.getFullYear() - 1;
}

function toDate(v: unknown): Date | null {
  if (v == null) return null;
  if (v instanceof Date) return v;
  if (typeof v === 'bigint') return new Date(Number(v));
  if (typeof v === 'number') return new Date(v);
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
}

async function migrationDate(name: string): Promise<Date | null> {
  try {
    const rows = await prisma.$queryRawUnsafe<{ finished_at: unknown }[]>(
      'SELECT finished_at FROM "_prisma_migrations" WHERE migration_name = ? AND finished_at IS NOT NULL AND rolled_back_at IS NULL',
      name,
    );
    return rows.length ? toDate(rows[0].finished_at) : null;
  } catch {
    return null;
  }
}

/** Veritabanındaki ilk kayıt tarihi (kitap kaydı veya ödünç işlemi) */
async function firstDataDate(): Promise<Date | null> {
  const [b, l] = await Promise.all([
    prisma.book.findFirst({ orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
    prisma.loan.findFirst({ orderBy: { loanDate: 'asc' }, select: { loanDate: true } }),
  ]);
  const dates = [b?.createdAt, l?.loanDate].filter((d): d is Date => !!d);
  return dates.length ? new Date(Math.min(...dates.map((d) => d.getTime()))) : null;
}

/** Seçim ekranı: ayarlardaki tarih aralığı ve veri bulunan eğitim öğretim yılları */
export async function schoolYearOptions() {
  const s = await getSettings();
  const startMd = parseMonthDay(s.schoolYearStart);
  const endMd = parseMonthDay(s.schoolYearEnd);
  const current = currentStartYear(startMd);
  const first = await firstDataDate();
  const firstYear = first ? currentStartYear(startMd, first) : current;
  const years = [];
  for (let y = current; y >= Math.max(firstYear, current - 30); y--) {
    const r = schoolYearRange(y, startMd, endMd);
    years.push({ startYear: y, label: r.label, from: r.from, to: r.to });
  }
  return { start: s.schoolYearStart, end: s.schoolYearEnd, current, years, firstDataAt: first };
}

function parseDay(s: string, label: string) {
  const [y, m, d] = s.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  if (!y || Number.isNaN(date.getTime()) || date.getMonth() !== m - 1) throw badRequest(`${label} geçersiz.`);
  return date;
}

export type PeriodQuery = { year?: number; from?: string; to?: string };

async function resolvePeriod(q: PeriodQuery) {
  const s = await getSettings();
  if (q.year) {
    const r = schoolYearRange(q.year, parseMonthDay(s.schoolYearStart), parseMonthDay(s.schoolYearEnd));
    return { ...r, title: `${r.label} Eğitim Öğretim Yılı`, custom: false, startYear: q.year };
  }
  if (!q.from || !q.to) throw badRequest('Lütfen bir eğitim öğretim yılı veya başlangıç ve bitiş tarihi seçin.');
  const from = startOfDay(parseDay(q.from, 'Başlangıç tarihi'));
  const to = endOfDay(parseDay(q.to, 'Bitiş tarihi'));
  if (from > to) throw badRequest('Başlangıç tarihi bitiş tarihinden sonra olamaz.');
  if ((to.getTime() - from.getTime()) / 86400000 > MAX_RANGE_DAYS) throw badRequest('Tarih aralığı en fazla 10 yıl olabilir.');
  const label = `${formatDate(from)} – ${formatDate(to)}`;
  return { from, to, label, title: `Özel Tarih Aralığı: ${label}`, custom: true, startYear: null as number | null };
}

const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

function monthList(from: Date, to: Date) {
  const out: { key: string; label: string }[] = [];
  const d = new Date(from.getFullYear(), from.getMonth(), 1);
  while (d <= to && out.length < 130) {
    out.push({ key: monthKey(d), label: `${MONTHS[d.getMonth()]} ${d.getFullYear()}` });
    d.setMonth(d.getMonth() + 1);
  }
  return out;
}

const COUNT_STATUS: Record<string, string> = { ACTIVE: 'Devam Ediyor', PAUSED: 'Duraklatıldı', COMPLETED: 'Tamamlandı' };

export type SchoolYearReport = Awaited<ReturnType<typeof buildSchoolYearReport>>;

export async function buildSchoolYearReport(q: PeriodQuery) {
  const period = await resolvePeriod(q);
  const settings = await getSettings();
  const now = new Date();
  const { from, to } = period;
  if (from > now) throw badRequest('Seçilen dönem henüz başlamadı; istatistik hesaplanamaz.');
  const ongoing = to > now;
  const ref = ongoing ? now : to;
  const notes: string[] = [];
  if (ongoing) notes.push(`Dönem devam ediyor. "Dönem sonunda öğrencide olan" ve "Geciken" değerleri rapor tarihi (${formatDateTime(now)}) itibarıyla hesaplanmıştır.`);

  const base = {
    period: {
      label: period.label,
      title: period.title,
      custom: period.custom,
      startYear: period.startYear,
      from,
      to,
      fromText: formatDate(from),
      toText: formatDate(to),
      ongoing,
      referenceText: formatDate(ref),
    },
    schoolName: settings.schoolName || '',
    libraryName: settings.libraryName || '',
    generatedAt: formatDateTime(now),
  };

  const first = await firstDataDate();
  if (!first || first > to) {
    return {
      ...base,
      available: false as const,
      unavailableReason: first
        ? `Seçilen dönemde uygulamada kayıt bulunmuyor. İlk kayıt tarihi: ${formatDate(first)}. Bu dönem için istatistik hesaplanamaz.`
        : 'Veritabanında henüz kitap veya ödünç kaydı bulunmuyor. İstatistik hesaplanamaz.',
      notes,
      summary: null,
      monthly: [],
      busiestMonths: [],
      topBooks: [],
      types: [],
      topReaders: [],
      counts: [],
    };
  }
  if (first > from) notes.push(`Uygulamadaki ilk kayıt ${formatDate(first)} tarihlidir; bu tarihten önceki döneme ait kayıt bulunmamaktadır.`);

  const range = { gte: from, lte: to };
  const [addedRows, loanRows, returnRows, outAtRef, condLogs, countRows, totalBooks, members] = await Promise.all([
    prisma.book.findMany({ where: { createdAt: range }, select: { createdAt: true } }),
    prisma.loan.findMany({ where: { loanDate: range }, select: { bookId: true, loanDate: true, dueDate: true, returnDate: true, studentSchoolNumber: true, studentFirstName: true, studentLastName: true }, orderBy: { loanDate: 'asc' } }),
    prisma.loan.findMany({ where: { returnDate: range }, select: { returnDate: true } }),
    prisma.loan.count({ where: { loanDate: { lte: ref }, OR: [{ returnDate: null }, { returnDate: { gt: ref } }] } }),
    prisma.bookConditionLog.findMany({ where: { createdAt: range, toCondition: { in: ['DAMAGED', 'LOST'] } }, select: { toCondition: true } }),
    prisma.inventoryCount.findMany({ where: { startedAt: range }, orderBy: { startedAt: 'asc' } }),
    prisma.book.count({ where: { createdAt: { lte: ref }, OR: [{ isArchived: false }, { archivedAt: { gt: ref } }] } }),
    prisma.loan.findMany({ where: { loanDate: { lte: ref } }, distinct: ['studentSchoolNumber'], select: { studentSchoolNumber: true } }),
  ]);

  // Geciken: dönemde verilip geç iade edilen veya rapor/dönem sonu tarihinde iade süresi geçmiş olan ödünçler
  const overdue = loanRows.filter((l) => (l.returnDate ? l.returnDate > l.dueDate : false) || ((!l.returnDate || l.returnDate > ref) && l.dueDate < ref)).length;
  const studentKey = (l: { studentSchoolNumber: string }) => normalizeSearch(l.studentSchoolNumber);
  const readers = new Map<string, { name: string; schoolNo: string; count: number }>();
  for (const l of loanRows) {
    const key = studentKey(l);
    // Öğrencinin adı son ödünç kaydındaki hâliyle yazılır
    if (key) readers.set(key, { name: `${l.studentFirstName} ${l.studentLastName}`.trim(), schoolNo: l.studentSchoolNumber, count: (readers.get(key)?.count ?? 0) + 1 });
  }
  const topReaders = period.custom
    ? []
    : [...readers.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'tr')).slice(0, 10).map((x, i) => ({ rank: i + 1, ...x }));
  if (topReaders.length) notes.push('Bu rapor öğrenci adı ve okul numarası içerir; yetkisiz kişilerle paylaşmayın.');

  // Durum tarihçesi ve sayım kayıtları sürüm 1.1 ile tutulmaya başlandı: öncesi için tahmin yapılmaz
  const tracking = await migrationDate(CONDITION_TRACKING_MIGRATION);
  let conditionAvailable = true;
  if (tracking && first < tracking) {
    if (to < tracking) {
      conditionAvailable = false;
      notes.push(
        `Kitap durumu (hasarlı/kayıp) değişiklikleri ve sayım kayıtları ${formatDate(tracking)} tarihinden itibaren tutulmaktadır. Bu dönem için hasarlı, kayıp ve sayım sayıları hesaplanamaz.`,
      );
    } else if (from < tracking) {
      notes.push(
        `Kitap durumu (hasarlı/kayıp) değişiklikleri ve sayım kayıtları ${formatDate(tracking)} tarihinden itibaren tutulmaktadır. Bu sayılar yalnızca bu tarihten sonraki işlemleri kapsar.`,
      );
    }
  }

  // Aylık dağılım
  const months = monthList(from, to);
  const byMonth = new Map(months.map((m) => [m.key, { ...m, loans: 0, returns: 0, added: 0 }]));
  loanRows.forEach((l) => byMonth.get(monthKey(l.loanDate)) && byMonth.get(monthKey(l.loanDate))!.loans++);
  returnRows.forEach((l) => l.returnDate && byMonth.get(monthKey(l.returnDate)) && byMonth.get(monthKey(l.returnDate))!.returns++);
  addedRows.forEach((b) => byMonth.get(monthKey(b.createdAt)) && byMonth.get(monthKey(b.createdAt))!.added++);
  const monthly = [...byMonth.values()];
  const busiestMonths = monthly
    .filter((m) => m.loans > 0)
    .sort((a, b) => b.loans - a.loans || a.key.localeCompare(b.key))
    .slice(0, 3)
    .map((m) => ({ label: m.label, loans: m.loans }));

  // En çok ödünç alınan kitaplar (aynı ad ve yazara sahip nüshalar birlikte sayılır)
  const perBook = new Map<number, number>();
  loanRows.forEach((l) => perBook.set(l.bookId, (perBook.get(l.bookId) || 0) + 1));
  const bookInfo = perBook.size
    ? await prisma.book.findMany({ where: { id: { in: [...perBook.keys()] } }, select: { id: true, name: true, author: true, type: { select: { name: true } } } })
    : [];
  const titles = new Map<string, { name: string; author: string; count: number }>();
  const perType = new Map<string, { name: string; count: number }>();
  for (const b of bookInfo) {
    const key = `${normalizeSearch(b.name)}|${normalizeSearch(b.author)}`;
    const t = titles.get(key) ?? { name: b.name, author: b.author, count: 0 };
    t.count += perBook.get(b.id) || 0;
    titles.set(key, t);
    const type = b.type ? normalizeSearch(b.type.name) : '';
    const g = perType.get(type) ?? { name: b.type?.name ?? 'Tür Belirtilmemiş', count: 0 };
    g.count += perBook.get(b.id) || 0;
    perType.set(type, g);
  }
  // Ödünç verilen kitapların türlere dağılımı: ilk 10 tür, kalanı "Diğer"; türü olmayan kitaplar sonda
  const noType = perType.get('');
  perType.delete('');
  const sortedTypes = [...perType.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'tr'));
  const otherTypes = sortedTypes.slice(10).reduce((n, t) => n + t.count, 0);
  const types = [...sortedTypes.slice(0, 10), ...(otherTypes ? [{ name: 'Diğer', count: otherTypes }] : []), ...(noType ? [noType] : [])];
  const topBooks = [...titles.values()]
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'tr'))
    .slice(0, 10)
    .map((t, i) => ({ rank: i + 1, ...t }));

  const counts = countRows.map((c) => ({
    date: formatDate(c.startedAt),
    scope: c.scope === 'SHELF' ? `Raf ${c.shelfNumber}` : 'Tüm Kütüphane',
    status: COUNT_STATUS[c.status] ?? c.status,
    expected: c.expectedCount,
    found: c.status === 'COMPLETED' ? c.foundCount : null,
    missing: c.status === 'COMPLETED' ? c.missingCount : null,
  }));

  return {
    ...base,
    available: true as const,
    unavailableReason: null,
    notes,
    summary: {
      totalBooks,
      totalMembers: new Set(members.map(studentKey).filter(Boolean)).size,
      addedBooks: addedRows.length,
      loans: loanRows.length,
      returns: returnRows.length,
      inHandsAtEnd: outAtRef,
      overdue,
      distinctStudents: readers.size,
      inventoryCounts: conditionAvailable ? countRows.length : null,
      completedCounts: conditionAvailable ? countRows.filter((c) => c.status === 'COMPLETED').length : null,
      damagedMarked: conditionAvailable ? condLogs.filter((c) => c.toCondition === 'DAMAGED').length : null,
      lostMarked: conditionAvailable ? condLogs.filter((c) => c.toCondition === 'LOST').length : null,
    },
    monthly,
    busiestMonths,
    topBooks,
    types,
    topReaders,
    counts: conditionAvailable ? counts : [],
  };
}

/** Rapor satırları: gösterge, değer ve açıklama (Excel, PDF ve yazdırma aynı metni kullanır) */
export function summaryRows(r: SchoolYearReport): [string, string, string][] {
  if (!r.available || !r.summary) return [];
  const s = r.summary;
  const v = (n: number | null) => (n == null ? 'Hesaplanamadı' : new Intl.NumberFormat('tr-TR').format(n));
  return [
    ['Toplam Kitap Sayısı', v(s.totalBooks), `${r.period.referenceText} tarihinde kütüphanede kayıtlı kitaplar`],
    ['Toplam Üye (Öğrenci) Sayısı', v(s.totalMembers), `${r.period.referenceText} tarihine kadar en az bir kez kitap alan öğrenciler`],
    ['Eklenen Kitap Sayısı', v(s.addedBooks), 'Dönem içinde sisteme kaydedilen kitaplar'],
    ['Ödünç Verilen Kitap Sayısı', v(s.loans), 'Dönem içinde yapılan ödünç verme işlemleri'],
    ['İade Alınan Kitap Sayısı', v(s.returns), 'Dönem içinde yapılan iade işlemleri'],
    [r.period.ongoing ? 'Rapor Tarihinde Öğrencide Olan' : 'Dönem Sonunda Öğrencide Olan', v(s.inHandsAtEnd), `${r.period.referenceText} tarihinde iade edilmemiş kitaplar`],
    ['Geciken Kitap Sayısı', v(s.overdue), 'Dönemde verilip geç iade edilen veya iade süresi geçen ödünçler'],
    ['Farklı Öğrenci Sayısı', v(s.distinctStudents), 'Okul numarasına göre kitap alan farklı öğrenci sayısı'],
    ['Yapılan Kitap Sayımı', v(s.inventoryCounts), s.completedCounts == null ? '' : `${s.completedCounts} sayım tamamlandı`],
    ['Hasarlı Olarak İşaretlenen', v(s.damagedMarked), 'Dönem içinde hasarlı olarak işaretlenen kitaplar'],
    ['Kayıp Olarak İşaretlenen', v(s.lostMarked), 'Dönem içinde kayıp olarak işaretlenen kitaplar'],
  ];
}

export function reportFileStem(r: SchoolYearReport) {
  const part = r.period.custom ? `${r.period.fromText}_${r.period.toText}`.replace(/\./g, '-') : r.period.label;
  return `Kutuphane_Faaliyet_Raporu_${part}`;
}

/** Faaliyet raporu her zaman uygulamanın MEB logosuyla basılır */
export function mebLogo(): Buffer | null {
  try {
    const file = path.join(config.frontendDist, 'logo.png');
    return fs.existsSync(file) ? fs.readFileSync(file) : null;
  } catch {
    return null;
  }
}

/** Eğitim öğretim yılı başlangıç/bitiş günlerini kaydeder */
export async function updateSchoolYearSettings(data: { schoolYearStart: string; schoolYearEnd: string }, userId: number) {
  const before = await getSettings();
  const after = await prisma.setting.update({ where: { id: 1 }, data });
  const text = (s: string) => {
    const { month, day } = parseMonthDay(s);
    return `${day} ${MONTHS[month - 1]}`;
  };
  const details = diff([
    ['Eğitim Öğretim Yılı Başlangıcı', text(before.schoolYearStart), text(after.schoolYearStart)],
    ['Eğitim Öğretim Yılı Bitişi', text(before.schoolYearEnd), text(after.schoolYearEnd)],
  ]);
  if (details.length) await logActivity(userId, 'SETTINGS', 'Eğitim öğretim yılı tarihleri değiştirildi.', prisma, { details });
  return { schoolYearStart: after.schoolYearStart, schoolYearEnd: after.schoolYearEnd };
}
