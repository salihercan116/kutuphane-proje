import { Prisma } from '@prisma/client';
import { prisma } from '../db';
import { normalizeSearch, searchTokens } from '../utils/text';
import { endOfDay, formatDate, startOfDay } from '../utils/dates';

type Tx = Prisma.TransactionClient | typeof prisma;

/** İşlem türleri ve ekranda görünen adları (eski sürümlerin kayıt türleri de dahil) */
export const ACTION_LABELS: Record<string, string> = {
  BOOK_CREATE: 'Kitap Ekleme',
  BOOK_UPDATE: 'Kitap Düzenleme',
  BOOK_DELETE: 'Kitap Silme',
  BOOK_RESTORE: 'Kitap Geri Yükleme',
  BOOK_PURGE: 'Kalıcı Kitap Silme',
  BOOK_ARCHIVE: 'Kitap Arşivleme',
  LOAN_CREATE: 'Kitap Verme',
  LOAN_RETURN: 'Kitap İade Alma',
  LOAN_UPDATE: 'Ödünç Bilgisi Düzenleme',
  LOAN_EXTEND: 'İade Süresi Uzatma',
  BOOK_SHELF: 'Raf Numarası Değiştirme',
  BOOK_BULK_SHELF: 'Toplu Raf Numarası Değiştirme',
  BOOK_BULK_TYPE: 'Toplu Tür Değiştirme',
  BOOK_BULK_CONDITION: 'Toplu Kitap Durumu Değiştirme',
  BOOK_BULK_DELETE: 'Toplu Kitap Silme',
  SHELF_CREATE: 'Raf Oluşturma',
  SHELF_UPDATE: 'Raf Düzenleme',
  SHELF_DELETE: 'Raf Silme',
  // Kategori kaldırılmadan önceki kayıtların etiketleri (yalnızca geçmişte görünür)
  CATEGORY_CREATE: 'Kategori Oluşturma',
  CATEGORY_UPDATE: 'Kategori Düzenleme',
  CATEGORY_DELETE: 'Kategori Silme',
  TYPE_CREATE: 'Tür Ekleme',
  TYPE_UPDATE: 'Tür Düzenleme',
  TYPE_DELETE: 'Tür Silme',
  TYPE_MERGE: 'Kategorilerin Türe Taşınması',
  BOOK_CONDITION: 'Kitap Durumu Değiştirme',
  INVENTORY_START: 'Kitap Sayımı Başlatma',
  INVENTORY_PAUSE: 'Kitap Sayımı Duraklatma',
  INVENTORY_RESUME: 'Kitap Sayımı Devam',
  INVENTORY_COMPLETE: 'Kitap Sayımı Tamamlama',
  BOOK_IMPORT: 'Excel ile Toplu Kitap Ekleme',
  BACKUP: 'Veritabanı Yedekleme',
  BACKUP_AUTO: 'Otomatik Yedekleme',
  BACKUP_FAILED: 'Başarısız Yedekleme',
  MAIL_BACKUP: 'E-Postaya Yedekleme',
  MAIL_REPORT: 'Yıllık Rapor E-Postası',
  MAIL_REPORT_FAILED: 'Başarısız Rapor E-Postası',
  MAIL_BACKUP_FAILED: 'Başarısız E-Posta Yedeği',
  RESTORE: 'Veritabanı Geri Yükleme',
  SETTINGS: 'Ayar Değiştirme',
  ACCOUNT_UPDATE: 'Hesap Bilgisi Değiştirme',
  STAFF_CREATE: 'Personel Hesabı Oluşturma',
  STAFF_UPDATE: 'Personel Hesabı Düzenleme',
  STAFF_DELETE: 'Personel Hesabı Silme',
  LOGIN: 'Kullanıcı Girişi',
  LOGOUT: 'Kullanıcı Çıkışı',
  SETUP: 'İlk Kurulum',
  REPORT: 'Rapor Alma',
  SYSTEM_CHECK: 'Sistem Sağlık Kontrolü',
  APP_UPDATE: 'Uygulama Güncelleme',
};

export type ChangeDetail = { field: string; before: string; after: string };

export type LogExtra = {
  /** Verilmezse kullanıcı numarasından bulunur */
  username?: string;
  book?: { id: number; name: string; barcode: string } | null;
  details?: ChangeDetail[];
};

/** Değişen alanların listesi (aynı kalanlar yazılmaz) */
export function diff(fields: [label: string, before: unknown, after: unknown][]): ChangeDetail[] {
  const text = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : String(v));
  return fields.filter(([, b, a]) => text(b) !== text(a)).map(([field, b, a]) => ({ field, before: text(b), after: text(a) }));
}

/** Ayrıntıları geçerli JSON olarak saklar; çok uzunsa liste kısaltılır ve kalan sayı belirtilir */
function detailsJson(details: ChangeDetail[] | undefined): string | null {
  if (!details || !details.length) return null;
  const LIMIT = 8000;
  const list = details.map((d) => ({ field: d.field.slice(0, 200), before: d.before.slice(0, 300), after: d.after.slice(0, 300) }));
  let json = JSON.stringify(list);
  let n = list.length;
  while (n > 1 && json.length > LIMIT) {
    n = Math.floor(n * 0.8);
    json = JSON.stringify([...list.slice(0, n), { field: `… ve ${details.length - n} kayıt daha`, before: '', after: '' }]);
  }
  return json;
}

