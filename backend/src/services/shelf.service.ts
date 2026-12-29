import { Prisma } from '@prisma/client';
import { prisma } from '../db';
import { conflict, notFound } from '../utils/errors';
import { bookSearchKey, trCollator } from '../utils/text';
import { diff, logActivity } from './activity.service';
import { bookSelect, type ActingUser } from './book.service';

/**
 * RAF YÖNETİMİ
 * Kitaplar raf numarasını metin olarak taşır (Books.shelfNumber). Shelves tablosu raf listesini ve açıklamaları tutar.
 * - Kitaplarda kullanılan her raf numarası için raf kaydı otomatik oluşturulur (kitap ekleme, düzenleme, toplu taşıma, Excel).
 * - Raf numarası değişince o rafa kayıtlı bütün kitapların (geri dönüşüm kutusundakiler dahil) raf numarası aynı işlemde güncellenir.
 *   Tamamlanmış sayımların geçmiş raf bilgisi (InventoryItems) DEĞİŞTİRİLMEZ.
 * - İçinde kitap bulunan raf silinemez.
 */

type Tx = Prisma.TransactionClient | typeof prisma;

const OPEN_COUNT = ['ACTIVE', 'PAUSED'];

/** Verilen raf numaraları için eksik raf kayıtlarını oluşturur (kitaplar değişmez) */
export async function ensureShelves(numbers: (string | null | undefined)[], tx: Tx = prisma, createdNames?: string[]) {
  const wanted = [...new Set(numbers.filter((n): n is string => !!n && !!n.trim()))];
  if (!wanted.length) return 0;
  let created = 0;
  for (let i = 0; i < wanted.length; i += 500) {
    const chunk = wanted.slice(i, i + 500);
    const existing = new Set((await tx.shelf.findMany({ where: { number: { in: chunk } }, select: { number: true } })).map((s) => s.number));
    for (const number of chunk) {
      if (existing.has(number)) continue;
      await tx.shelf.create({ data: { number } });
      created++;
      createdNames?.push(number);
    }
  }
  return created;
}

/** Açılışta ve yedek geri yüklendikten sonra: kitaplarda kullanılan ama raf kaydı olmayan raf numaralarını kaydeder */
export async function syncShelves() {
  const groups = await prisma.book.groupBy({ by: ['shelfNumber'], where: { shelfNumber: { not: null } } });
  return ensureShelves(groups.map((g) => g.shelfNumber));
}

export type ShelfCounts = { total: number; available: number; loaned: number; damaged: number; lost: number };

const emptyCounts = (): ShelfCounts => ({ total: 0, available: 0, loaned: 0, damaged: 0, lost: 0 });

/** Raf bazında kitap sayıları (geri dönüşüm kutusundakiler hariç); anahtar null = Raf Belirtilmemiş */
async function countsByShelf(where: Prisma.BookWhereInput = {}) {
  const groups = await prisma.book.groupBy({
    by: ['shelfNumber', 'status', 'condition'],
    where: { isArchived: false, ...where },
    _count: { _all: true },
  });
  const map = new Map<string | null, ShelfCounts>();
  for (const g of groups) {
    const c = map.get(g.shelfNumber) ?? emptyCounts();
    const n = g._count._all;
    c.total += n;
    // Görüntü durumu önceliği: Kayıp > Hasarlı > Ödünç > Kütüphanede
    if (g.condition === 'LOST') c.lost += n;
    else if (g.condition === 'DAMAGED') c.damaged += n;
    else if (g.status === 'LOANED') c.loaned += n;
    else c.available += n;
    map.set(g.shelfNumber, c);
  }
  return map;
}

/** Raf kartları: tüm raflar ve kitap sayıları + Raf Belirtilmemiş özeti */
export async function listShelfCards() {
  const [shelves, counts] = await Promise.all([prisma.shelf.findMany(), countsByShelf()]);
  const items = shelves
    .map((s) => ({ id: s.id, number: s.number, description: s.description, createdAt: s.createdAt, updatedAt: s.updatedAt, ...(counts.get(s.number) ?? emptyCounts()) }))
    .sort((a, b) => trCollator.compare(a.number, b.number));
  return { items, none: counts.get(null) ?? emptyCounts() };
}

