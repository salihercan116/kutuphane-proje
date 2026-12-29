// Arayüzdeki gizleme yalnızca kolaylık içindir; asıl denetim sunucudadır.
export type Permission = 'kitap_verme' | 'kitap_alma' | 'uye_yonetimi' | 'kitap_ekleme' | 'kitap_duzenleme';
export type PermissionMap = Record<Permission, boolean>;

/** Oturumdaki kullanıcı: girişte sunucudan yetkileriyle birlikte gelir */
export interface SessionUser {
  id: number;
  username: string;
  role: string;
  permissions: PermissionMap;
}

/** extra: hesap penceresinde ayrı başlık altında gösterilen ekstra yetkiler. Kitap silme yetki değildir; yalnızca yönetici yapar. */
export const PERMISSION_OPTIONS: { key: Permission; label: string; hint: string; extra?: boolean }[] = [
  { key: 'kitap_verme', label: 'Kitap Ödünç Verme', hint: 'Kitap verir, iade süresini uzatır.' },
  { key: 'kitap_alma', label: 'Kitap İade Alma', hint: 'Öğrenciden kitap iade alır.' },
  { key: 'uye_yonetimi', label: 'Üye (Öğrenci) Bilgisi Düzenleme', hint: 'Ödünç kaydındaki öğrenci bilgilerini ve iade tarihini düzeltir.' },
  { key: 'kitap_ekleme', label: 'Kitap Ekleme', hint: 'Kitap Gir ekranını ve Excel ile toplu kitap eklemeyi kullanır.', extra: true },
  { key: 'kitap_duzenleme', label: 'Kitap Düzenleme', hint: 'Kitap bilgisi, durum, raf, kategori ve kitap sayımı işlemlerini yapar. Kitap silemez.', extra: true },
];

export const isAdmin = (user: SessionUser | null | undefined): boolean => user?.role === 'ADMIN';

/** Verilen izinlerden en az biri varsa true */
export const can = (user: SessionUser | null | undefined, ...anyOf: Permission[]): boolean =>
  !!user && anyOf.some((p) => user.permissions[p]);

/** Ödünç kayıtları listesi (Kitapları Görüntüle > Ödünç Verilen Kitaplar) öğrenci bilgisi içerir */
export const canSeeLoans = (user: SessionUser | null | undefined): boolean => can(user, 'kitap_verme', 'kitap_alma', 'uye_yonetimi');

/** Sayfa adresi → kimler görebilir. Listede olmayan sayfa oturum açan herkese açıktır. */
const PAGE_RULES: Record<string, (u: SessionUser) => boolean> = {
  '/kitap-gir': (u) => can(u, 'kitap_ekleme'),
  '/odunc-islemleri': (u) => can(u, 'kitap_verme', 'kitap_alma'),
  '/kategoriler': (u) => can(u, 'kitap_duzenleme'),
  '/kitap-sayimi': (u) => can(u, 'kitap_duzenleme'),
  '/geri-donusum-kutusu': isAdmin,
  '/raporlar': isAdmin,
  '/yazdir-faaliyet': isAdmin,
  '/islem-gecmisi': isAdmin,
  '/personel': isAdmin,
};

/** Menü, bağlantılar ve sayfa denetimi aynı kuralı kullanır; /kitap-sayimi/5 gibi alt sayfalar da kapsanır */
export function canOpen(user: SessionUser | null | undefined, path: string): boolean {
  if (!user) return false;
  const base = '/' + (path.split(/[/?#]/)[1] ?? '');
  const rule = PAGE_RULES[base];
  return rule ? rule(user) : true;
}
