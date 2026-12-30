import { Prisma } from '@prisma/client';
import { prisma } from '../db';
import { badRequest, conflict, notFound } from '../utils/errors';
import { authorSearchKey, bookSearchKey, normalizeSearch, searchTokens, SHELF_NONE_LABEL, trCollator } from '../utils/text';
import { endOfDay, overdueDays, startOfDay } from '../utils/dates';
import { CONDITION_LABEL, DISPLAY_STATUS_LABEL, displayStatus, statusText, statusWhere, type DisplayStatus } from '../utils/bookStatus';
import { diff, logActivity } from './activity.service';
import { SHELF_NONE, TYPE_NONE, type BookCondition, type BookInput } from '../validators/book.validator';
import { ensureShelves } from './shelf.service';
import { assertTypeExists } from './type.service';

export type BookSearchField = 'all' | 'name' | 'author' | 'barcode' | 'shelf' | 'status' | 'type';
export type BookSort = 'name_asc' | 'name_desc' | 'author_asc' | 'author_desc' | 'barcode_asc' | 'shelf_asc' | 'shelf_desc' | 'newest' | 'oldest';

/** Kitap arama ve filtreleri (Kitapları Görüntüle, yazdırma ve PDF aynı filtreleri kullanır) */
export type BookFilter = {
  q?: string;
  field: BookSearchField;
  status: 'all' | DisplayStatus;
  shelf?: string;
  /** Yazar adı filtresi (Türkçe duyarsız, kelimenin bir bölümü yeterli) */
  author?: string;
  /** Tür numarası veya türü belirtilmemiş kitaplar (TYPE_NONE) */
  bookType?: number | typeof TYPE_NONE;
  /** Kayıt tarihi aralığı (YYYY-AA-GG, iki uç dahil) */
  from?: string;
  to?: string;
  sort: BookSort;
};

export type BookListQuery = BookFilter & { page: number; pageSize: number };

export type ActingUser = { id: number; username: string };

