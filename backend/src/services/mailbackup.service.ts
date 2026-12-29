import fs from 'fs';
import { prisma } from '../db';
import { AppError, badRequest, conflict } from '../utils/errors';
import { formatDateTime, startOfDay } from '../utils/dates';
import { decryptSecret, encryptSecret } from '../utils/secret';
import { cleanAppPassword, findMailHost, isPersonalMicrosoft, knownMailHost, providerOf } from '../utils/mailServer';
import { checkLogin, MailError, sendMail } from '../utils/smtp';
import { trustSystemCertificates } from '../utils/systemCa';
import type { MailSendInput, MailSettingsInput } from '../validators/settings.validator';
import { diff, logActivity } from './activity.service';
import { createManualBackup, withTemporaryBackup } from './backup.service';
import { getSettings } from './settings.service';

/**
 * E-POSTAYA YEDEKLEME (yalnızca yönetici)
 * - Elle gönderimde yöneticinin kendi şifresi doğrulanır; sunucu ayarları gönderen adresten bulunur.
 * - Yedek önce bilgisayardaki yedek klasörüne de kaydedilir: e-posta gitmese bile yedek elde kalır.
 * - Otomatik gönderimde (günlük/haftalık) geçici yedek kullanılır; klasörde dosya birikmez.
 * - SMTP şifresi şifreli saklanır ve hiçbir yanıtta, işlem kaydında veya hata metninde yer almaz.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const FREQUENCY_LABEL: Record<number, string> = { 0: 'Kapalı', 1: 'Günlük', 7: 'Haftalık' };

let sending = false;

async function getMailSettings() {
  return (await prisma.mailSetting.findUnique({ where: { id: 1 } })) ?? prisma.mailSetting.create({ data: { id: 1 } });
}
type MailSettings = Awaited<ReturnType<typeof getMailSettings>>;

/** Ekrana gönderilen ayarlar: şifrenin kendisi yerine yalnızca kayıtlı ve okunabilir olup olmadığı */
export async function mailBackupStatus() {
  const { id: _id, passwordEnc, updatedAt: _updatedAt, ...s } = await getMailSettings();
  const hasPassword = decryptSecret(passwordEnc) !== null;
  return { ...s, hasPassword, passwordLost: !!passwordEnc && !hasPassword, configured: isConfigured({ ...s, hasPassword }), sending };
}

const isConfigured = (s: { host: string; username: string; fromAddress: string; toAddress: string; hasPassword: boolean }) =>
  !!(s.host && s.username && s.fromAddress && s.toAddress && s.hasPassword);

export async function updateMailSettings({ password, ...input }: MailSettingsInput, userId: number) {
  const before = await getMailSettings();
  // Kayıtlı şifre yalnızca girildiği sunucuya gönderilir
  const serverChanged = !!before.passwordEnc && (before.host !== input.host || before.username !== input.username);
  if (serverChanged && !password) throw badRequest('Sağlayıcı veya gönderen adresi değişti. Uygulama şifresini yeniden girin.');
  const passwordEnc = password ? encryptSecret(password) : before.passwordEnc;
  if (input.frequencyDays && !isConfigured({ ...input, hasPassword: decryptSecret(passwordEnc) !== null })) {
    throw badRequest('Otomatik yedeği açmak için uygulama şifresi dahil bütün alanları doldurun.');
  }
  await prisma.mailSetting.update({ where: { id: 1 }, data: { ...input, passwordEnc, lastError: null, lastErrorAt: null } });
  const details = diff([
    ['E-Posta Sunucusu', `${before.host}:${before.port}`, `${input.host}:${input.port}`],
    ['Güvenlik', before.security, input.security],
    ['E-Posta Kullanıcı Adı', before.username, input.username],
    ['Gönderen Adresi', before.fromAddress, input.fromAddress],
    ['Hedef Adres', before.toAddress, input.toAddress],
    ['Otomatik E-Posta Yedeği', FREQUENCY_LABEL[before.frequencyDays], FREQUENCY_LABEL[input.frequencyDays]],
    ['E-Posta Şifresi', '••••', password ? 'Değiştirildi' : '••••'],
  ]);
  if (details.length) await logActivity(userId, 'SETTINGS', 'E-posta yedekleme ayarları değiştirildi.', prisma, { details });
  return mailBackupStatus();
}

