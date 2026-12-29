import { Prisma } from '@prisma/client';
import { prisma } from '../db';
import { badRequest, conflict, notFound, AppError } from '../utils/errors';
import { dateStamp, formatDateTime } from '../utils/dates';
import { normalizeSearch, trCollator } from '../utils/text';
import { logActivity } from './activity.service';
import { bookSelect, changeCondition, isBarcodeInRecycleBin, type ActingUser } from './book.service';
import { buildReport, type ReportColumn } from './excel.service';
import type { InventoryCategory } from '../validators/inventory.validator';

/**
 * KİTAP SAYIMI
 * - Sayım başlarken kapsamdaki kitapların listesi (anlık görüntü) InventoryItems tablosuna yazılır.
 * - Her okutma anında veritabanına kaydedilir; tarayıcı kapansa veya bilgisayar yeniden başlasa da sayım kaldığı yerden sürer.
 * - Kitabın kayıtlı rafı sayım sırasında DEĞİŞTİRİLMEZ; yanlış raftaki kitap yalnızca raporlanır.
 * - Bulunamayan kitaplar otomatik olarak kayıp yapılmaz; görevli tek tek veya topluca işaretler.
 * - Ödünç durumu sayım anındaki güncel bilgiden alınır (sayım sırasında yapılan ödünç/iade işlemleri dikkate alınır).
 */

export type ItemResult = 'FOUND' | 'MISPLACED' | 'MISSING' | 'LOANED' | 'DAMAGED' | 'LOST';

const OPEN_STATUSES = ['ACTIVE', 'PAUSED'];

type ItemRow = Prisma.InventoryItemGetPayload<object>;
type BookState = { status: string; condition: string; shelfNumber: string | null; isArchived: boolean };

export const RESULT_LABEL: Record<ItemResult, string> = {
  FOUND: 'Yerinde Bulundu',
  MISPLACED: 'Yanlış Rafta',
  MISSING: 'Bulunamadı',
  LOANED: 'Ödünç Verilmiş',
  DAMAGED: 'Hasarlı',
  LOST: 'Önceden Kayıp',
};

export const scopeLabel = (c: { scope: string; shelfNumber: string | null }) =>
  c.scope === 'SHELF' ? `Raf ${c.shelfNumber}` : 'Tüm Kütüphane';

/** Okutulmamış kitabın sınıfı: kitabın GÜNCEL durumuna göre (silinmişse sayım başlangıcındaki duruma göre) */
function classify(item: ItemRow, book: BookState | undefined): ItemResult {
  if (item.scannedAt) return item.misplaced ? 'MISPLACED' : 'FOUND';
  const condition = book ? book.condition : item.conditionAtStart;
  const loaned = book ? book.status === 'LOANED' : item.loanedAtStart;
  if (condition === 'LOST') return 'LOST';
  if (loaned) return 'LOANED';
  if (condition === 'DAMAGED') return 'DAMAGED';
  return 'MISSING';
}

async function loadItems(countId: number) {
  const items = await prisma.inventoryItem.findMany({ where: { countId } });
  const ids = items.map((i) => i.bookId).filter((x): x is number => x != null);
  const books = new Map<number, BookState>();
  for (let i = 0; i < ids.length; i += 900) {
    const chunk = await prisma.book.findMany({
      where: { id: { in: ids.slice(i, i + 900) } },
      select: { id: true, status: true, condition: true, shelfNumber: true, isArchived: true },
    });
    chunk.forEach((b) => books.set(b.id, b));
  }
  return { items, books };
}

type Classified = ItemRow & { category: ItemResult; book?: BookState };

async function classifiedItems(count: { id: number; status: string }): Promise<Classified[]> {
  const { items, books } = await loadItems(count.id);
  return items.map((it) => {
    const book = it.bookId != null ? books.get(it.bookId) : undefined;
    const category = count.status === 'COMPLETED' && it.result ? (it.result as ItemResult) : classify(it, book);
    return { ...it, category, book };
  });
}

function computeStats(items: Classified[]) {
  const inScope = items.filter((i) => i.inScope);
  const by = (c: ItemResult, list = inScope) => list.filter((i) => i.category === c).length;
  const expected = inScope.length;
  const pending = by('MISSING');
  return {
    expected,
    counted: items.filter((i) => i.scannedAt).length,
    found: items.filter((i) => i.category === 'FOUND').length,
    misplaced: items.filter((i) => i.category === 'MISPLACED').length,
    pending,
    loaned: by('LOANED'),
    damaged: by('DAMAGED'),
    lost: by('LOST'),
    extra: items.filter((i) => !i.inScope).length,
    completion: expected ? Math.floor(((expected - pending) / expected) * 1000) / 10 : 100,
  };
}