export const bookSelect = {
  id: true,
  name: true,
  author: true,
  barcode: true,
  shelfNumber: true,
  type: { select: { id: true, name: true } },
  status: true,
  condition: true,
  isArchived: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.BookSelect;

type BookRow = Prisma.BookGetPayload<{ select: typeof bookSelect }>;

const bookRef = (b: { id: number; name: string; barcode: string }) => ({ id: b.id, name: b.name, barcode: b.barcode });
const shelfLabel = (s: string | null | undefined) => s || SHELF_NONE_LABEL;

/** Raf karşılaştırması: rafı olmayan kitaplar her zaman sonda */
function compareShelf(a: string | null, b: string | null, dir: 1 | -1) {
  if (a === b) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return dir * trCollator.compare(a, b);
}

const SORTERS: Record<BookSort, (a: BookRow, b: BookRow) => number> = {
  name_asc: (a, b) => trCollator.compare(a.name, b.name) || trCollator.compare(a.barcode, b.barcode),
  name_desc: (a, b) => trCollator.compare(b.name, a.name) || trCollator.compare(a.barcode, b.barcode),
  author_asc: (a, b) => trCollator.compare(a.author, b.author) || trCollator.compare(a.name, b.name),
  author_desc: (a, b) => trCollator.compare(b.author, a.author) || trCollator.compare(a.name, b.name),
  barcode_asc: (a, b) => trCollator.compare(a.barcode, b.barcode),
  shelf_asc: (a, b) => compareShelf(a.shelfNumber, b.shelfNumber, 1) || trCollator.compare(a.name, b.name),
  shelf_desc: (a, b) => compareShelf(a.shelfNumber, b.shelfNumber, -1) || trCollator.compare(a.name, b.name),
  newest: (a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id,
  oldest: (a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id - b.id,
};

/** "Kitap Durumu" kelimeleri ile arama (ör. "hasarlı", "kayip", "ödünç") */
const STATUS_WORDS: { words: string[]; where: Prisma.BookWhereInput }[] = [
  { words: ['kutuphanede', 'rafta'], where: statusWhere('AVAILABLE') },
  { words: ['odunc', 'oduncte', 'verildi', 'ogrencide'], where: statusWhere('LOANED') },
  { words: ['hasarli'], where: statusWhere('DAMAGED') },
  { words: ['kayip'], where: statusWhere('LOST') },
  { words: ['saglam'], where: { condition: 'GOOD' } },
];

function statusMatches(token: string): Prisma.BookWhereInput[] {
  if (token.length < 4) return [];
  return STATUS_WORDS.filter((s) => s.words.some((w) => w.startsWith(token))).map((s) => s.where);
}

function parseDay(s: string | undefined, label: string) {
  if (!s) return undefined;
  const [y, m, d] = s.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  if (!y || Number.isNaN(date.getTime())) throw badRequest(`${label} geçersiz.`);
  return date;
}

/** Arama ve filtrelere uyan aktif kitapların tamamı (sıralanmış). Barkodu birebir eşleşen kitap en başta gelir. */
export async function collectBooks(f: BookFilter): Promise<BookRow[]> {
  const and: Prisma.BookWhereInput[] = [{ isArchived: false }];
  if (f.status !== 'all') and.push(statusWhere(f.status));
  if (f.shelf) and.push({ shelfNumber: f.shelf === SHELF_NONE ? null : f.shelf });
  for (const t of searchTokens(f.author)) and.push({ authorKey: { contains: t } });
  if (f.bookType) and.push({ typeId: f.bookType === TYPE_NONE ? null : f.bookType });
  const from = parseDay(f.from, 'Başlangıç tarihi');
  const to = parseDay(f.to, 'Bitiş tarihi');
  if (from && to && from > to) throw badRequest('Kayıt tarihi aralığında başlangıç tarihi bitiş tarihinden sonra olamaz.');
  if (from || to) and.push({ createdAt: { ...(from ? { gte: startOfDay(from) } : {}), ...(to ? { lte: endOfDay(to) } : {}) } });

  const tokens = searchTokens(f.q);
  if (tokens.length && f.field === 'all') {
    for (const t of tokens) {
      and.push({ OR: [{ searchKey: { contains: t } }, { type: { is: { nameKey: { contains: t } } } }, ...statusMatches(t)] });
    }
  } else if (f.field === 'type') {
    // Tür adı kitabın arama anahtarında değil kendi tablosundadır: tür yeniden adlandırılınca kitaplar güncellenmez
    for (const t of tokens) and.push({ type: { is: { nameKey: { contains: t } } } });
  } else if (tokens.length && f.field !== 'status') {
    // Belirli alan: önce genel anahtarla daralt, sonra alanın kendisinde doğrula
    for (const t of tokens) and.push({ searchKey: { contains: t } });
  }

  let rows = await prisma.book.findMany({ where: { AND: and }, select: bookSelect });

  const field = f.field;
  if (tokens.length && field !== 'all' && field !== 'type') {
    const value = (b: BookRow) =>
      field === 'shelf' ? b.shelfNumber || '' : field === 'status' ? `${statusText(b)} ${CONDITION_LABEL[b.condition]}` : b[field];
    rows = rows.filter((b) => {
      const v = normalizeSearch(value(b));
      return tokens.every((t) => v.includes(t));
    });
  }

  rows.sort(SORTERS[f.sort]);

  // Barkod aramasında birebir eşleşen kitap önceliklidir (baştaki sıfırlar dahil tam eşleşme)
  const raw = (f.q || '').trim();
  if (raw && (f.field === 'all' || f.field === 'barcode')) {
    const i = rows.findIndex((b) => b.barcode === raw);
    if (i > 0) rows.unshift(...rows.splice(i, 1));
  }
  return rows;
}

/** Uygulanan filtrelerin okunabilir listesi (yazdırma/PDF başlığı için) */
export async function describeFilter(f: BookFilter): Promise<string[]> {
  const out: string[] = [];
  const fieldLabel: Record<BookSearchField, string> = {
    all: 'Tüm alanlar',
    name: 'Kitap adı',
    author: 'Yazar adı',
    barcode: 'Barkod kodu',
    shelf: 'Raf numarası',
    status: 'Kitap durumu',
    type: 'Tür',
  };
  if (f.q?.trim()) out.push(`Arama: "${f.q.trim()}" (${fieldLabel[f.field]})`);
  if (f.shelf) out.push(`Raf: ${f.shelf === SHELF_NONE ? SHELF_NONE_LABEL : f.shelf}`);
  if (f.status !== 'all') out.push(`Kitap Durumu: ${DISPLAY_STATUS_LABEL[f.status]}`);
  if (f.author?.trim()) out.push(`Yazar: ${f.author.trim()}`);
  if (f.bookType === TYPE_NONE) out.push('Tür: Belirtilmemiş');
  else if (f.bookType) out.push(`Tür: ${(await prisma.bookType.findUnique({ where: { id: f.bookType } }))?.name ?? '—'}`);
  if (f.from || f.to) {
    const fmt = (s?: string) => (s ? s.split('-').reverse().join('.') : '…');
    out.push(`Kayıt Tarihi: ${fmt(f.from)} – ${fmt(f.to)}`);
  }
  return out;
}

export async function listBooks(query: BookListQuery) {
  const rows = await collectBooks(query);
  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / query.pageSize));
  const page = Math.min(query.page, totalPages);
  const start = (page - 1) * query.pageSize;
  const items = rows.slice(start, start + query.pageSize).map((b, i) => ({ ...b, rowNo: start + i + 1 }));

  const base = { isArchived: false };
  const [allCount, available, loaned, damaged, lost] = await Promise.all([
    prisma.book.count({ where: base }),
    prisma.book.count({ where: { ...base, ...statusWhere('AVAILABLE') } }),
    prisma.book.count({ where: { ...base, ...statusWhere('LOANED') } }),
    prisma.book.count({ where: { ...base, ...statusWhere('DAMAGED') } }),
    prisma.book.count({ where: { ...base, ...statusWhere('LOST') } }),
  ]);

  return { items, total, page, pageSize: query.pageSize, totalPages, summary: { all: allCount, available, loaned, damaged, lost } };
}

/** Kayıtlı raflar ve her raftaki kitap sayısı (geri dönüşüm kutusundaki kitaplar hariç; henüz kitabı olmayan raflar 0 ile) */
export async function listShelves() {
  const [groups, registered] = await Promise.all([
    prisma.book.groupBy({
      by: ['shelfNumber'],
      where: { isArchived: false },
      _count: { _all: true },
    }),
    prisma.shelf.findMany({ select: { number: true } }),
  ]);
  const counts = new Map<string, number>();
  for (const s of registered) counts.set(s.number, 0);
  for (const g of groups) if (g.shelfNumber != null) counts.set(g.shelfNumber, g._count._all);
  const shelves = [...counts.entries()].map(([shelf, count]) => ({ shelf, count })).sort((a, b) => trCollator.compare(a.shelf, b.shelf));
  const noShelf = groups.find((g) => g.shelfNumber == null)?._count._all ?? 0;
  return { shelves, noShelf };
}

async function activeLoanOf(bookId: number) {
  const loan = await prisma.loan.findFirst({ where: { bookId, status: 'ACTIVE' } });
  if (!loan) return null;
  return { ...loan, overdueDays: overdueDays(loan.dueDate), isOverdue: overdueDays(loan.dueDate) > 0 };
}

function conditionLogsOf(bookId: number) {
  return prisma.bookConditionLog.findMany({
    where: { bookId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 100,
    select: { id: true, fromCondition: true, toCondition: true, note: true, username: true, source: true, createdAt: true },
  });
}

export async function getBook(id: number) {
  const book = await prisma.book.findUnique({ where: { id }, select: bookSelect });
  if (!book) throw notFound('Kitap bulunamadı.');
  const loanCount = await prisma.loan.count({ where: { bookId: id } });
  return { ...book, activeLoan: await activeLoanOf(id), loanCount, conditionLogs: await conditionLogsOf(id) };
}

/** Barkoda göre AKTİF kitap (geri dönüşüm kutusundaki kitaplar bulunmaz) */
export async function findActiveByBarcode(barcode: string, tx: Prisma.TransactionClient | typeof prisma = prisma) {
  return tx.book.findFirst({ where: { barcode, isArchived: false } });
}

/** Aktif kitap yoksa: barkod geri dönüşüm kutusundaki bir kitaba mı ait? */
export async function isBarcodeInRecycleBin(barcode: string, tx: Prisma.TransactionClient | typeof prisma = prisma) {
  return (await tx.book.count({ where: { barcode, isArchived: true } })) > 0;
}

export async function getBookByBarcode(barcode: string) {
  const book = await prisma.book.findFirst({ where: { barcode, isArchived: false }, select: bookSelect });
  if (!book) {
    if (await isBarcodeInRecycleBin(barcode)) throw notFound(`"${barcode}" barkodlu kitap Geri Dönüşüm Kutusunda.`);
    throw notFound(`"${barcode}" barkodlu kitap bulunamadı.`);
  }
  return { ...book, activeLoan: await activeLoanOf(book.id) };
}

export async function createBook(input: BookInput, userId: number) {
  const existing = await findActiveByBarcode(input.barcode);
  if (existing) throw conflict(`"${input.barcode}" barkodu zaten "${existing.name}" kitabına kayıtlı.`);
  const inRecycleBin = await isBarcodeInRecycleBin(input.barcode);
  await assertTypeExists(input.typeId);
  const data = { name: input.name, author: input.author, barcode: input.barcode, shelfNumber: input.shelfNumber, typeId: input.typeId };
  try {
    const book = await prisma.$transaction(async (tx) => {
      const b = await tx.book.create({
        data: { ...data, status: 'AVAILABLE', condition: 'GOOD', searchKey: bookSearchKey(data), authorKey: authorSearchKey(data.author) },
        select: bookSelect,
      });
      // Yeni raf numarası girildiyse raf kaydı otomatik oluşturulur
      await ensureShelves([b.shelfNumber], tx);
      await logActivity(userId, 'BOOK_CREATE', `${b.name} isimli kitap sisteme eklendi.`, tx, {
        book: bookRef(b),
        details: diff([
          ['Kitap Adı', null, b.name],
          ['Yazar Adı', null, b.author],
          ['Barkod Kodu', null, b.barcode],
          ['Raf Numarası', null, b.shelfNumber],
          ['Tür', null, b.type?.name],
        ]),
      });
      return b;
    });
    return { book, inRecycleBin };
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      throw conflict(`"${input.barcode}" barkodu zaten kayıtlı.`);
    }
    throw e;
  }
}

export async function updateBook(id: number, input: BookInput, userId: number) {
  const book = await prisma.book.findUnique({ where: { id }, include: { type: true } });
  if (!book || book.isArchived) throw notFound('Kitap bulunamadı.');
  if (input.barcode !== book.barcode) {
    const other = await findActiveByBarcode(input.barcode);
    if (other && other.id !== id) throw conflict(`"${input.barcode}" barkodu başka bir kitaba kayıtlı.`);
  }
  await assertTypeExists(input.typeId);
  const data = { name: input.name, author: input.author, barcode: input.barcode, shelfNumber: input.shelfNumber, typeId: input.typeId };
  try {
    const updated = await prisma.$transaction(async (tx) => {
      const u = await tx.book.update({
        where: { id },
        data: { ...data, searchKey: bookSearchKey(data), authorKey: authorSearchKey(data.author) },
        select: bookSelect,
      });
      const changes = diff([
        ['Kitap Adı', book.name, u.name],
        ['Yazar Adı', book.author, u.author],
        ['Barkod Kodu', book.barcode, u.barcode],
        ['Tür', book.type?.name, u.type?.name],
      ]);
      if (changes.length) {
        await logActivity(userId, 'BOOK_UPDATE', `${u.name} isimli kitabın bilgileri güncellendi.`, tx, { book: bookRef(u), details: changes });
      }
      if (book.shelfNumber !== u.shelfNumber) {
        await ensureShelves([u.shelfNumber], tx);
        await logActivity(
          userId,
          'BOOK_SHELF',
          `${u.name} kitabının raf numarası ${shelfLabel(book.shelfNumber)} konumundan ${shelfLabel(u.shelfNumber)} konumuna değiştirildi.`,
          tx,
          { book: bookRef(u), details: [{ field: 'Raf Numarası', before: shelfLabel(book.shelfNumber), after: shelfLabel(u.shelfNumber) }] },
        );
      }
      return u;
    });
    return updated;
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      throw conflict(`"${input.barcode}" barkodu başka bir kitaba kayıtlı.`);
    }
    throw e;
  }
}