async function shelfOr404(id: number, tx: Tx = prisma) {
  const s = await tx.shelf.findUnique({ where: { id } });
  if (!s) throw notFound('Raf bulunamadı.');
  return s;
}

/** Raf detayı: raf bilgisi, sayılar ve raftaki kitaplar. id = 'none' → Raf Belirtilmemiş kitaplar */
export async function shelfDetail(id: number | 'none') {
  const shelf = id === 'none' ? null : await shelfOr404(id);
  const number = shelf ? shelf.number : null;
  const books = await prisma.book.findMany({ where: { isArchived: false, shelfNumber: number }, select: bookSelect });
  books.sort((a, b) => trCollator.compare(a.name, b.name) || trCollator.compare(a.barcode, b.barcode));
  const counts = (await countsByShelf({ shelfNumber: number })).get(number) ?? emptyCounts();
  const archived = await prisma.book.count({ where: { isArchived: true, shelfNumber: number } });
  const openCount = shelf
    ? await prisma.inventoryCount.findFirst({
        where: { status: { in: OPEN_COUNT }, OR: [{ scope: 'ALL' }, { scope: 'SHELF', shelfNumber: shelf.number }] },
        select: { id: true, scope: true, shelfNumber: true, status: true },
      })
    : null;
  return {
    shelf: shelf ? { id: shelf.id, number: shelf.number, description: shelf.description, createdAt: shelf.createdAt, updatedAt: shelf.updatedAt } : null,
    counts,
    archivedCount: archived,
    openCount,
    books: books.map((b, i) => ({ ...b, rowNo: i + 1 })),
  };
}

export async function createShelf(input: { number: string; description: string | null }, user: ActingUser) {
  const existing = await prisma.shelf.findUnique({ where: { number: input.number } });
  if (existing) throw conflict(`"${input.number}" numaralı raf zaten kayıtlı. Raf numaraları benzersiz olmalıdır.`);
  try {
    const shelf = await prisma.$transaction(async (tx) => {
      const s = await tx.shelf.create({ data: { number: input.number, description: input.description } });
      await logActivity(user.id, 'SHELF_CREATE', `${s.number} numaralı raf oluşturuldu.`, tx, {
        username: user.username,
        details: diff([
          ['Raf Numarası', null, s.number],
          ['Raf Açıklaması', null, s.description],
        ]),
      });
      return s;
    });
    return shelf;
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      throw conflict(`"${input.number}" numaralı raf zaten kayıtlı. Raf numaraları benzersiz olmalıdır.`);
    }
    throw e;
  }
}

/**
 * Raf numarasını ve/veya açıklamasını değiştirir.
 * Numara değişirse rafa kayıtlı tüm kitapların raf numarası aynı işlemde (tümü ya da hiçbiri) güncellenir.
 * Devam eden bir sayım rafı kapsıyorsa numara değiştirilemez (sayım listesi karışmasın diye).
 */