/**
 * İşlem kaydı oluşturur. Kayıtlar yalnızca eklenir; düzenleme veya silme işlemi yoktur.
 * GÜVENLİK: Açıklamaya ve ayrıntılara parola, oturum anahtarı ve öğrenci kişisel bilgileri (ad, soyad, okul no) YAZILMAZ.
 */
export async function logActivity(userId: number | null | undefined, action: string, description: string, tx: Tx = prisma, extra: LogExtra = {}) {
  let username = extra.username;
  if (username === undefined && userId) {
    const u = await tx.user.findUnique({ where: { id: userId }, select: { username: true } });
    username = u?.username ?? '';
  }
  const book = extra.book ?? null;
  await tx.activityLog.create({
    data: {
      userId: userId ?? null,
      username: username ?? '',
      action,
      description: description.slice(0, 500),
      bookId: book?.id ?? null,
      bookName: book?.name ?? null,
      barcode: book?.barcode ?? null,
      details: detailsJson(extra.details),
      searchKey: normalizeSearch(book ? `${book.name} | ${book.barcode}` : description).slice(0, 600),
    },
  });
}

export type ActivityQuery = {
  action?: string;
  user?: string;
  from?: string;
  to?: string;
  q?: string;
  page: number;
  pageSize: number;
};

function parseDay(s: string | undefined) {
  if (!s) return undefined;
  const [y, m, d] = s.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function buildWhere(q: ActivityQuery): Prisma.ActivityLogWhereInput {
  const and: Prisma.ActivityLogWhereInput[] = [];
  if (q.action) and.push({ action: q.action === 'BOOK_DELETE' ? { in: ['BOOK_DELETE', 'BOOK_ARCHIVE'] } : q.action });
  if (q.user) and.push({ username: q.user });
  const from = parseDay(q.from);
  const to = parseDay(q.to);
  if (from || to) and.push({ createdAt: { ...(from ? { gte: startOfDay(from) } : {}), ...(to ? { lte: endOfDay(to) } : {}) } });
  const raw = (q.q || '').trim();
  const tokens = searchTokens(raw);
  if (tokens.length) {
    // Kitap adı (Türkçe duyarsız) veya barkod (birebir parça) ile arama
    and.push({ OR: [{ AND: tokens.map((t) => ({ searchKey: { contains: t } })) }, { barcode: { contains: raw } }] });
  }
  return and.length ? { AND: and } : {};
}

const rowSelect = {
  id: true,
  action: true,
  description: true,
  username: true,
  bookId: true,
  bookName: true,
  barcode: true,
  details: true,
  createdAt: true,
} satisfies Prisma.ActivityLogSelect;

type Row = Prisma.ActivityLogGetPayload<{ select: typeof rowSelect }>;

function view(r: Row) {
  let details: ChangeDetail[] = [];
  if (r.details) {
    try {
      details = JSON.parse(r.details);
    } catch {
      details = [];
    }
  }
  return { ...r, details, actionLabel: ACTION_LABELS[r.action] ?? r.action };
}

export async function listActivity(q: ActivityQuery) {
  const where = buildWhere(q);
  const total = await prisma.activityLog.count({ where });
  const totalPages = Math.max(1, Math.ceil(total / q.pageSize));
  const page = Math.min(q.page, totalPages);
  const rows = await prisma.activityLog.findMany({
    where,
    select: rowSelect,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    skip: (page - 1) * q.pageSize,
    take: q.pageSize,
  });
  const start = (page - 1) * q.pageSize;
  return { items: rows.map((r, i) => ({ ...view(r), rowNo: start + i + 1 })), total, page, pageSize: q.pageSize, totalPages };
}

/** Filtre seçenekleri: işlem türleri ve kayıtlarda geçen kullanıcılar */
export async function activityFilters() {
  const users = await prisma.activityLog.groupBy({ by: ['username'], where: { username: { not: '' } } });
  return {
    actions: Object.entries(ACTION_LABELS)
      .filter(([k]) => k !== 'BOOK_ARCHIVE' && !k.startsWith('CATEGORY_'))
      .map(([value, label]) => ({ value, label })),
    users: users.map((u) => u.username).sort((a, b) => a.localeCompare(b, 'tr')),
  };
}

export async function exportActivityRows(q: ActivityQuery) {
  const rows = await prisma.activityLog.findMany({
    where: buildWhere(q),
    select: rowSelect,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 50000,
  });
  const time = new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return rows.map((r, i) => {
    const v = view(r);
    return {
      rowNo: i + 1,
      type: v.actionLabel,
      description: v.description,
      user: v.username || 'Sistem',
      date: formatDate(v.createdAt),
      time: time.format(v.createdAt),
      details: v.details.map((d) => `${d.field}: ${d.before} → ${d.after}`).join('; '),
    };
  });
}