/** Seçilen kitapların raf numarasını topluca günceller */
export async function bulkUpdateShelf(ids: number[], shelfNumber: string, userId: number) {
  const unique = [...new Set(ids)];
  return prisma.$transaction(
    async (tx) => {
      const books = await tx.book.findMany({
        where: { id: { in: unique }, isArchived: false },
        select: { id: true, name: true, author: true, barcode: true, shelfNumber: true },
      });
      if (!books.length) throw notFound('Seçilen kitaplar bulunamadı.');
      // Hedef raf yeni bir numaraysa raf kaydı otomatik oluşturulur
      await ensureShelves([shelfNumber], tx);
      let updated = 0;
      const details: { field: string; before: string; after: string }[] = [];
      const sources = new Set<string | null>();
      for (const b of books) {
        if (b.shelfNumber === shelfNumber) continue;
        await tx.book.update({ where: { id: b.id }, data: { shelfNumber, searchKey: bookSearchKey({ ...b, shelfNumber }) } });
        details.push({ field: `${b.name} (${b.barcode})`, before: shelfLabel(b.shelfNumber), after: shelfLabel(shelfNumber) });
        sources.add(b.shelfNumber);
        updated++;
      }
      const from = sources.size === 1 ? ` (mevcut raf: ${shelfLabel([...sources][0])})` : '';
      await logActivity(
        userId,
        'BOOK_BULK_SHELF',
        `Toplu raf güncellemesi: ${updated} kitabın raf numarası ${shelfNumber} olarak değiştirildi${from}.`,
        tx,
        { details },
      );
      return { updated, unchanged: books.length - updated, notFound: unique.length - books.length };
    },
    { timeout: 60000 },
  );
}

