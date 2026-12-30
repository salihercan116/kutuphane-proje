import fs from 'fs';
import { prisma } from '../db';
import { AppError, badRequest, conflict } from '../utils/errors';
import { atTime, firstAutoAt, followingAutoAt } from '../utils/autoSchedule';
import { formatDate, formatDateTime, startOfDay } from '../utils/dates';
import { decryptSecret, encryptSecret } from '../utils/secret';
import { cleanAppPassword, findMailHost, isPersonalMicrosoft, knownMailHost, providerOf } from '../utils/mailServer';
import { checkLogin, MailError, sendMail } from '../utils/smtp';
import { trustSystemCertificates } from '../utils/systemCa';
import type { MailAutoInput, MailSendInput, MailSettingsInput } from '../validators/settings.validator';
import { diff, logActivity } from './activity.service';
import { createManualBackup, withTemporaryBackup } from './backup.service';
import { buildSchoolYearExcel, buildSchoolYearPdf } from './schoolyear.export';
import { reportFileStem } from './schoolyear.service';
import { markMailed, reportToMail } from './yearlyreport.service';
import { getSettings } from './settings.service';

/**
 * E-POSTAYA YEDEKLEME (yalnızca yönetici)
 * - Elle gönderimde yöneticinin kendi şifresi doğrulanır; sunucu ayarları gönderen adresten bulunur.
 * - Yedek önce bilgisayardaki yedek klasörüne de kaydedilir: e-posta gitmese bile yedek elde kalır.
 * - Otomatik gönderimde (her gün/haftada bir/ayda bir) şifre onayı istenmez, kayıtlı bilgiler kullanılır.
 *   Geçici yedek alınır; klasörde dosya birikmez. Bilgisayar kapalıyken kaçan gönderim açılışta yapılır.
 * - SMTP şifresi şifreli saklanır ve hiçbir yanıtta, işlem kaydında veya hata metninde yer almaz.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const FREQUENCY_LABEL: Record<number, string> = { 0: 'Kapalı', 1: 'Her gün', 7: 'Haftada bir', 30: 'Ayda bir' };

let sending = false;
/** Başarısız otomatik gönderim bu andan önce yeniden denenmez */
let retryAt = 0;
const RETRY_MS = Number(process.env.MAIL_RETRY_MS) || 10 * 60 * 1000;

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
  await prisma.mailSetting.update({ where: { id: 1 }, data: { ...input, passwordEnc, lastError: null, lastErrorAt: null } });
  const details = diff([
    ['E-Posta Sunucusu', `${before.host}:${before.port}`, `${input.host}:${input.port}`],
    ['Güvenlik', before.security, input.security],
    ['E-Posta Kullanıcı Adı', before.username, input.username],
    ['Gönderen Adresi', before.fromAddress, input.fromAddress],
    ['Hedef Adres', before.toAddress, input.toAddress],
    ['E-Posta Şifresi', '••••', password ? 'Değiştirildi' : '••••'],
  ]);
  if (details.length) await logActivity(userId, 'SETTINGS', 'E-posta yedekleme ayarları değiştirildi.', prisma, { details });
  return mailBackupStatus();
}

