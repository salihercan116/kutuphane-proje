import bcrypt from 'bcrypt';
import { prisma } from '../db';
import { conflict, notFound } from '../utils/errors';
import { PERMISSIONS, PERMISSION_LABELS, SESSION_USER_SELECT, toSessionUser } from '../utils/permissions';
import type { PermissionMap } from '../utils/permissions';
import { diff, logActivity } from './activity.service';
import type { StaffCreateInput, StaffUpdateInput } from '../validators/staff.validator';

const BCRYPT_ROUNDS = 12;
const STAFF_ROLE = 'STAFF';

/** Şifre özeti bilerek seçilmez; API yanıtına hiçbir zaman girmez */
const staffSelect = { ...SESSION_USER_SELECT, createdAt: true } as const;
type StaffRow = { id: number; username: string; role: string; createdAt: Date } & PermissionMap;

const view = (u: StaffRow) => ({ ...toSessionUser(u), createdAt: u.createdAt });
const yesNo = (v: boolean) => (v ? 'Var' : 'Yok');

/** Yalnızca personel hesabı döner: yönetici hesabı bu ekrandan değiştirilemez veya silinemez */
async function findStaff(id: number): Promise<StaffRow> {
  const user = await prisma.user.findFirst({ where: { id, role: STAFF_ROLE }, select: staffSelect });
  if (!user) throw notFound('Personel hesabı bulunamadı.');
  return user;
}

async function assertUsernameFree(username: string, exceptId?: number): Promise<void> {
  const other = await prisma.user.findUnique({ where: { username }, select: { id: true } });
  if (other && other.id !== exceptId) throw conflict('Bu kullanıcı adı kullanılmaktadır.');
}

export async function listStaff() {
  const rows = await prisma.user.findMany({ where: { role: STAFF_ROLE }, select: staffSelect, orderBy: { username: 'asc' } });
  return rows.map(view);
}

export async function createStaff(input: StaffCreateInput, adminId: number) {
  await assertUsernameFree(input.username);
  const passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);

  return prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        username: input.username,
        passwordHash,
        // ÖNEMLİ: sütunun varsayılanı ADMIN olduğu için rol her zaman açıkça yazılır
        role: STAFF_ROLE,
        ...input.permissions,
      },
      select: staffSelect,
    });
    await logActivity(adminId, 'STAFF_CREATE', `"${user.username}" personel hesabı oluşturuldu.`, tx, {
      details: PERMISSIONS.map((p) => ({ field: PERMISSION_LABELS[p], before: '—', after: yesNo(user[p]) })),
    });
    return view(user);
  });
}

export async function updateStaff(id: number, input: StaffUpdateInput, adminId: number) {
  const before = await findStaff(id);
  if (input.username) await assertUsernameFree(input.username, id);
  const passwordHash = input.password ? await bcrypt.hash(input.password, BCRYPT_ROUNDS) : undefined;

  return prisma.$transaction(async (tx) => {
    const after = await tx.user.update({
      where: { id },
      data: {
        ...(input.username ? { username: input.username } : {}),
        ...(passwordHash ? { passwordHash } : {}),
        ...input.permissions,
      },
      select: staffSelect,
    });
    // Şifre sıfırlanınca personelin açık oturumları kapanır.
    // Yetki değişikliğinde gerekmez: yetkiler her istekte veritabanından okunur.
    if (passwordHash) await tx.session.deleteMany({ where: { userId: id } });

    const details = [
      ...diff([['Kullanıcı Adı', before.username, after.username]]),
      ...diff(PERMISSIONS.map((p) => [PERMISSION_LABELS[p], yesNo(before[p]), yesNo(after[p])])),
      ...(passwordHash ? [{ field: 'Şifre', before: '(gizli)', after: '(değiştirildi)' }] : []),
    ];
    if (details.length) {
      await logActivity(adminId, 'STAFF_UPDATE', `"${after.username}" personel hesabı güncellendi.`, tx, { details });
    }
    return view(after);
  });
}

/** Oturumları da silinir (Sessions: onDelete Cascade). İşlem geçmişindeki kullanıcı adı korunur. */
export async function deleteStaff(id: number, adminId: number): Promise<void> {
  const user = await findStaff(id);
  await prisma.$transaction(async (tx) => {
    await tx.user.delete({ where: { id } });
    await logActivity(adminId, 'STAFF_DELETE', `"${user.username}" personel hesabı silindi.`, tx);
  });
}