/** Seçilen kitapların türünü topluca günceller */
export async function bulkUpdateType(ids: number[], typeId: number, userId: number) {
  const unique = [...new Set(ids)];
  return prisma.$transaction(
    async (tx) => {
      const type = await tx.bookType.findUnique({ where: { id: typeId } });
      if (!type) throw badRequest('Seçilen tür bulunamadı. Lütfen sayfayı yenileyin.');
      const books = await tx.book.findMany({
        where: { id: { in: unique }, isArchived: false },
        select: { id: true, name: true, barcode: true, typeId: true, type: { select: { name: true } } },
      });
      if (!books.length) throw notFound('Seçilen kitaplar bulunamadı.');
      const changed = books.filter((b) => b.typeId !== typeId);
      if (changed.length) {
        await tx.book.updateMany({ where: { id: { in: changed.map((b) => b.id) } }, data: { typeId } });
        await logActivity(userId, 'BOOK_BULK_TYPE', `Toplu tür güncellemesi: ${changed.length} kitabın türü ${type.name} olarak değiştirildi.`, tx, {
          details: changed.map((b) => ({ field: `${b.name} (${b.barcode})`, before: b.type?.name ?? 'Tür Belirtilmemiş', after: type.name })),
        });
      }
      return { typeName: type.name, updated: changed.length, unchanged: books.length - changed.length, notFound: unique.length - books.length };
    },
    { timeout: 60000 },
  );
}