export async function updateShelf(id: number, input: { number?: string; description?: string | null }, user: ActingUser) {
  try {
    return await prisma.$transaction(
      async (tx) => {
        const shelf = await shelfOr404(id, tx);
        const nextNumber = input.number ?? shelf.number;
        const nextDescription = input.description === undefined ? shelf.description : input.description;
        let moved = 0;
        if (nextNumber !== shelf.number) {
          const other = await tx.shelf.findUnique({ where: { number: nextNumber } });
          if (other) throw conflict(`"${nextNumber}" numaralı raf zaten kayıtlı. Raf numaraları benzersiz olmalıdır.`);
          const open = await tx.inventoryCount.findFirst({
            where: { status: { in: OPEN_COUNT }, OR: [{ scope: 'ALL' }, { scope: 'SHELF', shelfNumber: shelf.number }] },
          });
          if (open) {
            throw conflict('Bu rafı kapsayan devam eden bir kitap sayımı bulunuyor. Raf numarasını değiştirmeden önce sayımı tamamlayın.');
          }
          const books = await tx.book.findMany({
            where: { shelfNumber: shelf.number },
            select: { id: true, name: true, author: true, barcode: true },
          });
          for (const b of books) {
            await tx.book.update({ where: { id: b.id }, data: { shelfNumber: nextNumber, searchKey: bookSearchKey({ ...b, shelfNumber: nextNumber }) } });
          }
          moved = books.length;
        }
        const updated = await tx.shelf.update({ where: { id }, data: { number: nextNumber, description: nextDescription } });
        const details = diff([
          ['Raf Numarası', shelf.number, updated.number],
          ['Raf Açıklaması', shelf.description, updated.description],
        ]);
        if (moved) details.push({ field: 'Raf Numarası Güncellenen Kitap', before: '—', after: String(moved) });
        if (details.length) {
          const desc =
            shelf.number !== updated.number
              ? `${shelf.number} numaralı rafın numarası ${updated.number} olarak değiştirildi (${moved} kitap güncellendi).`
              : `${updated.number} numaralı rafın açıklaması değiştirildi.`;
          await logActivity(user.id, 'SHELF_UPDATE', desc, tx, { username: user.username, details });
        }
        return { shelf: updated, movedBooks: moved };
      },
      { timeout: 60000 },
    );
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      throw conflict('Bu raf numarası zaten kayıtlı. Raf numaraları benzersiz olmalıdır.');
    }
    throw e;
  }
}

/** Rafı siler. Rafa kayıtlı kitap (geri dönüşüm kutusundakiler dahil) varsa silinmez. */
export async function deleteShelf(id: number, user: ActingUser) {
  return prisma.$transaction(async (tx) => {
    const shelf = await shelfOr404(id, tx);
    const [active, archived] = await Promise.all([
      tx.book.count({ where: { shelfNumber: shelf.number, isArchived: false } }),
      tx.book.count({ where: { shelfNumber: shelf.number, isArchived: true } }),
    ]);
    if (active) {
      throw conflict(`${shelf.number} numaralı rafta ${active} kitap bulunuyor. İçinde kitap bulunan raf silinemez; önce kitapları başka rafa taşıyın.`);
    }
    if (archived) {
      throw conflict(
        `Geri Dönüşüm Kutusunda ${shelf.number} rafına kayıtlı ${archived} kitap bulunuyor. Bu kitaplar geri yüklenebileceği için raf silinemez.`,
      );
    }
    await tx.shelf.delete({ where: { id } });
    await logActivity(user.id, 'SHELF_DELETE', `${shelf.number} numaralı raf silindi.`, tx, {
      username: user.username,
      details: diff([
        ['Raf Numarası', shelf.number, null],
        ['Raf Açıklaması', shelf.description, null],
      ]),
    });
    return { message: `${shelf.number} numaralı raf silindi.` };
  });
}

/** Rafsız kitap sayısı ve raf kaydı olmayan raf numaraları (sağlık kontrolü için) */
export async function shelfLinkIssues() {
  const [groups, shelves] = await Promise.all([
    prisma.book.groupBy({ by: ['shelfNumber'], where: { isArchived: false }, _count: { _all: true } }),
    prisma.shelf.findMany({ select: { number: true } }),
  ]);
  const known = new Set(shelves.map((s) => s.number));
  const unregistered = groups.filter((g) => g.shelfNumber != null && !known.has(g.shelfNumber));
  return {
    noShelf: groups.find((g) => g.shelfNumber == null)?._count._all ?? 0,
    unregisteredShelves: unregistered.map((g) => g.shelfNumber as string),
    unregisteredBooks: unregistered.reduce((s, g) => s + g._count._all, 0),
  };
}
