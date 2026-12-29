import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { spawnSync } from 'child_process';
import JSZip from 'jszip';
import { PrismaClient } from '@prisma/client';
import { prisma } from '../db';
import { ROOT_DIR, config } from '../config';
import { AppError, badRequest, conflict, notFound } from '../utils/errors';
import { fileStamp, formatDateTime } from '../utils/dates';
import { logActivity } from './activity.service';
import { getSettings } from './settings.service';
import { appliedMigrationList, applyPendingMigrations, migrationNames } from '../migrate';
import { syncAll } from './sync.service';

/**
 * YEDEKLEME
 * - Yedekler tutarlı SQLite anlık görüntüsüyle (VACUUM INTO) alınır; çalışan veritabanı dosyası doğrudan kopyalanmaz.
 * - Yedek dosyası: kutuphane.db + manifest.json içeren ZIP (Kutuphane-Yedek-YYYY-AA-GG-SSDD.zip).
 *   Veritabanı tüm verileri içerir: kitaplar, ödünç kayıtları, öğrenci bilgileri, sayımlar, geri dönüşüm kutusu,
 *   işlem geçmişi, yönetici hesapları, ayarlar ve logo.
 * - Her yedek yazıldıktan sonra yeniden okunup doğrulanır (SHA-256 + SQLite bütünlük kontrolü).
 * - Otomatik yedekler için saklama sınırı yalnızca otomatik yedek dosyalarına uygulanır ve yeni yedek doğrulandıktan sonra yapılır.
 *   Manuel, güncelleme öncesi ve geri yükleme öncesi yedekler otomatik olarak SİLİNMEZ.
 * - Aynı anda yalnızca bir yedekleme veya geri yükleme işlemi çalışır.
 */

const APP_ID = 'KutuphaneUygulamasi';
const FORMAT = 1;
const DB_ENTRY = 'kutuphane.db';
const MANIFEST_ENTRY = 'manifest.json';
const REQUIRED_TABLES = ['Books', 'Loans', 'Users', 'Settings', 'ActivityLogs'];

export const AUTO_RE = /^Kutuphane-Yedek-\d{4}-\d{2}-\d{2}-\d{4}(?:-\d+)?\.zip$/;
const MANUAL_RE = /^Kutuphane-Yedek-\d{4}-\d{2}-\d{2}-\d{4}(?:-\d+)?-Manuel\.zip$/;
const NAME_RE = /^[A-Za-z0-9_.\-]{1,120}\.(zip|db)$/;

const DAY_MS = 24 * 60 * 60 * 1000;

let restoring = false;
let backupRunning = false;
export const isRestoring = () => restoring;
export const isBackupRunning = () => backupRunning;

export type BackupKind = 'auto' | 'manual' | 'safety' | 'migration' | 'legacy' | 'other';
export type BackupLoc = 'default' | 'custom';

export const KIND_LABEL: Record<BackupKind, string> = {
  auto: 'Otomatik',
  manual: 'Manuel',
  safety: 'Geri Yükleme Öncesi',
  migration: 'Güncelleme Öncesi',
  legacy: 'Manuel (eski biçim)',
  other: 'Diğer',
};

function appVersion(): string {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'backend', 'package.json'), 'utf8')).version || '';
  } catch {
    return '';
  }
}

const sha256 = (buf: Buffer) => crypto.createHash('sha256').update(buf).digest('hex');

/** Dosya adı için tarih damgası: 2026-12-04-1500 */
function nameStamp(d: Date) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

function uniqueName(dir: string, base: string, suffix: string) {
  let name = `${base}${suffix}.zip`;
  for (let i = 2; fs.existsSync(path.join(dir, name)) || fs.existsSync(path.join(dir, name + '.tmp')); i++) {
    name = `${base}-${i}${suffix}.zip`;
  }
  return name;
}

export function kindOf(name: string): BackupKind {
  if (AUTO_RE.test(name)) return 'auto';
  if (MANUAL_RE.test(name)) return 'manual';
  if (name.startsWith('geri_yukleme_oncesi')) return 'safety';
  if (name.startsWith('migration_oncesi')) return 'migration';
  if (name.startsWith('kutuphane_yedek')) return 'legacy';
  return 'other';
}