export async function updateMailAuto({ frequencyDays, autoTime }: MailAutoInput, userId: number) {
  const s = await getMailSettings();
  if (frequencyDays && !isConfigured({ ...s, hasPassword: decryptSecret(s.passwordEnc) !== null })) {
    throw badRequest('Önce "Yedek Al ve Gönder" ile bir kez yedek gönderin; otomatik yedek aynı bilgileri kullanır.');
  }
  const nextAutoAt = frequencyDays ? firstAutoAt(s.lastAutoSentAt, frequencyDays, autoTime, new Date()) : null;
  await prisma.mailSetting.update({ where: { id: 1 }, data: { frequencyDays, autoTime, nextAutoAt, autoError: null } });
  retryAt = 0;
  const label = (days: number, time: string) => (days ? `${FREQUENCY_LABEL[days]}, ${time}` : FREQUENCY_LABEL[0]);
  const details = diff([['Otomatik E-Posta Yedeği', label(s.frequencyDays, s.autoTime), label(frequencyDays, autoTime)]]);
  if (details.length) await logActivity(userId, 'SETTINGS', 'Otomatik e-posta yedeği değiştirildi.', prisma, { details });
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

/** Kayıtlı gönderici ve alıcıyla e-posta gönderir */
async function post(s: MailSettings, subject: string, lines: string[], attachment: { name: string; type: string; content: Buffer }) {
  const password = decryptSecret(s.passwordEnc);
  if (password === null) throw new MailError('Kayıtlı e-posta şifresi okunamadı, yeniden girilmesi gerekiyor.', true);
  trustSystemCertificates();
  await sendMail(
    { host: s.host, port: s.port, security: s.security === 'tls' ? 'tls' : 'starttls', username: s.username, password },
    { from: s.fromAddress, to: s.toAddress, subject, text: lines.join('\r\n'), attachment },
  );
}

async function deliver(s: MailSettings, backup: { name: string; file: string }, kind: 'Otomatik' | 'Manuel') {
  const now = formatDateTime(new Date());
  const [n, general] = await Promise.all([summary(), getSettings()]);
  await post(
    s,
    `[${kind} Yedek] Kütüphane Veritabanı - ${formatDate(new Date())}`,
    [
      `${general.schoolName || 'Okul'} – ${general.libraryName}`,
      '',
      `Yedek türü             : ${kind}`,
      `Yedekleme tarihi/saati : ${now}`,
      `Toplam kitap           : ${n.books}`,
      `Toplam üye (öğrenci)   : ${n.members}`,
      `Aktif ödünç            : ${n.activeLoans}`,
      `Yedek dosyası          : ${backup.name}`,
      '',
      'Yedek ektedir. Geri yüklemek için: Ayarlar > Yedeği Geri Yükle.',
      'Bu dosya öğrenci bilgileri içerir; yetkisiz kişilerle paylaşmayın.',
    ],
    { name: backup.name, type: 'application/zip', content: fs.readFileSync(backup.file) },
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
  // Otomatik gönderim 10 dakikada bir yeniden denenir: aynı hata aynı gün içinde işlem geçmişine bir kez yazılır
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
  if (changed) await updateMailSettings({ ...next, password }, userId);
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
      await deliver(s, backup, 'Manuel');
    } catch (e) {
      const message = messageOf(e);
      await recordFailure(userId, s, message);
      if (e instanceof MailError && e.passwordRejected) throw askPassword(502, message);
      throw new AppError(502, message);
    }
    await recordSuccess(userId, s, backup.name);
    // Bilgiler çalışıyor: önceki otomatik hata geçersiz, bekleyen otomatik yedek hemen denenebilir
    await prisma.mailSetting.update({ where: { id: 1 }, data: { autoError: null } });
    retryAt = 0;
    return { name: backup.name, to: s.toAddress };
  } catch (e) {
    throw e instanceof MailError ? new AppError(502, e.message) : e;
  } finally {
    sending = false;
  }
}

/** Zamanlayıcı çağırır; hata uygulamayı etkilemez, durum satırına yazılır ve bir süre sonra yeniden denenir */
export async function runMailBackupIfDue(now = new Date()) {
  if (sending) return;
  const s = await getMailSettings();
  if (!s.frequencyDays) return;
  let planned = s.nextAutoAt;
  // Zamanı hiç hesaplanmamış (önceki sürümden gelen ayar) veya bilgisayarın saati geri alınmış
  if (!planned || planned.getTime() - now.getTime() > (s.frequencyDays + 1) * DAY_MS) {
    planned = firstAutoAt(planned ? null : s.lastSentAt, s.frequencyDays, s.autoTime, now);
    await prisma.mailSetting.update({ where: { id: 1 }, data: { nextAutoAt: planned } });
  }
  if (planned > now || Date.now() < retryAt) return;
  sending = true;
  try {
    const name = await withTemporaryBackup(async (backup) => {
      await deliver(s, backup, 'Otomatik');
      return backup.name;
    });
    if (!name) return;
    const sentAt = new Date();
    await prisma.mailSetting.update({
      where: { id: 1 },
      data: { lastAutoSentAt: sentAt, nextAutoAt: followingAutoAt(planned, s.frequencyDays, s.autoTime, sentAt), autoError: null },
    });
    await recordSuccess(null, s, name);
  } catch (e) {
    // Reddedilen şifre sık denenirse sağlayıcı hesabı kilitleyebilir
    retryAt = Date.now() + RETRY_MS * (e instanceof MailError && e.passwordRejected ? 6 : 1);
    await prisma.mailSetting.update({ where: { id: 1 }, data: { autoError: e instanceof MailError ? e.reason : 'yedek gönderilemedi' } });
    await recordFailure(null, s, messageOf(e));
  } finally {
    sending = false;
  }
}

