import crypto from 'crypto';
import bcrypt from 'bcrypt';
import { prisma } from '../db';
import { config } from '../config';
import { AppError } from '../utils/errors';
import { SESSION_USER_SELECT, toSessionUser } from '../utils/permissions';
import { logActivity } from './activity.service';
import { getSettings } from './settings.service';

const BCRYPT_ROUNDS = 12;

// ---- Hatalı giriş denemesi sınırlandırma (bellek içi) ----
const MAX_ATTEMPTS = 5;
const WINDOW_MS = 15 * 60 * 1000;
const LOCK_MS = 15 * 60 * 1000;
type AttemptInfo = { count: number; first: number; lockedUntil: number };
const attempts = new Map<string, AttemptInfo>();

function attemptKeys(ip: string, username: string) {
  return [`ip:${ip}`, `u:${username.toLowerCase()}`];
}

function checkLocked(ip: string, username: string) {
  const now = Date.now();
  for (const key of attemptKeys(ip, username)) {
    const info = attempts.get(key);
    if (info && info.lockedUntil > now) {
      const minutes = Math.ceil((info.lockedUntil - now) / 60000);
      throw new AppError(429, `Çok fazla hatalı giriş denemesi yapıldı. Lütfen ${minutes} dakika sonra tekrar deneyin.`);
    }
  }
}

function registerFailure(ip: string, username: string) {
  const now = Date.now();
  for (const key of attemptKeys(ip, username)) {
    let info = attempts.get(key);
    if (!info || now - info.first > WINDOW_MS) info = { count: 0, first: now, lockedUntil: 0 };
    info.count += 1;
    // IP bazlı sınır biraz daha esnek tutulur
    const limit = key.startsWith('ip:') ? MAX_ATTEMPTS * 2 : MAX_ATTEMPTS;
    if (info.count >= limit) info.lockedUntil = now + LOCK_MS;
    attempts.set(key, info);
  }
}

function clearFailures(ip: string, username: string) {
  for (const key of attemptKeys(ip, username)) attempts.delete(key);
}

// ---- Oturum ----
const hashToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

export async function createSession(userId: number) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + config.sessionHours * 3600 * 1000);
  await prisma.session.create({ data: { id: hashToken(token), userId, expiresAt } });
  // Süresi geçmiş oturumları temizle
  await prisma.session.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  return { token, expiresAt };
}

export async function getSessionUser(token: string | undefined) {
  if (!token || token.length > 200) return null;
  const session = await prisma.session.findUnique({
    where: { id: hashToken(token) },
    include: { user: { select: SESSION_USER_SELECT } },
  });
  if (!session) return null;
  if (session.expiresAt.getTime() < Date.now()) {
    await prisma.session.delete({ where: { id: session.id } }).catch(() => undefined);
    return null;
  }
  return toSessionUser(session.user);
}

export async function destroySession(token: string | undefined) {
  if (!token) return;
  await prisma.session.deleteMany({ where: { id: hashToken(token) } });
}

// ---- İşlemler ----
export async function needsSetup() {
  return (await prisma.user.count()) === 0;
}

export async function setupAdmin(input: { schoolName: string; username: string; password: string }) {
  if (!(await needsSetup())) throw new AppError(403, 'İlk kurulum daha önce tamamlanmış.');
  const passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);
  const user = await prisma.$transaction(async (tx) => {
    if ((await tx.user.count()) > 0) throw new AppError(403, 'İlk kurulum daha önce tamamlanmış.');
    const u = await tx.user.create({ data: { username: input.username, passwordHash, role: 'ADMIN' } });
    await tx.setting.upsert({
      where: { id: 1 },
      create: { id: 1, schoolName: input.schoolName },
      update: { schoolName: input.schoolName },
    });
    await logActivity(u.id, 'SETUP', 'İlk kurulum tamamlandı, yönetici hesabı oluşturuldu.', tx);
    return u;
  });
  return toSessionUser(user);
}

// Zamanlama saldırılarına karşı: kullanıcı yoksa da bcrypt karşılaştırması yapılır
const DUMMY_HASH = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 10);

export async function login(ip: string, username: string, password: string) {
  checkLocked(ip, username);
  const user = await prisma.user.findUnique({ where: { username } });
  const ok = await bcrypt.compare(password, user ? user.passwordHash : DUMMY_HASH);
  if (!user || !ok) {
    registerFailure(ip, username);
    throw new AppError(401, 'Kullanıcı adı veya şifre hatalı.');
  }
  clearFailures(ip, username);
  const session = await createSession(user.id);
  await logActivity(user.id, 'LOGIN', 'Sisteme giriş yapıldı.');
  return { user: toSessionUser(user), ...session };
}

/** Önemli işlemlerde güvenlik onayı: oturumdaki yöneticinin kendi şifresi. Deneme sınırı girişle ortaktır. */
export async function confirmAdminPassword(ip: string, userId: number, password: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new AppError(401, 'Oturum geçersiz.');
  checkLocked(ip, user.username);
  if (!(await bcrypt.compare(password, user.passwordHash))) {
    registerFailure(ip, user.username);
    throw new AppError(400, 'Yönetici şifresi hatalı.');
  }
  clearFailures(ip, user.username);
}

export async function updateAccount(
  userId: number,
  input: { currentPassword: string; newUsername?: string; newPassword?: string },
  currentToken?: string,
) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new AppError(401, 'Oturum geçersiz.');
  const ok = await bcrypt.compare(input.currentPassword, user.passwordHash);
  if (!ok) throw new AppError(400, 'Mevcut şifre hatalı.');
  if (input.newUsername && input.newUsername !== user.username) {
    const exists = await prisma.user.findUnique({ where: { username: input.newUsername } });
    if (exists) throw new AppError(409, 'Bu kullanıcı adı kullanılmaktadır.');
  }
  const data: { username?: string; passwordHash?: string } = {};
  if (input.newUsername) data.username = input.newUsername;
  if (input.newPassword) data.passwordHash = await bcrypt.hash(input.newPassword, BCRYPT_ROUNDS);
  const updated = await prisma.user.update({ where: { id: userId }, data });
  // Şifre değişince bu hesabın diğer açık oturumları kapanır; işlemi yapan oturum açık kalır
  if (input.newPassword) {
    await prisma.session.deleteMany({ where: { userId, ...(currentToken ? { id: { not: hashToken(currentToken) } } : {}) } });
  }
  // Şifre değeri asla kayda yazılmaz; yalnızca değiştiği belirtilir
  const usernameChanged = !!input.newUsername && input.newUsername !== user.username;
  await logActivity(
    userId,
    'ACCOUNT_UPDATE',
    input.newPassword && usernameChanged
      ? 'Hesabın kullanıcı adı ve şifresi değiştirildi.'
      : input.newPassword
        ? 'Hesap şifresi değiştirildi.'
        : 'Hesabın kullanıcı adı değiştirildi.',
    prisma,
    {
      username: updated.username,
      details: [
        ...(usernameChanged ? [{ field: 'Kullanıcı Adı', before: user.username, after: updated.username }] : []),
        ...(input.newPassword ? [{ field: 'Şifre', before: '(gizli)', after: '(değiştirildi)' }] : []),
      ],
    },
  );
  return toSessionUser(updated);
}

export async function publicInfo() {
  const s = await getSettings();
  return {
    needsSetup: await needsSetup(),
    schoolName: s.schoolName,
    libraryName: s.libraryName,
    schoolLogo: s.schoolLogo,
  };
}