/** Klasörün var olduğunu ve yazılabildiğini denetler; sorun varsa açıklama döner */
export function checkWritableDir(dir: string): string | null {
  try {
    if (!path.isAbsolute(dir)) return 'Konum tam bir klasör yolu değil.';
    const root = path.parse(dir).root;
    if (!fs.existsSync(root)) return `"${root}" sürücüsü bulunamadı (harici disk veya USB bellek takılı olmayabilir).`;
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, `.kys_yazma_denemesi_${process.pid}_${Date.now()}`);
    fs.writeFileSync(probe, 'ok');
    fs.rmSync(probe, { force: true });
    return null;
  } catch (e) {
    return `Klasöre yazılamıyor (${e instanceof Error ? (e as NodeJS.ErrnoException).code || e.message : 'bilinmeyen hata'}).`;
  }
}

/**
 * Yedek dosyasına erişimi kısıtlar: yalnızca SYSTEM, Yöneticiler ve uygulamayı çalıştıran kullanıcı.
 * (Varsayılan konumun izinleri kurulumda ayarlanır; harici konumdaki dosyalar için ayrıca uygulanır.)
 * Başarısız olursa yedekleme yine tamamlanır.
 */
function restrictAccess(file: string) {
  if (process.platform !== 'win32') return;
  try {
    const user = process.env.USERDOMAIN && process.env.USERNAME ? `${process.env.USERDOMAIN}\\${process.env.USERNAME}` : process.env.USERNAME;
    const grants = ['*S-1-5-18:(F)', '*S-1-5-32-544:(F)'];
    if (user) grants.push(`${user}:(F)`);
    spawnSync('icacls', [file, '/inheritance:r', '/grant:r', ...grants], { windowsHide: true, timeout: 15000, stdio: 'ignore' });
  } catch {
    /* izin ayarlanamazsa yedek yine kullanılabilir */
  }
}

