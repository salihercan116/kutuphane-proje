import type { Prisma } from '@prisma/client';
import { prisma } from '../db';
import { badRequest, conflict, notFound } from '../utils/errors';
import { normalizeSearch, trCollator } from '../utils/text';
import { diff, logActivity } from './activity.service';
import type { ActingUser } from './book.service';

/**
 * KİTAP TÜRLERİ (Roman, Hikâye, Şiir, Tarih …)
 * Her kitabın tek bir türü vardır; kitap ekleme ve düzenlemede zorunludur.
 * - Tür adları büyük/küçük harf ve Türkçe karakter ayrımı olmadan benzersizdir (nameKey).
 * - Kitaplarda (geri dönüşüm kutusundakiler dahil) kullanılan tür silinemez.
 */

type Tx = Prisma.TransactionClient | typeof prisma;

export async function listTypes() {
  const [types, groups] = await Promise.all([
    prisma.bookType.findMany(),
    prisma.book.groupBy({ by: ['typeId'], where: { isArchived: false }, _count: { _all: true } }),
  ]);
  const counts = new Map(groups.map((g) => [g.typeId, g._count._all]));
  return {
    items: types.map((t) => ({ id: t.id, name: t.name, bookCount: counts.get(t.id) ?? 0 })).sort((a, b) => trCollator.compare(a.name, b.name)),
    /** Türü belirtilmemiş (alan zorunlu olmadan önce eklenmiş) kitap sayısı */
    none: counts.get(null) ?? 0,
  };
}

async function assertNameFree(nameKey: string, name: string, tx: Tx, exceptId?: number) {
  const other = await tx.bookType.findUnique({ where: { nameKey } });
  if (other && other.id !== exceptId) throw conflict(`"${name}" türü zaten kayıtlı.`);
}

export async function createType(name: string, user: ActingUser) {
  const nameKey = normalizeSearch(name);
  return prisma.$transaction(async (tx) => {
    await assertNameFree(nameKey, name, tx);
    const t = await tx.bookType.create({ data: { name, nameKey } });
    await logActivity(user.id, 'TYPE_CREATE', `${t.name} türü eklendi.`, tx, { username: user.username, details: diff([['Tür Adı', null, t.name]]) });
    return t;
  });
}

export async function updateType(id: number, name: string, user: ActingUser) {
  const nameKey = normalizeSearch(name);
  return prisma.$transaction(async (tx) => {
    const before = await tx.bookType.findUnique({ where: { id } });
    if (!before) throw notFound('Tür bulunamadı.');
    await assertNameFree(nameKey, name, tx, id);
    const after = await tx.bookType.update({ where: { id }, data: { name, nameKey } });
    const details = diff([['Tür Adı', before.name, after.name]]);
    if (details.length) await logActivity(user.id, 'TYPE_UPDATE', `${before.name} türünün adı ${after.name} olarak değiştirildi.`, tx, { username: user.username, details });
    return after;
  });
}

export async function deleteType(id: number, user: ActingUser) {
  return prisma.$transaction(async (tx) => {
    const t = await tx.bookType.findUnique({ where: { id } });
    if (!t) throw notFound('Tür bulunamadı.');
    const used = await tx.book.count({ where: { typeId: id } });
    if (used) throw conflict(`"${t.name}" türü ${used} kitapta kullanılıyor (Geri Dönüşüm Kutusu dahil); silinemez. Önce bu kitapların türünü değiştirin.`);
    await tx.bookType.delete({ where: { id } });
    await logActivity(user.id, 'TYPE_DELETE', `${t.name} türü silindi.`, tx, { username: user.username, details: diff([['Tür Adı', t.name, null]]) });
    return { message: `${t.name} türü silindi.` };
  });
}

/** Kitap kaydında seçilen türün gerçekten var olduğunu denetler */
export async function assertTypeExists(id: number) {
  if (!(await prisma.bookType.count({ where: { id } }))) throw badRequest('Seçilen tür bulunamadı. Lütfen sayfayı yenileyin.');
}

/** Excel ile ekleme: adları tür numaralarına çevirir, listede olmayan türleri oluşturur (raflarda olduğu gibi) */
export async function ensureTypes(names: string[], tx: Tx, createdNames: string[]) {
  const ids = new Map((await tx.bookType.findMany()).map((t) => [t.nameKey, t.id]));
  for (const name of names) {
    const nameKey = normalizeSearch(name);
    if (ids.has(nameKey)) continue;
    ids.set(nameKey, (await tx.bookType.create({ data: { name, nameKey } })).id);
    createdNames.push(name);
  }
  return (name: string) => ids.get(normalizeSearch(name))!;
}
