import { hasPermission } from './permissions';
import type { SessionUser } from './permissions';

/** Yanıtta gizlenecek öğrenci alanları ve yerine yazılacak değerler */
const HIDDEN = new Map<string, string | null>([
  ['studentFirstName', '(gizli)'],
  ['studentLastName', ''],
  ['studentSchoolNumber', '—'],
  ['studentSearchKey', ''], // Arama anahtarı da ad, soyad ve okul numarasını içerir
  ['student', null], // Ana sayfadaki "Son İşlemler"
  ['schoolNumber', null],
]);

function mask(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(mask);
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, HIDDEN.has(k) ? HIDDEN.get(k) : mask(v)]));
  }
  return value;
}

/** Ödünç, iade veya üye yetkisi olmayan personele giden yanıttan öğrenci bilgilerini çıkarır */
export function hideStudents<T>(user: SessionUser | undefined, data: T): T {
  return hasPermission(user, 'kitap_verme', 'kitap_alma', 'uye_yonetimi') ? data : (mask(data) as T);
}