/** Çalışan veritabanının tutarlı anlık görüntüsü (VACUUM INTO). Ham dosya kopyalanmaz. */
async function snapshotDb(target: string) {
  if (fs.existsSync(target)) fs.rmSync(target, { force: true });
  const escaped = target.replace(/\\/g, '/').replace(/'/g, "''");
  await prisma.$executeRawUnsafe(`VACUUM INTO '${escaped}'`);
  if (!fs.existsSync(target) || fs.statSync(target).size === 0) throw new Error('Veritabanı anlık görüntüsü oluşturulamadı.');
}

/** Eski biçim (.db) güvenlik yedeği: geri yükleme öncesi ve uyumluluk için */
export async function createBackup(prefix = 'kutuphane_yedek'): Promise<string> {
  const file = path.join(config.backupDir, `${prefix}_${fileStamp()}.db`);
  await snapshotDb(file);
  return file;
}

/**
 * SQLite dosyasını doğrular: biçim, bütünlük, gerekli tablolar, yönetici hesabı ve sürüm uyumluluğu.
 * Yedek bu sürümün bilmediği bir veritabanı güncellemesi içeriyorsa (daha yeni sürüme aitse) reddedilir.
 */
export async function validateDbFile(file: string) {
  const fd = fs.openSync(file, 'r');
  const header = Buffer.alloc(16);
  fs.readSync(fd, header, 0, 16, 0);
  fs.closeSync(fd);
  if (header.toString('latin1') !== 'SQLite format 3\u0000') {
    throw badRequest('Yüklenen dosya geçerli bir veritabanı yedeği değil.');
  }
  const check = new PrismaClient({ datasources: { db: { url: 'file:' + file.replace(/\\/g, '/') } } });
  try {
    const integrity = await check.$queryRawUnsafe<{ integrity_check: string }[]>('PRAGMA integrity_check');
    if (!integrity.length || integrity[0].integrity_check !== 'ok') {
      throw badRequest('Yedek dosyası bozuk görünüyor (bütünlük kontrolü başarısız).');
    }
    const tables = await check.$queryRawUnsafe<{ name: string }[]>("SELECT name FROM sqlite_master WHERE type='table'");
    const names = new Set(tables.map((t) => t.name));
    const missing = REQUIRED_TABLES.filter((t) => !names.has(t));
    if (missing.length) throw badRequest('Yedek dosyası bu uygulamaya ait değil (eksik tablolar: ' + missing.join(', ') + ').');
    const users = await check.$queryRawUnsafe<{ c: bigint | number }[]>('SELECT COUNT(*) AS c FROM "Users"');
    if (Number(users[0]?.c ?? 0) < 1) throw badRequest('Yedek dosyasında yönetici hesabı bulunmuyor.');
    if (names.has('_prisma_migrations')) {
      const rows = await check.$queryRawUnsafe<{ migration_name: string }[]>(
        'SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL',
      );
      const known = new Set(migrationNames());
      if (rows.some((r) => !known.has(r.migration_name))) {
        throw badRequest('Bu yedek uygulamanın daha yeni bir sürümüyle alınmış. Geri yüklemek için önce uygulamayı güncelleyin.');
      }
    }
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw badRequest('Yedek dosyası okunamadı veya bu uygulamaya ait değil.');
  } finally {
    await check.$disconnect();
  }
}

type Manifest = {
  app: string;
  format: number;
  appVersion: string;
  kind: 'auto' | 'manual';
  createdAt: string;
  migrations: string[];
  counts: Record<string, number>;
  dbFile: string;
  dbSize: number;
  sha256: string;
};

async function liveCounts() {
  const [books, recycled, loans, activeLoans, users, logs] = await Promise.all([
    prisma.book.count({ where: { isArchived: false } }),
    prisma.book.count({ where: { isArchived: true } }),
    prisma.loan.count(),
    prisma.loan.count({ where: { status: 'ACTIVE' } }),
    prisma.user.count(),
    prisma.activityLog.count(),
  ]);
  return { books, recycled, loans, activeLoans, users, logs };
}

/** ZIP yedeği açar ve doğrular; veritabanı içeriğini döndürür */
export async function extractBackup(buffer: Buffer): Promise<{ db: Buffer; manifest: Manifest | null }> {
  if (buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b) {
    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(buffer);
    } catch {
      throw badRequest('Yedek dosyası açılamadı (ZIP arşivi bozuk).');
    }
    const mf = zip.file(MANIFEST_ENTRY);
    const dbf = zip.file(DB_ENTRY);
    if (!mf || !dbf) throw badRequest('Yedek dosyası bu uygulamaya ait değil (yedek bilgisi veya veritabanı eksik).');
    let manifest: Manifest;
    try {
      manifest = JSON.parse(await mf.async('string'));
    } catch {
      throw badRequest('Yedek bilgi dosyası okunamadı.');
    }
    if (manifest.app !== APP_ID) throw badRequest('Yedek dosyası bu uygulamaya ait değil.');
    if (typeof manifest.format !== 'number' || manifest.format > FORMAT) {
      throw badRequest('Bu yedek uygulamanın daha yeni bir sürümüyle alınmış. Geri yüklemek için önce uygulamayı güncelleyin.');
    }
    let db: Buffer;
    try {
      db = await dbf.async('nodebuffer');
    } catch {
      throw badRequest('Yedek dosyası bozuk (veritabanı arşivden çıkarılamadı).');
    }
    if (sha256(db) !== manifest.sha256) throw badRequest('Yedek dosyası bozuk (doğrulama kodu eşleşmiyor).');
    const known = new Set(migrationNames());
    if ((manifest.migrations || []).some((m) => !known.has(m))) {
      throw badRequest('Bu yedek uygulamanın daha yeni bir sürümüyle alınmış. Geri yüklemek için önce uygulamayı güncelleyin.');
    }
    return { db, manifest };
  }
  if (buffer.subarray(0, 16).toString('latin1') === 'SQLite format 3\u0000') return { db: buffer, manifest: null };
  throw badRequest('Yüklenen dosya geçerli bir yedek dosyası değil (.zip veya .db olmalıdır).');
}

/** Yazılan yedeği yeniden okuyup doğrular */
async function verifyZip(file: string, expectedSha: string) {
  const { db, manifest } = await extractBackup(fs.readFileSync(file));
  if (!manifest || manifest.sha256 !== expectedSha || sha256(db) !== expectedSha) throw new Error('Yedek doğrulanamadı.');
}

function tempPath(tag: string) {
  return path.join(config.backupDir, `_${tag}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.db`);
}