/**
 * Kitabı Geri Dönüşüm Kutusuna taşır (kalıcı silmez).
 * Ödünçteki, hasarlı veya kayıp kitap silinemez. Barkod, raf ve fiziksel durum korunur.
 */
export async function deleteBook(id: number, user: ActingUser) {
  return prisma.$transaction(async (tx) => {
    const book = await tx.book.findUnique({ where: { id } });
    if (!book || book.isArchived) throw notFound('Kitap bulunamadı.');
    if (book.status === 'LOANED') throw conflict('Bu kitap şu anda ödünç verilmiş durumda. Önce iade alınmalıdır.');
    if (book.condition === 'DAMAGED' || book.condition === 'LOST') {
      throw conflict(`${CONDITION_LABEL[book.condition]} olarak işaretlenmiş kitaplar silinemez.`);
    }
    const activeCount = await tx.loan.count({ where: { bookId: id, status: 'ACTIVE' } });
    if (activeCount > 0) throw conflict('Bu kitap şu anda ödünç verilmiş durumda. Önce iade alınmalıdır.');
    const moved = await tx.book.updateMany({
      where: { id, isArchived: false, status: 'AVAILABLE' },
      data: { isArchived: true, archivedAt: new Date(), archivedById: user.id, archivedBy: user.username },
    });
    if (moved.count !== 1) throw conflict('Kitap silinemedi. Lütfen listeyi yenileyip tekrar deneyin.');
    await logActivity(user.id, 'BOOK_DELETE', `${book.name} isimli kitap geri dönüşüm kutusuna taşındı.`, tx, {
      username: user.username,
      book: bookRef(book),
    });
    return {
      result: 'recycled' as const,
      message: 'Kitap Geri Dönüşüm Kutusuna taşındı. Gerekirse Geri Dönüşüm Kutusu ekranından geri yükleyebilirsiniz.',
    };
  });
}

