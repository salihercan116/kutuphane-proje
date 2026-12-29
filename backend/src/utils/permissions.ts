/**
 * İzin adları; Users tablosundaki sütun adlarıyla aynıdır. Hepsi varsayılan olarak kapalıdır.
 * Kitap silme bilerek listede yoktur: personele verilemez, yalnızca yönetici yapabilir (bkz. requireAdmin).
 */
export const PERMISSIONS = ['kitap_verme', 'kitap_alma', 'uye_yonetimi', 'kitap_ekleme', 'kitap_duzenleme'] as const;
export type Permission = (typeof PERMISSIONS)[number];
export type PermissionMap = Record<Permission, boolean>;

export const PERMISSION_LABELS: Record<Permission, string> = {
  kitap_verme: 'Kitap Ödünç Verme',
  kitap_alma: 'Kitap İade Alma',
  uye_yonetimi: 'Üye (Öğrenci) Bilgisi Düzenleme',
  kitap_ekleme: 'Kitap Ekleme',
  kitap_duzenleme: 'Kitap Düzenleme',
};

/** Oturumdaki kullanıcı: req.user ve arayüzdeki user nesnesi */
export interface SessionUser {
  id: number;
  username: string;
  role: string;
  permissions: PermissionMap;
}

/** Prisma select: kullanıcıyı yetkileriyle okur, şifre özetini okumaz */
export const SESSION_USER_SELECT = {
  id: true,
  username: true,
  role: true,
  kitap_verme: true,
  kitap_alma: true,
  uye_yonetimi: true,
  kitap_ekleme: true,
  kitap_duzenleme: true,
} as const;

type UserRow = { id: number; username: string; role: string } & PermissionMap;

/** Yönetici tüm izinlere sahiptir; diğer herkes yalnızca açıkça verilenlere */
export function toSessionUser(u: UserRow): SessionUser {
  const isAdmin = u.role === 'ADMIN';
  return {
    id: u.id,
    username: u.username,
    role: u.role,
    permissions: {
      kitap_verme: isAdmin || u.kitap_verme,
      kitap_alma: isAdmin || u.kitap_alma,
      uye_yonetimi: isAdmin || u.uye_yonetimi,
      kitap_ekleme: isAdmin || u.kitap_ekleme,
      kitap_duzenleme: isAdmin || u.kitap_duzenleme,
    },
  };
}

/** Kullanıcı verilen izinlerden EN AZ BİRİNE sahip mi? */
export function hasPermission(user: SessionUser | undefined, ...anyOf: Permission[]): boolean {
  return !!user && anyOf.some((p) => user.permissions[p] === true);
}