async function getCountOr404(id: number) {
  const count = await prisma.inventoryCount.findUnique({ where: { id } });
  if (!count) throw notFound('Sayım kaydı bulunamadı.');
  return count;
}

export async function startCount(input: { scope: 'ALL' | 'SHELF'; shelfNumber?: string | null }, user: ActingUser) {
  const open = await prisma.inventoryCount.findFirst({ where: { status: { in: OPEN_STATUSES } } });
  if (open) {
    throw conflict('Devam eden bir sayım bulunuyor. Yeni sayım başlatmadan önce mevcut sayımı tamamlayın.', { activeId: open.id });
  }
  const shelf = input.scope === 'SHELF' ? input.shelfNumber ?? null : null;
  const books = await prisma.book.findMany({
    where: { isArchived: false, ...(input.scope === 'SHELF' ? { shelfNumber: shelf } : {}) },
    select: { id: true, name: true, author: true, barcode: true, shelfNumber: true, status: true, condition: true },
  });
  if (!books.length) {
    throw badRequest(input.scope === 'SHELF' ? `"${shelf}" rafında kayıtlı kitap bulunmuyor.` : 'Sayılacak kitap bulunmuyor.');
  }
  const count = await prisma.$transaction(
    async (tx) => {
      const again = await tx.inventoryCount.findFirst({ where: { status: { in: OPEN_STATUSES } } });
      if (again) throw conflict('Devam eden bir sayım bulunuyor.', { activeId: again.id });
      const created = await tx.inventoryCount.create({
        data: {
          scope: input.scope,
          shelfNumber: shelf,
          status: 'ACTIVE',
          userId: user.id,
          username: user.username,
          expectedCount: books.length,
        },
      });
      for (let i = 0; i < books.length; i += 500) {
        await tx.inventoryItem.createMany({
          data: books.slice(i, i + 500).map((b) => ({
            countId: created.id,
            bookId: b.id,
            name: b.name,
            author: b.author,
            barcode: b.barcode,
            expectedShelf: b.shelfNumber,
            inScope: true,
            conditionAtStart: b.condition,
            loanedAtStart: b.status === 'LOANED',
          })),
        });
      }
      await logActivity(user.id, 'INVENTORY_START', `Kitap sayımı başlatıldı (#${created.id}): ${scopeLabel(created)}, ${books.length} kitap`, tx);
      return created;
    },
    { timeout: 60000 },
  );
  return getCountDetail(count.id);
}

export async function getCountDetail(id: number) {
  const count = await getCountOr404(id);
  const items = await classifiedItems(count);
  const recent = items
    .filter((i) => i.scannedAt)
    .sort((a, b) => b.scannedAt!.getTime() - a.scannedAt!.getTime() || b.id - a.id)
    .slice(0, 15)
    .map(itemView);
  return { count: { ...count, scopeLabel: scopeLabel(count) }, stats: computeStats(items), recent };
}

function itemView(i: Classified) {
  return {
    id: i.id,
    bookId: i.bookId,
    name: i.name,
    author: i.author,
    barcode: i.barcode,
    expectedShelf: i.expectedShelf,
    currentShelf: i.book ? i.book.shelfNumber : i.expectedShelf,
    scannedShelf: i.scannedShelf,
    scannedAt: i.scannedAt,
    misplaced: i.misplaced,
    inScope: i.inScope,
    category: i.category,
    currentCondition: i.book?.condition ?? null,
    currentStatus: i.book?.status ?? null,
    bookExists: !!i.book && !i.book.isArchived,
    markedLostAt: i.markedLostAt,
  };
}

const CATEGORY_FILTER: Record<InventoryCategory, (i: Classified) => boolean> = {
  all: () => true,
  scanned: (i) => !!i.scannedAt,
  found: (i) => i.category === 'FOUND',
  misplaced: (i) => i.category === 'MISPLACED',
  pending: (i) => i.category === 'MISSING',
  missing: (i) => i.category === 'MISSING',
  loaned: (i) => i.category === 'LOANED',
  damaged: (i) => i.category === 'DAMAGED',
  lost: (i) => i.category === 'LOST',
};