/**
 * Seçilen kitapları topluca Geri Dönüşüm Kutusuna taşır. Tekli silmenin kuralları geçerlidir:
 * ödünçteki, hasarlı veya kayıp kitaplar atlanır ve nedeniyle birlikte döner.
 */
export async function bulkDeleteBooks(ids: number[], user: ActingUser) {
  const unique = [...new Set(ids)];
  return prisma.$transaction(
    async (tx) => {
      const books = await tx.book.findMany({
        where: { id: { in: unique }, isArchived: false },
        select: { id: true, name: true, barcode: true, status: true, condition: true },
      });
      if (!books.length) throw notFound('Seçilen kitaplar bulunamadı.');
      const onLoan = new Set((await tx.loan.findMany({ where: { status: 'ACTIVE' }, select: { bookId: true } })).map((l) => l.bookId));
      const removable: typeof books = [];
      const skipped: { id: number; name: string; barcode: string; reason: string }[] = [];
      for (const b of books) {
        const reason =
          b.status === 'LOANED' || onLoan.has(b.id) ? 'Ödünç verildi' : b.condition !== 'GOOD' ? CONDITION_LABEL[b.condition as BookCondition] : null;
        if (reason) skipped.push({ ...bookRef(b), reason });
        else removable.push(b);
      }
      if (!removable.length) throw conflict('Seçilen kitaplar silinemedi. Ödünçteki, hasarlı veya kayıp kitaplar silinemez.', { skipped });
      const moved = await tx.book.updateMany({
        where: { id: { in: removable.map((b) => b.id) }, isArchived: false },
        data: { isArchived: true, archivedAt: new Date(), archivedById: user.id, archivedBy: user.username },
      });
      if (moved.count !== removable.length) throw conflict('Kitaplar silinemedi. Lütfen listeyi yenileyip tekrar deneyin.');
      await logActivity(user.id, 'BOOK_BULK_DELETE', `Toplu silme: ${moved.count} kitap geri dönüşüm kutusuna taşındı.`, tx, {
        username: user.username,
        details: removable.map((b) => ({ field: `${b.name} (${b.barcode})`, before: 'Kütüphanede', after: 'Geri Dönüşüm Kutusunda' })),
      });
      return { deleted: moved.count, skipped, notFound: unique.length - books.length };
    },
    { timeout: 60000 },
  );
}

// ---------------- Geri Dönüşüm Kutusu ----------------

/** Kalıcı silmeyi engelleyen geçmiş kayıtlar */
async function historyCounts(ids: number[], tx: Prisma.TransactionClient | typeof prisma = prisma) {
  const map = new Map<number, { loans: number; counts: number; conditions: number }>();
  ids.forEach((id) => map.set(id, { loans: 0, counts: 0, conditions: 0 }));
  if (!ids.length) return map;
  const [loans, items, conds] = await Promise.all([
    tx.loan.groupBy({ by: ['bookId'], where: { bookId: { in: ids } }, _count: { _all: true } }),
    tx.inventoryItem.groupBy({ by: ['bookId'], where: { bookId: { in: ids } }, _count: { _all: true } }),
    tx.bookConditionLog.groupBy({ by: ['bookId'], where: { bookId: { in: ids } }, _count: { _all: true } }),
  ]);
  loans.forEach((g) => (map.get(g.bookId)!.loans = g._count._all));
  items.forEach((g) => g.bookId != null && map.has(g.bookId) && (map.get(g.bookId)!.counts = g._count._all));
  conds.forEach((g) => (map.get(g.bookId)!.conditions = g._count._all));
  return map;
}

function purgeBlockReason(h: { loans: number; counts: number; conditions: number }): string | null {
  const parts: string[] = [];
  if (h.loans) parts.push('ödünç');
  if (h.counts) parts.push('sayım');
  if (h.conditions) parts.push('durum');
  if (!parts.length) return null;
  return `Bu kitabın ${parts.join(', ')} geçmişi bulunduğu için kalıcı olarak silinemez. Geçmiş kayıtlar korunur; kitap Geri Dönüşüm Kutusunda kalabilir.`;
}

