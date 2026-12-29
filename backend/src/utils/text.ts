/**
 * Türkçe duyarlı arama anahtarı üretir:
 * küçük harfe çevirir (tr-TR), ı→i yapar, aksanları kaldırır, boşlukları sadeleştirir.
 * Böylece "ÖĞRENCİ", "öğrenci" ve "ogrenci" aynı sonucu verir.
 */
export function normalizeSearch(value: string): string {
  return value
    .toLocaleLowerCase('tr-TR')
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function cleanText(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
}

export const bookSearchKey = (b: { name: string; author: string; barcode: string; shelfNumber?: string | null }) =>
  normalizeSearch(`${b.name} | ${b.author} | ${b.barcode}${b.shelfNumber ? ` | ${b.shelfNumber}` : ''}`);

/** Yazar filtresi için yalnızca yazar adının arama anahtarı */
export const authorSearchKey = (author: string) => normalizeSearch(author);

/**
 * Arama metnini kelimelere ayırır (Türkçe duyarsız). Her kelime ayrı ayrı aranır;
 * "küçük prens" → ["kucuk", "prens"]. LIKE joker karakterleri (% _) aramadan çıkarılır.
 */
export function searchTokens(q: string | null | undefined, max = 8): string[] {
  if (!q) return [];
  return [...new Set(normalizeSearch(q).replace(/[%_]/g, ' ').split(' ').filter(Boolean))].slice(0, max);
}

/** Raf numarasını standart biçime getirir: boşluklar sadeleşir, büyük harfe çevrilir. Boşsa null. */
export function normalizeShelf(value: string | null | undefined): string | null {
  if (value == null) return null;
  const v = cleanText(String(value)).replace(/\s*-\s*/g, '-').toLocaleUpperCase('tr-TR');
  return v === '' ? null : v;
}

export const SHELF_NONE_LABEL = 'Raf Belirtilmemiş';

export const studentSearchKey = (l: { studentFirstName: string; studentLastName: string; studentSchoolNumber: string }) =>
  normalizeSearch(`${l.studentFirstName} ${l.studentLastName} | ${l.studentSchoolNumber}`);

export const trCollator = new Intl.Collator('tr-TR', { sensitivity: 'base', numeric: true });