/** Doğrulanmış ZIP yedeği oluşturur (now: yedeğin zaman damgası; normalde şimdiki zaman) */
async function writeZipBackup(kind: 'auto' | 'manual', dir: string, now = new Date()) {
  fs.mkdirSync(dir, { recursive: true });
  const name = uniqueName(dir, `Kutuphane-Yedek-${nameStamp(now)}`, kind === 'manual' ? '-Manuel' : '');
  const final = path.join(dir, name);
  const tmpZip = final + '.tmp';
  const tmpDb = tempPath('yedek_gecici');
  try {
    await snapshotDb(tmpDb);
    await validateDbFile(tmpDb);
    const db = fs.readFileSync(tmpDb);
    const manifest: Manifest = {
      app: APP_ID,
      format: FORMAT,
      appVersion: appVersion(),
      kind,
      createdAt: now.toISOString(),
      migrations: await appliedMigrationList(),
      counts: await liveCounts(),
      dbFile: DB_ENTRY,
      dbSize: db.length,
      sha256: sha256(db),
    };
    const zip = new JSZip();
    zip.file(DB_ENTRY, db, { date: now });
    zip.file(MANIFEST_ENTRY, JSON.stringify(manifest, null, 2), { date: now });
    const out = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
    fs.writeFileSync(tmpZip, out);
    await verifyZip(tmpZip, manifest.sha256);
    fs.renameSync(tmpZip, final);
    try {
      fs.utimesSync(final, now, now);
    } catch {
      /* dosya tarihi ayarlanamazsa yedek yine geçerlidir */
    }
    if (path.resolve(dir).toLowerCase() !== path.resolve(config.backupDir).toLowerCase()) restrictAccess(final);
    return { file: final, name, size: out.length, manifest };
  } finally {
    for (const f of [tmpDb, tmpZip]) if (fs.existsSync(f)) fs.rmSync(f, { force: true });
  }
}

/**
 * Saklama sınırı: yalnızca otomatik yedekler sayılır (varsayılan ve alternatif konumdakiler birlikte).
 * Yeni alınan ve doğrulanan yedek her zaman korunur; kalan otomatik yedeklerden en yeniler tutulur,
 * sınırı aşan en eski otomatik yedekler silinir. Manuel, güncelleme öncesi ve geri yükleme öncesi yedeklere dokunulmaz.
 */
function applyRetention(dirs: string[], keep: number, newFile: string): string[] {
  const seen = new Set<string>();
  const files: { file: string; name: string; t: number }[] = [];
  for (const dir of dirs) {
    const key = path.resolve(dir).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    let names: string[] = [];
    try {
      names = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
    } catch {
      names = [];
    }
    for (const name of names) {
      if (!AUTO_RE.test(name)) continue;
      const file = path.join(dir, name);
      if (path.resolve(file).toLowerCase() === path.resolve(newFile).toLowerCase()) continue;
      try {
        files.push({ file, name, t: fs.statSync(file).mtimeMs });
      } catch {
        /* okunamayan dosya atlanır */
      }
    }
  }
  files.sort((a, b) => b.t - a.t || b.name.localeCompare(a.name));
  const removed: string[] = [];
  // Yeni yedek sınırın 1 adedini kullanır
  for (const { file, name } of files.slice(Math.max(1, keep) - 1)) {
    try {
      fs.rmSync(file, { force: true });
      removed.push(name);
    } catch {
      /* silinemeyen eski yedek bir sonraki sefere kalır */
    }
  }
  return removed;
}

type BackupSettings = Awaited<ReturnType<typeof getSettings>>;

/** Yedeğin yazılacağı konum: harici konum erişilemezse yerel varsayılan konum */
function resolveTarget(s: BackupSettings): { dir: string; loc: BackupLoc; locationError: string | null } {
  if (s.backupLocation) {
    const err = checkWritableDir(s.backupLocation);
    if (!err) return { dir: s.backupLocation, loc: 'custom', locationError: null };
    return { dir: config.backupDir, loc: 'default', locationError: err };
  }
  return { dir: config.backupDir, loc: 'default', locationError: null };
}

/**
 * Bilgisayarın saati geri alınmışsa (son yedek tarihi 1 günden fazla ileride) yedekleme süresiz durmasın diye
 * bir yedek alınır; son yedek tarihi yeni saate göre güncellenir.
 */
const clockMovedBack = (last: Date, now: Date) => last.getTime() - now.getTime() > DAY_MS;

