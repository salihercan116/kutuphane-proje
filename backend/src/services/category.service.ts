import type { Prisma } from '@prisma/client';
import { prisma } from '../db';
import { badRequest, conflict, notFound } from '../utils/errors';
import { normalizeSearch, trCollator } from '../utils/text';
import { diff, logActivity } from './activity.service';
import type { ActingUser } from './book.service';
import type { CategoryInput } from '../validators/category.validator';

/**
 * KATEGORİ VE TÜR
 * Her kategorinin kendi türleri vardır (Edebiyat → Roman, Hikâye, Şiir). Kitapta ikisi de isteğe bağlıdır.
 * - Kategori ve tür adları büyük/küçük harf ve Türkçe karakter ayrımı olmadan benzersizdir (nameKey).
 * - Kitaplarda (geri dönüşüm kutusundakiler dahil) kullanılan kategori veya tür silinemez.
 */

type Tx = Prisma.TransactionClient | typeof prisma;

const withTypes = { types: true } satisfies Prisma.CategoryInclude;
const typeNames = (types: { name: string }[]) => types.map((t) => t.name).join(', ') || null;

export async function listCategories() {
  const [categories, byCategory, byType] = await Promise.all([
    prisma.category.findMany({ include: withTypes }),
    prisma.book.groupBy({ by: ['categoryId'], where: { isArchived: false }, _count: { _all: true } }),
    prisma.book.groupBy({ by: ['typeId'], where: { isArchived: false, typeId: { not: null } }, _count: { _all: true } }),
  ]);
  const categoryCount = new Map(byCategory.map((g) => [g.categoryId, g._count._all]));
  const typeCount = new Map(byType.map((g) => [g.typeId, g._count._all]));
  return {
    items: categories
      .map((c) => ({
        id: c.id,
        name: c.name,
        bookCount: categoryCount.get(c.id) ?? 0,
        types: c.types
          .map((t) => ({ id: t.id, name: t.name, bookCount: typeCount.get(t.id) ?? 0 }))
          .sort((a, b) => trCollator.compare(a.name, b.name)),
      }))
      .sort((a, b) => trCollator.compare(a.name, b.name)),
    /** Kategorisi belirtilmemiş kitap sayısı */
    none: categoryCount.get(null) ?? 0,
  };
}

async function assertNameFree(nameKey: string, name: string, tx: Tx, exceptId?: number) {
  const other = await tx.category.findUnique({ where: { nameKey } });
  if (other && other.id !== exceptId) throw conflict(`"${name}" kategorisi zaten kayıtlı.`);
}

/** Aynı istekte iki kez yazılan türü yakalar ve arama anahtarlarını ekler */
function keyedTypes(types: CategoryInput['types']) {
  const seen = new Set<string>();
  return types.map((t) => {
    const nameKey = normalizeSearch(t.name);
    if (seen.has(nameKey)) throw badRequest(`"${t.name}" türü listede birden fazla kez yazılmış.`);
    seen.add(nameKey);
    return { ...t, nameKey };
  });
}

export async function createCategory(input: CategoryInput, user: ActingUser) {
  const nameKey = normalizeSearch(input.name);
  const types = keyedTypes(input.types).map(({ name, nameKey: key }) => ({ name, nameKey: key }));
  return prisma.$transaction(async (tx) => {
    await assertNameFree(nameKey, input.name, tx);
    const c = await tx.category.create({ data: { name: input.name, nameKey, types: { create: types } }, include: withTypes });
    await logActivity(user.id, 'CATEGORY_CREATE', `${c.name} kategorisi oluşturuldu.`, tx, {
      username: user.username,
      details: diff([
        ['Kategori Adı', null, c.name],
        ['Türler', null, typeNames(c.types)],
      ]),
    });
    return c;
  });
}

export async function updateCategory(id: number, input: CategoryInput, user: ActingUser) {
  const nameKey = normalizeSearch(input.name);
  const types = keyedTypes(input.types);
  return prisma.$transaction(async (tx) => {
    const before = await tx.category.findUnique({ where: { id }, include: withTypes });
    if (!before) throw notFound('Kategori bulunamadı.');
    await assertNameFree(nameKey, input.name, tx, id);
    const known = new Set(before.types.map((t) => t.id));
    if (types.some((t) => t.id && !known.has(t.id))) throw badRequest('Tür bu kategoriye ait değil. Lütfen sayfayı yenileyin.');

    const kept = new Set(types.map((t) => t.id));
    for (const t of before.types.filter((x) => !kept.has(x.id))) {
      const used = await tx.book.count({ where: { typeId: t.id } });
      if (used) throw conflict(`"${t.name}" türü ${used} kitapta kullanılıyor; silinemez. Önce bu kitapların türünü değiştirin.`);
      await tx.categoryType.delete({ where: { id: t.id } });
    }
    // Adlar birbiriyle yer değiştirebilsin diye önce geçici anahtar yazılır (benzersizlik kuralı ara adımda bozulmaz)
    const renamed = types.filter((t) => t.id && before.types.find((x) => x.id === t.id)!.name !== t.name);
    for (const t of renamed) await tx.categoryType.update({ where: { id: t.id }, data: { nameKey: `#${t.id}` } });
    for (const t of renamed) await tx.categoryType.update({ where: { id: t.id }, data: { name: t.name, nameKey: t.nameKey } });
    for (const t of types.filter((x) => !x.id)) await tx.categoryType.create({ data: { categoryId: id, name: t.name, nameKey: t.nameKey } });

    const after = await tx.category.update({ where: { id }, data: { name: input.name, nameKey }, include: withTypes });
    const details = diff([
      ['Kategori Adı', before.name, after.name],
      ['Türler', typeNames(before.types), typeNames(after.types)],
    ]);
    if (details.length) await logActivity(user.id, 'CATEGORY_UPDATE', `${after.name} kategorisi düzenlendi.`, tx, { username: user.username, details });
    return after;
  });
}

export async function deleteCategory(id: number, user: ActingUser) {
  return prisma.$transaction(async (tx) => {
    const c = await tx.category.findUnique({ where: { id }, include: withTypes });
    if (!c) throw notFound('Kategori bulunamadı.');
    const used = await tx.book.count({ where: { categoryId: id } });
    if (used) throw conflict(`"${c.name}" kategorisi ${used} kitapta kullanılıyor (Geri Dönüşüm Kutusu dahil); silinemez.`);
    await tx.category.delete({ where: { id } });
    await logActivity(user.id, 'CATEGORY_DELETE', `${c.name} kategorisi silindi.`, tx, {
      username: user.username,
      details: diff([
        ['Kategori Adı', c.name, null],
        ['Türler', typeNames(c.types), null],
      ]),
    });
    return { message: `${c.name} kategorisi silindi.` };
  });
}

/** Kitap kaydında seçilen kategori ve türü denetler: tür, seçilen kategoriye ait olmalıdır */
export async function assertCategoryPair(categoryId: number | null, typeId: number | null) {
  if (typeId && !categoryId) throw badRequest('Tür seçmek için önce kategori seçin.');
  if (!categoryId) return;
  const c = await prisma.category.findUnique({ where: { id: categoryId }, include: withTypes });
  if (!c) throw badRequest('Seçilen kategori bulunamadı. Lütfen sayfayı yenileyin.');
  if (typeId && !c.types.some((t) => t.id === typeId)) throw badRequest(`Seçilen tür "${c.name}" kategorisine ait değil.`);
}