/** Yıllık rapor her yıl bu günden itibaren, ay bitene kadar ilk fırsatta bir kez gönderilir (15 Haziran) */
const REPORT_MONTH = 5;
const REPORT_DAY = 15;
let reportRetryAt = 0;
let lastReportError = '';

/** Otomatik e-posta yedeği açıksa haziranda o yılın raporunu arşive kaydedip gönderir */
export async function runYearReportMailIfDue(now = new Date()) {
  if (sending || now.getMonth() !== REPORT_MONTH || Date.now() < reportRetryAt) return;
  const s = await getMailSettings();
  if (!s.frequencyDays || now < atTime(new Date(now.getFullYear(), REPORT_MONTH, REPORT_DAY), 0, s.autoTime)) return;
  const due = await reportToMail();
  if (!due || sending) return;
  sending = true;
  const title = `${due.report.period.label} Eğitim-Öğretim Yılı Kütüphane Raporu`;
  const system = { username: 'Sistem' };
  try {
    const n = due.report.summary!;
    const stem = reportFileStem(due.report);
    // PDF yazı tipi bulunamayan bilgisayarda Excel gönderilir
    const attachment = await buildSchoolYearPdf(due.report).then(
      (content) => ({ name: `${stem}.pdf`, type: 'application/pdf', content }),
      async () => ({ name: `${stem}.xlsx`, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', content: await buildSchoolYearExcel(due.report) }),
    );
    await post(
      s,
      `[Yıllık Rapor] ${title}`,
      [
        `${due.report.schoolName || 'Okul'} – ${due.report.libraryName}`,
        '',
        title,
        `Rapor tarihi           : ${due.report.generatedAt}`,
        `Toplam kitap           : ${n.totalBooks}`,
        `Toplam üye (öğrenci)   : ${n.totalMembers}`,
        `Ödünç verilen kitap    : ${n.loans}`,
        `İade alınan kitap      : ${n.returns}`,
        '',
        'Rapor ektedir. Öğrenci adı ve okul numarası içerir; yetkisiz kişilerle paylaşmayın.',
      ],
      attachment,
    );
    await markMailed(due.startYear);
    lastReportError = '';
    await logActivity(null, 'MAIL_REPORT', `Yıllık rapor e-postayla gönderildi: ${due.report.period.title}`, prisma, {
      ...system,
      details: [{ field: 'Hedef Adres', before: '—', after: s.toAddress }],
    });
  } catch (e) {
    reportRetryAt = Date.now() + RETRY_MS * (e instanceof MailError && e.passwordRejected ? 6 : 1);
    // Aynı hata her denemede yeniden yazılmaz
    const message = messageOf(e);
    if (message !== lastReportError) await logActivity(null, 'MAIL_REPORT_FAILED', `Yıllık rapor e-postayla gönderilemedi: ${message}`, prisma, system);
    lastReportError = message;
  } finally {
    sending = false;
  }
}

/** Açılıştan kısa süre sonra ve ardından dakikada bir otomatik gönderim zamanını denetler */
export function startMailScheduler() {
  const ms = (value: string | undefined, fallback: number) => (Number(value) >= 100 ? Number(value) : fallback);
  const tick = () =>
    void runMailBackupIfDue()
      .catch(() => undefined)
      .then(() => runYearReportMailIfDue())
      .catch(() => undefined);
  setTimeout(tick, ms(process.env.AUTO_BACKUP_DELAY_MS, 20_000)).unref();
  setInterval(tick, ms(process.env.AUTO_BACKUP_INTERVAL_MS, 60_000)).unref();
}