export function isDue(s: { backupFrequencyDays: number; lastAutoBackupAt: Date | null }, now = new Date()) {
  if (!s.backupFrequencyDays) return false;
  if (!s.lastAutoBackupAt) return true;
  if (clockMovedBack(s.lastAutoBackupAt, now)) return true;
  return now.getTime() - s.lastAutoBackupAt.getTime() >= s.backupFrequencyDays * DAY_MS;
}

export function nextDueAt(s: { backupFrequencyDays: number; lastAutoBackupAt: Date | null }, now = new Date()): Date | null {
  if (!s.backupFrequencyDays) return null;
  if (!s.lastAutoBackupAt || clockMovedBack(s.lastAutoBackupAt, now)) return now;
  return new Date(s.lastAutoBackupAt.getTime() + s.backupFrequencyDays * DAY_MS);
}

/** Teknik hata metnini kullanıcıya gösterilebilecek kısa açıklamaya çevirir */
function errorText(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  const sqlite = /Message: `([^`]+)`/.exec(raw)?.[1];
  const code = (e as NodeJS.ErrnoException)?.code;
  let text = sqlite || raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop() || 'bilinmeyen hata';
  if (/unable to open|readonly|EACCES|EPERM|access is denied/i.test(text) || code === 'EACCES' || code === 'EPERM') {
    text = 'Yedek klasörüne yazılamadı (izin yok veya klasör erişilemez). ' + text;
  } else if (/ENOSPC|disk is full|database or disk is full/i.test(text) || code === 'ENOSPC') {
    text = 'Diskte yeterli boş alan yok. ' + text;
  }
  return text.slice(0, 300);
}

async function recordFailure(message: string) {
  await prisma.setting
    .update({ where: { id: 1 }, data: { lastBackupError: message.slice(0, 500), lastBackupErrorAt: new Date() } })
    .catch(() => undefined);
  await logActivity(null, 'BACKUP_FAILED', message, prisma, { username: 'Sistem' }).catch(() => undefined);
}

/**
 * Otomatik yedekleme: zamanı geldiyse (veya kaçırıldıysa) yedek alır.
 * Başarısız olursa son başarılı yedek tarihi DEĞİŞMEZ; hata kaydedilir ve bir sonraki denetimde yeniden denenir.
 */
export async function runAutoBackupIfDue(now = new Date()) {
  if (backupRunning || restoring) return { ran: false as const, reason: 'busy' };
  const s = await getSettings();
  if (!isDue(s, now)) return { ran: false as const, reason: 'not-due' };
  // İlk kurulum tamamlanmadan (yönetici hesabı yokken) yedek alınmaz
  if ((await prisma.user.count()) === 0) return { ran: false as const, reason: 'no-setup' };
  backupRunning = true;
  try {
    const target = resolveTarget(s);
    if (target.locationError) {
      await recordFailure(
        `Harici yedekleme konumuna erişilemedi: ${s.backupLocation} — ${target.locationError} Yedek yerel varsayılan konuma alınıyor.`,
      );
    }
    const r = await writeZipBackup('auto', target.dir, now);
    await prisma.setting.update({
      where: { id: 1 },
      data: {
        lastAutoBackupAt: now,
        lastAutoBackupFile: r.name,
        ...(target.locationError ? {} : { lastBackupError: null, lastBackupErrorAt: null }),
      },
    });
    // Eski otomatik yedekler yalnızca yeni yedek yazılıp doğrulandıktan sonra silinir
    const removed = applyRetention([target.dir, ...locDirs(s).map((d) => d.dir)], s.backupKeepCount, r.file);
    await logActivity(null, 'BACKUP_AUTO', 'Otomatik veritabanı yedeklemesi tamamlandı.', prisma, {
      username: 'Sistem',
      details: [
        { field: 'Yedek Dosyası', before: '—', after: r.name },
        { field: 'Konum', before: '—', after: target.dir },
        ...(removed.length ? [{ field: 'Silinen Eski Otomatik Yedek', before: String(removed.length), after: '—' }] : []),
      ],
    });
    return { ran: true as const, file: r.file, removed };
  } catch (e) {
    const msg = errorText(e);
    await recordFailure(`Otomatik veritabanı yedeklemesi başarısız oldu: ${msg}`);
    return { ran: false as const, reason: 'error', error: msg };
  } finally {
    backupRunning = false;
  }
}

let timer: NodeJS.Timeout | null = null;

/** Yarıda kalmış (ör. bilgisayar kapanırken) geçici yedek dosyalarını temizler; tamamlanmış yedeklere dokunmaz */
function cleanupStaleTemp() {
  try {
    const cutoff = Date.now() - 60 * 60 * 1000;
    for (const f of fs.readdirSync(config.backupDir)) {
      if (!/^_(yedek_gecici|geri_yukleme_gecici)_\d+_[0-9a-f]+\.db$/.test(f) && !/^Kutuphane-Yedek-.*\.zip\.tmp$/.test(f) && !f.startsWith(TEMP_DIR_PREFIX)) continue;
      const file = path.join(config.backupDir, f);
      if (fs.statSync(file).mtimeMs < cutoff) fs.rmSync(file, { recursive: true, force: true });
    }
  } catch {
    /* temizlik yapılamazsa sorun değil */
  }
}

/** Kapanışta devam eden yedeklemenin bitmesini bekler (en fazla verilen süre) */
export async function waitForBackupIdle(maxMs = 30000) {
  const end = Date.now() + maxMs;
  while ((backupRunning || restoring) && Date.now() < end) await new Promise((r) => setTimeout(r, 200));
}

/**
 * Uygulama açılışından kısa süre sonra ve ardından saatte bir yedekleme zamanını denetler.
 * afterBackup: aynı düzende, yerel yedekten sonra çalışacak iş (e-postaya yedekleme)
 */
export function startBackupScheduler(afterBackup?: () => Promise<unknown>) {
  cleanupStaleTemp();
  const delay = Number(process.env.AUTO_BACKUP_DELAY_MS ?? 15000);
  const interval = Number(process.env.AUTO_BACKUP_INTERVAL_MS ?? 60 * 60 * 1000);
  const tick = () => {
    runAutoBackupIfDue()
      .catch(() => undefined)
      .then(afterBackup)
      .catch(() => undefined);
  };
  const first = setTimeout(tick, Number.isFinite(delay) && delay >= 0 ? delay : 15000);
  first.unref();
  timer = setInterval(tick, Number.isFinite(interval) && interval >= 1000 ? interval : 60 * 60 * 1000);
  timer.unref();
}

const TEMP_DIR_PREFIX = '_posta_gecici_';

/**
 * Yedek klasöründe kalıcı dosya bırakmadan doğrulanmış bir yedekle işlem yapar (ör. otomatik e-posta gönderimi).
 * Başka bir yedekleme sürüyorsa veya ilk kurulum yapılmamışsa null döner.
 */
export async function withTemporaryBackup<T>(use: (backup: { name: string; file: string }) => Promise<T>): Promise<T | null> {
  if (backupRunning || restoring || (await prisma.user.count()) === 0) return null;
  const dir = fs.mkdtempSync(path.join(config.backupDir, TEMP_DIR_PREFIX));
  try {
    backupRunning = true;
    let backup;
    try {
      backup = await writeZipBackup('auto', dir);
    } finally {
      backupRunning = false;
    }
    return await use(backup);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Şimdi Yedek Al (otomatik yedekleme kapalıyken de çalışır) */
export async function createManualBackup(userId: number) {
  if (restoring) throw conflict('Geri yükleme işlemi devam ediyor. Lütfen bekleyin.');
  if (backupRunning) throw conflict('Şu anda başka bir yedekleme işlemi devam ediyor. Lütfen birkaç saniye sonra tekrar deneyin.');
  backupRunning = true;
  try {
    const s = await getSettings();
    const target = resolveTarget(s);
    if (target.locationError) {
      await recordFailure(`Harici yedekleme konumuna erişilemedi: ${s.backupLocation} — ${target.locationError} Yedek yerel varsayılan konuma alındı.`);
    }
    let r;
    try {
      r = await writeZipBackup('manual', target.dir);
    } catch (e) {
      if (e instanceof AppError) throw e;
      const msg = errorText(e);
      await recordFailure(`Manuel veritabanı yedeklemesi başarısız oldu: ${msg}`);
      throw new AppError(500, 'Yedek alınamadı: ' + msg);
    }
    await logActivity(userId, 'BACKUP', 'Manuel veritabanı yedeği alındı.', prisma, {
      details: [
        { field: 'Yedek Dosyası', before: '—', after: r.name },
        { field: 'Konum', before: '—', after: target.dir },
      ],
    });
    return { name: r.name, loc: target.loc, size: r.size, file: r.file, locationWarning: target.locationError };
  } finally {
    backupRunning = false;
  }
}

function locDirs(s: BackupSettings): { loc: BackupLoc; dir: string }[] {
  const list: { loc: BackupLoc; dir: string }[] = [{ loc: 'default', dir: config.backupDir }];
  if (s.backupLocation && path.resolve(s.backupLocation).toLowerCase() !== path.resolve(config.backupDir).toLowerCase()) {
    list.push({ loc: 'custom', dir: s.backupLocation });
  }
  return list;
}

export async function listBackups() {
  const s = await getSettings();
  const items: { name: string; loc: BackupLoc; dir: string; size: number; createdAt: Date; kind: BackupKind; kindLabel: string }[] = [];
  for (const { loc, dir } of locDirs(s)) {
    let files: string[] = [];
    try {
      files = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
    } catch {
      files = [];
    }
    for (const f of files) {
      if (!NAME_RE.test(f) || f.startsWith('_')) continue;
      try {
        const st = fs.statSync(path.join(dir, f));
        if (!st.isFile()) continue;
        const kind = kindOf(f);
        items.push({ name: f, loc, dir, size: st.size, createdAt: st.mtime, kind, kindLabel: KIND_LABEL[kind] });
      } catch {
        /* okunamayan dosya listelenmez */
      }
    }
  }
  return items.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, 300);
}

/** Listeden seçilen yedek dosyasının yolu (klasör dışına çıkış engellenir) */
export async function backupFilePath(loc: BackupLoc, name: string) {
  if (!NAME_RE.test(name) || path.basename(name) !== name) throw badRequest('Geçersiz yedek dosyası adı.');
  const s = await getSettings();
  const entry = locDirs(s).find((d) => d.loc === loc);
  if (!entry) throw notFound('Yedek konumu bulunamadı.');
  const file = path.join(entry.dir, name);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw notFound('Yedek dosyası bulunamadı.');
  return file;
}

export async function backupStatus() {
  const s = await getSettings();
  const locationError = s.backupLocation ? checkWritableDir(s.backupLocation) : null;
  const backups = await listBackups();
  const autos = backups.filter((b) => b.kind === 'auto');
  // Son başarılı yedek: en yeni otomatik veya manuel ZIP yedeği (yalnızca doğrulanarak yazılan yedekler)
  const lastOk = backups.find((b) => b.kind === 'auto' || b.kind === 'manual') || null;
  return {
    enabled: s.backupFrequencyDays > 0,
    frequencyDays: s.backupFrequencyDays,
    keepCount: s.backupKeepCount,
    location: s.backupLocation,
    defaultLocation: config.backupDir,
    effectiveLocation: s.backupLocation && !locationError ? s.backupLocation : config.backupDir,
    locationError,
    lastAutoBackupAt: s.lastAutoBackupAt,
    lastAutoBackupFile: s.lastAutoBackupFile,
    nextDueAt: nextDueAt(s),
    due: isDue(s),
    lastBackupError: s.lastBackupError,
    lastBackupErrorAt: s.lastBackupErrorAt,
    running: backupRunning,
    autoCount: autos.length,
    autoSize: autos.reduce((t, b) => t + b.size, 0),
    totalCount: backups.length,
    totalSize: backups.reduce((t, b) => t + b.size, 0),
    lastSuccessfulBackupAt: lastOk ? lastOk.createdAt : null,
    lastSuccessfulBackupKind: lastOk ? lastOk.kindLabel : null,
  };
}

export async function updateBackupSettings(
  input: { backupFrequencyDays: number; backupKeepCount: number; backupLocation: string | null },
  userId: number,
) {
  if (input.backupLocation) {
    const err = checkWritableDir(input.backupLocation);
    if (err) throw badRequest(`Belirtilen yedekleme konumuna erişilemiyor: ${err}`);
  }
  const before = await getSettings();
  const freqText = (d: number) => (d ? `${d} günde bir` : 'Kapalı');
  await prisma.setting.update({
    where: { id: 1 },
    data: {
      backupFrequencyDays: input.backupFrequencyDays,
      backupKeepCount: input.backupKeepCount,
      backupLocation: input.backupLocation,
      // Konum düzeltildiyse eski konum hatası temizlenir
      ...(before.backupLocation !== input.backupLocation ? { lastBackupError: null, lastBackupErrorAt: null } : {}),
    },
  });
  const details = [
    ...(before.backupFrequencyDays !== input.backupFrequencyDays
      ? [{ field: 'Yedekleme Sıklığı', before: freqText(before.backupFrequencyDays), after: freqText(input.backupFrequencyDays) }]
      : []),
    ...(before.backupKeepCount !== input.backupKeepCount
      ? [{ field: 'Saklanacak Maksimum Otomatik Yedek Sayısı', before: String(before.backupKeepCount), after: String(input.backupKeepCount) }]
      : []),
    ...((before.backupLocation || null) !== input.backupLocation
      ? [{ field: 'Yedekleme Konumu', before: before.backupLocation || 'Varsayılan', after: input.backupLocation || 'Varsayılan' }]
      : []),
  ];
  if (details.length) await logActivity(userId, 'SETTINGS', 'Otomatik yedekleme ayarları değiştirildi.', prisma, { details });
  return backupStatus();
}

/**
 * Veritabanını geri yükler.
 * Sıra: dosya doğrulama (bütünlük + uyumluluk) → güvenlik yedeği → değiştirme → sürüm uyarlaması.
 * Herhangi bir adım başarısız olursa güvenlik yedeğine geri dönülür.
 */
export async function restoreBackup(buffer: Buffer, userId: number, sourceName?: string) {
  if (restoring) throw new AppError(409, 'Geri yükleme işlemi zaten devam ediyor.');
  if (backupRunning) throw conflict('Şu anda bir yedekleme işlemi devam ediyor. Lütfen birkaç saniye sonra tekrar deneyin.');
  restoring = true;
  const tmp = tempPath('geri_yukleme_gecici');
  try {
    const actor = (await prisma.user.findUnique({ where: { id: userId }, select: { username: true } }))?.username;
    const { db, manifest } = await extractBackup(buffer);
    fs.writeFileSync(tmp, db);
    await validateDbFile(tmp);
    const safety = await createBackup('geri_yukleme_oncesi_guvenlik');
    await logActivity(userId, 'RESTORE', 'Veritabanı geri yükleme başlatıldı, güvenlik yedeği alındı.', prisma, {
      details: [
        { field: 'Güvenlik Yedeği', before: '—', after: path.basename(safety) },
        ...(sourceName ? [{ field: 'Geri Yüklenen Yedek', before: '—', after: sourceName }] : []),
        ...(manifest ? [{ field: 'Yedek Tarihi', before: '—', after: formatDateTime(new Date(manifest.createdAt)) }] : []),
      ],
    });
    await prisma.$disconnect();
    for (const ext of ['-journal', '-wal', '-shm']) {
      if (fs.existsSync(config.dbFile + ext)) fs.rmSync(config.dbFile + ext, { force: true });
    }
    try {
      fs.copyFileSync(tmp, config.dbFile);
    } catch {
      fs.copyFileSync(safety, config.dbFile);
      await prisma.$connect();
      throw new AppError(500, 'Geri yükleme sırasında dosya yazılamadı. Mevcut veritabanı korunmuştur.');
    }
    // Eski sürüme ait yedek geri yüklendiyse eksik tabloları/sütunları ekle (kayıtlar korunur)
    try {
      await applyPendingMigrations({ backup: false });
      await prisma.$connect();
      await syncAll();
    } catch {
      await prisma.$disconnect();
      fs.copyFileSync(safety, config.dbFile);
      await prisma.$connect();
      throw new AppError(500, 'Yedek bu sürüme uyarlanamadı. Mevcut veritabanı korunmuştur.');
    }
    // Geri yüklenen veritabanında kullanıcı kimliği farklı olabileceğinden yalnızca kullanıcı adı yazılır
    await logActivity(null, 'RESTORE', 'Veritabanı yedekten geri yüklendi.', prisma, {
      username: actor || 'Sistem',
      details: sourceName ? [{ field: 'Geri Yüklenen Yedek', before: '—', after: sourceName }] : [],
    });
    return { safetyBackup: path.basename(safety) };
  } finally {
    if (fs.existsSync(tmp)) fs.rmSync(tmp, { force: true });
    restoring = false;
  }
}