export async function listItems(id: number, query: { category: InventoryCategory; q?: string; page: number; pageSize: number }) {
  const count = await getCountOr404(id);
  let items = (await classifiedItems(count)).filter(CATEGORY_FILTER[query.category]);
  const q = query.q ? normalizeSearch(query.q) : '';
  if (q) items = items.filter((i) => normalizeSearch(`${i.name} | ${i.author} | ${i.barcode} | ${i.expectedShelf || ''}`).includes(q));
  items.sort((a, b) => {
    if (query.category === 'scanned' || query.category === 'found' || query.category === 'misplaced') {
      return b.scannedAt!.getTime() - a.scannedAt!.getTime() || b.id - a.id;
    }
    const sa = a.expectedShelf, sb = b.expectedShelf;
    const shelfCmp = sa === sb ? 0 : sa == null ? 1 : sb == null ? -1 : trCollator.compare(sa, sb);
    return shelfCmp || trCollator.compare(a.name, b.name) || trCollator.compare(a.barcode, b.barcode);
  });
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / query.pageSize));
  const page = Math.min(query.page, totalPages);
  const start = (page - 1) * query.pageSize;
  return {
    items: items.slice(start, start + query.pageSize).map((it, n) => ({ ...itemView(it), rowNo: start + n + 1 })),
    total,
    page,
    pageSize: query.pageSize,
    totalPages,
  };
}