/** Yedek özeti. Üye tablosu olmadığından üye sayısı, ödünç kaydı bulunan farklı okul numaralarının sayısıdır. */
async function summary() {
  const [books, students, activeLoans] = await Promise.all([
    prisma.book.count({ where: { isArchived: false } }),
    prisma.loan.groupBy({ by: ['studentSchoolNumber'] }),
    prisma.loan.count({ where: { status: 'ACTIVE' } }),
  ]);
  return { books, members: students.length, activeLoans };
}

async function deliver(s: MailSettings, backup: { name: string; file: string }) {
  const password = decryptSecret(s.passwordEnc);
  if (password === null) throw new MailError('Kayıtlı e-posta şifresi okunamadı, yeniden girilmesi gerekiyor.', true);
  trustSystemCertificates();
  const now = formatDateTime(new Date());
  const [n, general] = await Promise.all([summary(), getSettings()]);
  await sendMail(
    { host: s.host, port: s.port, security: s.security === 'tls' ? 'tls' : 'starttls', username: s.username, password },
    {
      from: s.fromAddress,
      to: s.toAddress,
      subject: `Kütüphane Yedeği – ${now} – ${n.books} kitap, ${n.members} üye, ${n.activeLoans} aktif ödünç`,
      text: [
        `${general.schoolName || 'Okul'} – ${general.libraryName}`,
        '',
        `Yedekleme tarihi/saati : ${now}`,
        `Toplam kitap           : ${n.books}`,
        `Toplam üye (öğrenci)   : ${n.members}`,
        `Aktif ödünç            : ${n.activeLoans}`,
        `Yedek dosyası          : ${backup.name}`,
        '',
        'Yedek ektedir. Geri yüklemek için: Ayarlar > Yedeği Geri Yükle.',
        'Bu dosya öğrenci bilgileri içerir; yetkisiz kişilerle paylaşmayın.',
      ].join('\r\n'),
      attachment: { name: backup.name, type: 'application/zip', content: fs.readFileSync(backup.file) },
    },
  );
}

const messageOf = (e: unknown) => (e instanceof MailError || e instanceof AppError ? e.message : 'E-posta gönderilirken beklenmeyen bir hata oluştu.');

async function recordSuccess(userId: number | null, s: MailSettings, name: string) {
  await prisma.mailSetting.update({ where: { id: 1 }, data: { lastSentAt: new Date(), lastError: null, lastErrorAt: null } });
  await logActivity(userId, 'MAIL_BACKUP', userId ? 'Veritabanı yedeği e-postayla gönderildi.' : 'Otomatik yedek e-postayla gönderildi.', prisma, {
    ...(userId ? {} : { username: 'Sistem' }),
    details: [
      { field: 'Yedek Dosyası', before: '—', after: name },
      { field: 'Hedef Adres', before: '—', after: s.toAddress },
    ],
  });
}

async function recordFailure(userId: number | null, s: MailSettings, message: string) {
  // Otomatik gönderim saat başı yeniden denenir: aynı hata aynı gün içinde işlem geçmişine bir kez yazılır
  const repeated = !userId && s.lastError === message && !!s.lastErrorAt && s.lastErrorAt >= startOfDay(new Date());
  if (repeated) return;
  await prisma.mailSetting.update({ where: { id: 1 }, data: { lastError: message, lastErrorAt: new Date() } });
  await logActivity(userId, 'MAIL_BACKUP_FAILED', `Yedek e-postayla gönderilemedi: ${message}`, prisma, userId ? {} : { username: 'Sistem' });
}

/** Ekran bu yanıtı görünce iletiyi Uygulama Şifresi kutusunda gösterir */
const askPassword = (status: number, message: string) => new AppError(status, message, { code: 'MAIL_PASSWORD' });

/**
 * Gönderen ve alıcıya göre ayarları hazırlar. Sunucu, adresin uzantısından bulunur. E-posta hesabının şifresi
 * yalnızca adres ilk kez kullanılırken istenir ve ancak sunucu kabul ederse kaydedilir.
 */