export async function listRecycleBin(query: { q?: string; page: number; pageSize: number }) {
  const and: Prisma.BookWhereInput[] = [{ isArchived: true }];
  for (const t of searchTokens(query.q)) and.push({ searchKey: { contains: t } });
  const where = { AND: and };
  const total = await prisma.book.count({ where });
  const totalPages = Math.max(1, Math.ceil(total / query.pageSize));
  const page = Math.min(query.page, totalPages);
  const rows = await prisma.book.findMany({
    where,
    select: { ...bookSelect, archivedAt: true, archivedBy: true },
    orderBy: [{ archivedAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
    skip: (page - 1) * query.pageSize,
    take: query.pageSize,
  });
  const hist = await historyCounts(rows.map((r) => r.id));
  const conflicts = new Set(
    (
      await prisma.book.findMany({
        where: { isArchived: false, barcode: { in: rows.map((r) => r.barcode) } },
        select: { barcode: true },
      })
    ).map((b) => b.barcode),
  );
  const start = (page - 1) * query.pageSize;
  return {
    items: rows.map((r, i) => {
      const h = hist.get(r.id)!;
      return {
        ...r,
        rowNo: start + i + 1,
        history: h,
        purgeBlockedReason: purgeBlockReason(h),
        barcodeConflict: conflicts.has(r.barcode),
      };
    }),
    total,
    page,
    pageSize: query.pageSize,
    totalPages,
  };
}

/** Seçilen kitapları geri yükler. Aynı barkodla aktif bir kitap varsa o kitap geri yüklenmez. */
export async function restoreBooks(ids: number[], user: ActingUser) {
  const unique = [...new Set(ids)];
  const restored: { id: number; name: string; barcode: string }[] = [];
  const failed: { id: number; name: string; barcode: string; reason: string }[] = [];
  for (const id of unique) {
    try {
      await prisma.$transaction(async (tx) => {
        const book = await tx.book.findUnique({ where: { id } });
        if (!book || !book.isArchived) throw notFound('Kitap Geri Dönüşüm Kutusunda bulunamadı.');
        const other = await findActiveByBarcode(book.barcode, tx);
        if (other) {
          throw conflict(`"${book.barcode}" barkodu şu anda "${other.name}" kitabına kayıtlı. Barkod çakışması nedeniyle geri yüklenemedi.`);
        }
        // Raf numarası ve fiziksel durum korunur
        await tx.book.update({ where: { id }, data: { isArchived: false, archivedAt: null, archivedById: null, archivedBy: null } });
        await logActivity(user.id, 'BOOK_RESTORE', `${book.name} isimli kitap geri dönüşüm kutusundan geri yüklendi.`, tx, {
          username: user.username,
          book: bookRef(book),
        });
        restored.push(bookRef(book));
      });
    } catch (e) {
      const book = await prisma.book.findUnique({ where: { id }, select: { name: true, barcode: true } });
      let reason = e instanceof Error ? e.message : 'Geri yüklenemedi.';
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        reason = 'Bu barkod başka bir aktif kitaba kayıtlı. Barkod çakışması nedeniyle geri yüklenemedi.';
      }
      failed.push({ id, name: book?.name ?? '', barcode: book?.barcode ?? '', reason });
    }
  }
  if (!restored.length && unique.length === 1 && failed.length === 1) {
    throw conflict(failed[0].reason, { failed });
  }
  return { restored: restored.length, failed };
}

/** Kalıcı silme (yalnızca yönetici). Ödünç, sayım veya durum geçmişi olan kitap kalıcı silinemez. */
export async function purgeBook(id: number, user: ActingUser) {
  return prisma.$transaction(async (tx) => {
    const book = await tx.book.findUnique({ where: { id } });
    if (!book) throw notFound('Kitap bulunamadı.');
    if (!book.isArchived) throw conflict('Yalnızca Geri Dönüşüm Kutusundaki kitaplar kalıcı olarak silinebilir.');
    const reason = purgeBlockReason((await historyCounts([id], tx)).get(id)!);
    if (reason) throw conflict(reason);
    await tx.book.delete({ where: { id } });
    await logActivity(user.id, 'BOOK_PURGE', `${book.name} isimli kitap kalıcı olarak silindi.`, tx, {
      username: user.username,
      book: bookRef(book),
      details: diff([
        ['Kitap Adı', book.name, null],
        ['Yazar Adı', book.author, null],
        ['Barkod Kodu', book.barcode, null],
        ['Raf Numarası', book.shelfNumber, null],
      ]),
    });
    return { message: `"${book.name}" kitabı kalıcı olarak silindi.` };
  });
}

/**
 * Kitabın fiziksel durumunu değiştirir (Sağlam / Hasarlı / Kayıp) ve tarihçeye yazar.
 * Ödünç durumu bu işlemle DEĞİŞMEZ; aktif ödünç kaydı varsa kapatılmaz.
 */
export async function changeCondition(
  id: number,
  input: { condition: BookCondition; note: string | null },
  user: ActingUser,
  source: 'MANUAL' | 'INVENTORY' = 'MANUAL',
  txArg?: Prisma.TransactionClient,
) {
  const run = async (tx: Prisma.TransactionClient) => {
    const book = await tx.book.findUnique({ where: { id } });
    if (!book || book.isArchived) throw notFound('Kitap bulunamadı.');
    if (book.condition === input.condition) {
      throw badRequest(`Kitap zaten "${CONDITION_LABEL[input.condition]}" durumunda.`);
    }
    const updated = await tx.book.update({ where: { id }, data: { condition: input.condition }, select: bookSelect });
    await tx.bookConditionLog.create({
      data: {
        bookId: id,
        fromCondition: book.condition,
        toCondition: input.condition,
        note: input.note,
        userId: user.id,
        username: user.username,
        source,
      },
    });
    const before = CONDITION_LABEL[book.condition];
    const after = CONDITION_LABEL[input.condition];
    await logActivity(
      user.id,
      'BOOK_CONDITION',
      `${book.name} kitabının durumu ${before} durumundan ${after} durumuna değiştirildi${source === 'INVENTORY' ? ' (kitap sayımı sonucu)' : ''}.`,
      tx,
      { username: user.username, book: bookRef(book), details: [{ field: 'Kitap Durumu', before, after }] },
    );
    return updated;
  };
  return txArg ? run(txArg) : prisma.$transaction(run);
}

/** Seçilen kitapların fiziksel durumunu topluca değiştirir; her kitabın durum geçmişine ayrı kayıt yazılır. Ödünç kayıtları değişmez. */
export async function bulkChangeCondition(ids: number[], input: { condition: BookCondition; note: string | null }, user: ActingUser) {
  const unique = [...new Set(ids)];
  return prisma.$transaction(
    async (tx) => {
      const books = await tx.book.findMany({
        where: { id: { in: unique }, isArchived: false },
        select: { id: true, name: true, barcode: true, condition: true },
      });
      if (!books.length) throw notFound('Seçilen kitaplar bulunamadı.');
      const changed = books.filter((b) => b.condition !== input.condition);
      const after = CONDITION_LABEL[input.condition];
      if (!changed.length) throw badRequest(`Seçilen kitaplar zaten "${after}" durumunda.`);
      await tx.book.updateMany({ where: { id: { in: changed.map((b) => b.id) } }, data: { condition: input.condition } });
      await tx.bookConditionLog.createMany({
        data: changed.map((b) => ({
          bookId: b.id,
          fromCondition: b.condition,
          toCondition: input.condition,
          note: input.note,
          userId: user.id,
          username: user.username,
          source: 'MANUAL',
        })),
      });
      await logActivity(user.id, 'BOOK_BULK_CONDITION', `Toplu durum güncellemesi: ${changed.length} kitabın durumu ${after} olarak değiştirildi.`, tx, {
        username: user.username,
        details: changed.map((b) => ({ field: `${b.name} (${b.barcode})`, before: CONDITION_LABEL[b.condition as BookCondition], after })),
      });
      return { updated: changed.length, unchanged: books.length - changed.length, notFound: unique.length - books.length };
    },
    { timeout: 60000 },
  );
}

export async function bookHistory(id: number) {
  const book = await prisma.book.findUnique({ where: { id }, select: bookSelect });
  if (!book) throw notFound('Kitap bulunamadı.');
  const loans = await prisma.loan.findMany({ where: { bookId: id }, orderBy: { loanDate: 'desc' } });
  return {
    book,
    loans: loans.map((l) => ({
      ...l,
      overdueDays: l.status === 'ACTIVE' ? overdueDays(l.dueDate) : l.returnDate ? overdueDays(l.dueDate, l.returnDate) : 0,
    })),
    conditionLogs: await conditionLogsOf(id),
  };
}

export { displayStatus };