export async function scanBook(id: number, input: { barcode: string; shelf?: string | null }) {
  const count = await getCountOr404(id);
  if (count.status === 'COMPLETED') throw conflict('Bu sayım tamamlanmış. Yeni okutma yapılamaz.');
  if (count.status === 'PAUSED') throw conflict('Sayım duraklatıldı. Okutmaya devam etmek için "Sayıma Devam Et" butonuna basın.');

  // Geri Dönüşüm Kutusundaki kitaplar sayıma dahil edilmez
  const book = await prisma.book.findFirst({ where: { barcode: input.barcode, isArchived: false }, select: bookSelect });
  if (!book) {
    if (await isBarcodeInRecycleBin(input.barcode)) {
      throw conflict(`"${input.barcode}" barkodlu kitap Geri Dönüşüm Kutusunda; sayıma dahil edilmez.`, { archived: true });
    }
    throw new AppError(404, `"${input.barcode}" barkodu sistemde kayıtlı değil.`, { unknown: true });
  }

  // Fiziksel raf: raf sayımında sayılan raf, tüm kütüphane sayımında görevlinin seçtiği raf
  const physicalShelf = count.scope === 'SHELF' ? count.shelfNumber : input.shelf ?? null;
  const misplaced = !!physicalShelf && !!book.shelfNumber && book.shelfNumber !== physicalShelf;
  const now = new Date();

  let duplicate = false;
  let inScope = true;
  const existing = await prisma.inventoryItem.findUnique({ where: { countId_bookId: { countId: id, bookId: book.id } } });
  if (existing) {
    inScope = existing.inScope;
    if (existing.scannedAt) duplicate = true;
    else {
      const upd = await prisma.inventoryItem.updateMany({
        where: { id: existing.id, scannedAt: null },
        data: { scannedAt: now, scannedShelf: physicalShelf, misplaced },
      });
      duplicate = upd.count === 0;
    }
  } else {
    // Sayım listesinde olmayan kitap (başka raftan veya sayım başladıktan sonra eklenmiş)
    inScope = false;
    try {
      await prisma.inventoryItem.create({
        data: {
          countId: id,
          bookId: book.id,
          name: book.name,
          author: book.author,
          barcode: book.barcode,
          expectedShelf: book.shelfNumber,
          inScope: false,
          conditionAtStart: book.condition,
          loanedAtStart: book.status === 'LOANED',
          scannedAt: now,
          scannedShelf: physicalShelf,
          misplaced,
        },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') duplicate = true;
      else throw e;
    }
  }

  const item = await prisma.inventoryItem.findUnique({ where: { countId_bookId: { countId: id, bookId: book.id } } });
  const warnings: string[] = [];
  if (duplicate) warnings.push('Bu kitap bu sayımda daha önce okutuldu; sayıya tekrar eklenmedi.');
  const isMisplaced = item?.misplaced ?? misplaced;
  if (isMisplaced) warnings.push(`Bu kitap yanlış rafta. Kayıtlı rafı: ${book.shelfNumber}. Kitabın kayıtlı rafı değiştirilmedi.`);
  else if (count.scope === 'SHELF' && !inScope) {
    warnings.push(book.shelfNumber ? `Bu kitap ${book.shelfNumber} rafına kayıtlı.` : 'Bu kitabın kayıtlı bir rafı yok (Raf Belirtilmemiş).');
  }
  if (book.status === 'LOANED') warnings.push('Bu kitap sistemde ödünç verilmiş görünüyor; iade işlemi yapılmamış olabilir.');
  if (book.condition === 'LOST') warnings.push('Bu kitap kayıp olarak işaretli. Kitap bulunduğu için durumunu güncelleyebilirsiniz.');
  if (book.condition === 'DAMAGED') warnings.push('Bu kitap hasarlı olarak işaretli.');

  const detail = await getCountDetail(id);
  return {
    outcome: duplicate ? 'DUPLICATE' : isMisplaced ? 'MISPLACED' : 'COUNTED',
    book: { id: book.id, name: book.name, author: book.author, barcode: book.barcode, shelfNumber: book.shelfNumber, status: book.status, condition: book.condition },
    physicalShelf,
    misplaced: isMisplaced,
    inScope,
    scannedAt: item?.scannedAt ?? now,
    warnings,
    stats: detail.stats,
    recent: detail.recent,
  };
}

export async function setPaused(id: number, paused: boolean, user: ActingUser) {
  const count = await getCountOr404(id);
  if (count.status === 'COMPLETED') throw conflict('Bu sayım tamamlanmış.');
  if (paused && count.status === 'PAUSED') throw conflict('Sayım zaten duraklatılmış.');
  if (!paused && count.status === 'ACTIVE') throw conflict('Sayım zaten devam ediyor.');
  await prisma.inventoryCount.update({
    where: { id },
    data: { status: paused ? 'PAUSED' : 'ACTIVE', pausedAt: paused ? new Date() : null },
  });
  await logActivity(user.id, paused ? 'INVENTORY_PAUSE' : 'INVENTORY_RESUME', `Kitap sayımı ${paused ? 'duraklatıldı' : 'devam ettirildi'} (#${id})`);
  return getCountDetail(id);
}

export async function completeCount(id: number, user: ActingUser) {
  const count = await getCountOr404(id);
  if (count.status === 'COMPLETED') throw conflict('Bu sayım zaten tamamlanmış.');
  const items = await classifiedItems(count);
  const stats = computeStats(items);
  await prisma.$transaction(
    async (tx) => {
      const groups = new Map<ItemResult, number[]>();
      for (const it of items) {
        const list = groups.get(it.category) ?? [];
        list.push(it.id);
        groups.set(it.category, list);
      }
      for (const [result, ids] of groups) {
        for (let i = 0; i < ids.length; i += 900) {
          await tx.inventoryItem.updateMany({ where: { id: { in: ids.slice(i, i + 900) } }, data: { result } });
        }
      }
      const upd = await tx.inventoryCount.updateMany({
        where: { id, status: { in: OPEN_STATUSES } },
        data: {
          status: 'COMPLETED',
          completedAt: new Date(),
          completedBy: user.username,
          pausedAt: null,
          foundCount: stats.found,
          missingCount: stats.pending,
          misplacedCount: stats.misplaced,
          loanedCount: stats.loaned,
          damagedCount: stats.damaged,
          lostCount: stats.lost,
        },
      });
      if (upd.count !== 1) throw conflict('Bu sayım zaten tamamlanmış.');
      await logActivity(
        user.id,
        'INVENTORY_COMPLETE',
        `Kitap sayımı tamamlandı (#${id}): ${stats.found} yerinde, ${stats.pending} bulunamadı, ${stats.misplaced} yanlış rafta`,
        tx,
      );
    },
    { timeout: 60000 },
  );
  return getCountDetail(id);
}

/** Bulunamayan kitapları (yalnızca görevlinin seçtikleri) kayıp olarak işaretler */
export async function markLost(id: number, itemIds: number[], user: ActingUser) {
  const count = await getCountOr404(id);
  if (count.status !== 'COMPLETED') throw conflict('Kitapları kayıp olarak işaretlemek için önce sayımı tamamlayın.');
  const items = await prisma.inventoryItem.findMany({ where: { id: { in: [...new Set(itemIds)] }, countId: id, result: 'MISSING' } });
  let marked = 0;
  let skipped = itemIds.length - items.length;
  await prisma.$transaction(
    async (tx) => {
      for (const it of items) {
        const book = it.bookId != null ? await tx.book.findUnique({ where: { id: it.bookId } }) : null;
        if (!book || book.isArchived) {
          skipped++;
          continue;
        }
        if (book.condition !== 'LOST') {
          await changeCondition(book.id, { condition: 'LOST', note: `Kitap sayımı #${id} sonucunda bulunamadı.` }, user, 'INVENTORY', tx);
        }
        await tx.inventoryItem.update({ where: { id: it.id }, data: { markedLostAt: new Date() } });
        marked++;
      }
    },
    { timeout: 60000 },
  );
  return { marked, skipped };
}

export async function listCounts() {
  const counts = await prisma.inventoryCount.findMany({ orderBy: [{ startedAt: 'desc' }, { id: 'desc' }], take: 200 });
  const rows = [];
  for (const c of counts) {
    if (c.status === 'COMPLETED') {
      rows.push({ ...c, scopeLabel: scopeLabel(c), counted: c.foundCount + c.misplacedCount, missing: c.missingCount });
    } else {
      const s = computeStats(await classifiedItems(c));
      rows.push({ ...c, scopeLabel: scopeLabel(c), counted: s.counted, missing: s.pending });
    }
  }
  const active = rows.find((r) => OPEN_STATUSES.includes(r.status)) ?? null;
  return { items: rows, active };
}

const exportCols: ReportColumn[] = [
  { header: 'Sıra No', key: 'rowNo', width: 8 },
  { header: 'Kitap Adı', key: 'name', width: 40 },
  { header: 'Yazar Adı', key: 'author', width: 26 },
  { header: 'Kitap Barkod Kodu', key: 'barcode', width: 20, text: true },
  { header: 'Kayıtlı Raf', key: 'shelf', width: 14, text: true },
  { header: 'Okutulduğu Raf', key: 'scannedShelf', width: 15, text: true },
  { header: 'Sayım Sonucu', key: 'result', width: 24 },
  { header: 'Okutma Zamanı', key: 'scannedAt', width: 18 },
];

const RESULT_ORDER: ItemResult[] = ['MISSING', 'MISPLACED', 'FOUND', 'LOANED', 'DAMAGED', 'LOST'];

export async function exportCount(id: number) {
  const count = await getCountOr404(id);
  const items = await classifiedItems(count);
  const stats = computeStats(items);
  const done = count.status === 'COMPLETED';
  items.sort(
    (a, b) =>
      RESULT_ORDER.indexOf(a.category) - RESULT_ORDER.indexOf(b.category) ||
      trCollator.compare(a.expectedShelf ?? '￿', b.expectedShelf ?? '￿') ||
      trCollator.compare(a.name, b.name),
  );
  const rows = items.map((i, n) => ({
    rowNo: n + 1,
    name: i.name,
    author: i.author,
    barcode: i.barcode,
    shelf: i.expectedShelf || 'Raf Belirtilmemiş',
    scannedShelf: i.scannedShelf || '',
    result:
      i.category === 'MISSING'
        ? done
          ? i.markedLostAt
            ? 'Bulunamadı (Kayıp işaretlendi)'
            : 'Bulunamadı'
          : 'Henüz Sayılmadı'
        : RESULT_LABEL[i.category] + (i.inScope ? '' : ' (sayım listesi dışında)'),
    scannedAt: i.scannedAt ? formatDateTime(i.scannedAt) : '',
  }));
  const subtitle =
    `${scopeLabel(count)}  |  Başlangıç: ${formatDateTime(count.startedAt)}` +
    (count.completedAt ? `  |  Tamamlanma: ${formatDateTime(count.completedAt)}` : '  |  Sayım devam ediyor') +
    `  |  Beklenen ${stats.expected}, Yerinde ${stats.found}, Yanlış Rafta ${stats.misplaced}, ${done ? 'Bulunamayan' : 'Henüz Sayılmayan'} ${stats.pending}, Ödünç ${stats.loaned}, Hasarlı ${stats.damaged}, Kayıp ${stats.lost}`;
  const shelfPart = count.scope === 'SHELF' ? `_Raf_${(count.shelfNumber || '').replace(/[^\p{L}\p{N}-]/gu, '_')}` : '_Tum_Kutuphane';
  return {
    filename: `Kitap_Sayimi_${id}${shelfPart}_${dateStamp()}.xlsx`,
    buffer: await buildReport({ title: 'Kitap Sayımı Sonuç Raporu', sheetName: 'Sayım Sonucu', columns: exportCols, rows, subtitle }),
  };
}