async function prepareSettings(input: MailSendInput, userId: number): Promise<MailSettings> {
  const { fromAddress, toAddress } = input;
  if (isPersonalMicrosoft(fromAddress)) {
    throw badRequest('Microsoft, Outlook ve Hotmail adreslerinden göndermeye izin vermiyor; gönderen olarak Gmail veya Yandex adresi yazın.');
  }
  const s = await getMailSettings();
  const sameSender = !!s.host && s.fromAddress.toLowerCase() === fromAddress.toLowerCase();
  const saved = { host: s.host, port: s.port, security: s.security === 'tls' ? ('tls' as const) : ('starttls' as const) };
  trustSystemCertificates();
  const server = knownMailHost(fromAddress) ?? (sameSender ? saved : await findMailHost(fromAddress));
  // Kayıtlı şifre yalnızca girildiği hesap ve sunucuda kullanılır
  const sameAccount = sameSender && s.host === server.host;
  const username = sameAccount && s.username ? s.username : fromAddress;

  let password: string | undefined;
  if (input.mailPassword) {
    password = cleanAppPassword(server.host, input.mailPassword);
    if (providerOf(server.host) === 'google' && password.length !== 16) {
      throw askPassword(400, 'Google uygulama şifresi 16 hanelidir; normal e-posta şifresi kabul edilmez.');
    }
    try {
      await checkLogin({ ...server, username, password });
    } catch (e) {
      throw askPassword(502, messageOf(e));
    }
  } else if (!sameAccount || decryptSecret(s.passwordEnc) === null) {
    throw askPassword(400, 'Bu adresten ilk kez gönderiliyor, uygulama şifresini bir kez girin.');
  }
  const next = { ...server, username, fromAddress, toAddress };
  const changed = password || Object.entries(next).some(([k, v]) => s[k as keyof typeof next] !== v);
  if (changed) await updateMailSettings({ ...next, password, frequencyDays: s.frequencyDays as MailSettingsInput['frequencyDays'] }, userId);
  return getMailSettings();
}

/** Yedek Al ve Gönder */
export async function sendBackupNow(userId: number, input: MailSendInput) {
  if (sending) throw conflict('Şu anda başka bir gönderim sürüyor, lütfen bekleyin.');
  sending = true;
  try {
    const s = await prepareSettings(input, userId);
    const backup = await createManualBackup(userId);
    try {
      await deliver(s, backup);
    } catch (e) {
      const message = messageOf(e);
      await recordFailure(userId, s, message);
      if (e instanceof MailError && e.passwordRejected) throw askPassword(502, message);
      throw new AppError(502, message);
    }
    await recordSuccess(userId, s, backup.name);
    return { name: backup.name, to: s.toAddress };
  } catch (e) {
    throw e instanceof MailError ? new AppError(502, e.message) : e;
  } finally {
    sending = false;
  }
}

/** Takvim gününe göre: dün 15.00'te gönderildiyse bugün sabah da zamanı gelmiştir */
export function isMailDue(s: { frequencyDays: number; lastSentAt: Date | null }, now = new Date()) {
  if (!s.frequencyDays) return false;
  if (!s.lastSentAt) return true;
  const days = Math.round((startOfDay(now).getTime() - startOfDay(s.lastSentAt).getTime()) / DAY_MS);
  // Bilgisayarın saati geri alınmışsa gönderim süresiz durmasın
  return days >= s.frequencyDays || days < -1;
}

/** Zamanlayıcı çağırır; hata uygulamayı etkilemez, bir sonraki denetimde yeniden denenir */
export async function runMailBackupIfDue() {
  if (sending) return;
  const s = await getMailSettings();
  if (!isMailDue(s)) return;
  sending = true;
  try {
    const name = await withTemporaryBackup(async (backup) => {
      await deliver(s, backup);
      return backup.name;
    });
    if (name) await recordSuccess(null, s, name);
  } catch (e) {
    await recordFailure(null, s, messageOf(e));
  } finally {
    sending = false;
  }
}
