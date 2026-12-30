import fs from 'fs';
import os from 'os';
import path from 'path';
import { prisma } from '../db';
import { ROOT_DIR, config } from '../config';
import { notFound } from '../utils/errors';
import { formatDateTime } from '../utils/dates';
import { TYPE_NONE } from '../validators/book.validator';
import { appliedMigrationList, migrationNames, pendingMigrations } from '../migrate';
import { checkWritableDir, extractBackup, listBackups, nextDueAt, validateDbFile } from './backup.service';
import { getSettings } from './settings.service';
import { shelfLinkIssues } from './shelf.service';
import { findFonts } from './print.service';
import { appVersion } from './sync.service';
import { logActivity } from './activity.service';
import { recentErrors } from '../utils/errorLog';

/**
 * SİSTEM SAĞLIK KONTROLÜ
 * - Tüm kontroller yalnızca OKUMA yapar; hiçbir kayıt değiştirilmez veya onarılmaz.
 *   (Yazma izni denetimi için geçici bir deneme dosyası oluşturulup hemen silinir;
 *    son yedeğin doğrulaması yedek klasöründe geçici bir kopya üzerinde yapılır ve kopya silinir.)
 * - Sonuçlarda ve tanılama raporunda öğrenci adı, okul numarası, şifre, oturum veya anahtar bilgisi YER ALMAZ.
 */

export type HealthStatus = 'ok' | 'warning' | 'error';
export type HealthCategory = 'system' | 'data';

export type HealthResult = {
  id: string;
  title: string;
  category: HealthCategory;
  status: HealthStatus;
  /** Kısa sonuç açıklaması */
  description: string;
  /** Etkilenen kayıt sayısı (uygulanmıyorsa null) */
  affected: number | null;
  solution: string | null;
  link: { to: string; label: string } | null;
  /** Kişisel bilgi içermeyen ek ayrıntılar (barkod, raf no, dosya adı vb.) */
  details: string[];
  checkedAt: string;
  durationMs: number;
};

type Extra = { details?: string[]; affected?: number | null; solution?: string | null; link?: { to: string; label: string } | null };
type Outcome = Extra & { status: HealthStatus; description: string };

const BACKEND_DIR = path.join(ROOT_DIR, 'backend');
const MB = 1024 * 1024;
const GB = 1024 * MB;
const startedAt = new Date();

const ok = (description: string, extra: Extra = {}): Outcome => ({ status: 'ok', description, ...extra });
const warn = (description: string, extra: Extra = {}): Outcome => ({ status: 'warning', description, ...extra });
const fail = (description: string, extra: Extra = {}): Outcome => ({ status: 'error', description, ...extra });

const num = (v: unknown) => Number(v ?? 0);
const errText = (e: unknown) => (e instanceof Error ? (e as NodeJS.ErrnoException).code || e.message : String(e));

export function formatBytes(bytes: number | null | undefined) {
  if (bytes == null || !Number.isFinite(bytes)) return '—';
  if (bytes >= GB) return `${(bytes / GB).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} GB`;
  if (bytes >= MB) return `${(bytes / MB).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} MB`;
  return `${Math.max(1, Math.round(bytes / 1024)).toLocaleString('tr-TR')} KB`;
}

function formatDuration(sec: number) {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d} gün ${h} saat`;
  if (h > 0) return `${h} saat ${m} dakika`;
  return `${Math.max(0, m)} dakika`;
}

function dbFileSize() {
  let total = 0;
  for (const f of [config.dbFile, `${config.dbFile}-wal`, `${config.dbFile}-journal`]) {
    try {
      total += fs.statSync(f).size;
    } catch {
      /* dosya yoksa atlanır */
    }
  }
  return total;
}

function freeDisk(dir: string): { free: number; total: number } | null {
  try {
    const s = fs.statfsSync(dir);
    return { free: Number(s.bavail) * Number(s.bsize), total: Number(s.blocks) * Number(s.bsize) };
  } catch {
    return null;
  }
}

function osName() {
  try {
    return `${os.version()} (${os.release()}, ${os.arch()})`;
  } catch {
    return `${os.type()} ${os.release()} (${os.arch()})`;
  }
}

/** Yedek listesindeki en yeni geçerli yedek (otomatik veya manuel) */
async function latestBackup() {
  const list = await listBackups();
  return list.find((b) => b.kind === 'auto' || b.kind === 'manual') ?? list.find((b) => b.kind !== 'other') ?? null;
}

// ---------------------------------------------------------------------------
// Sistem bilgileri
// ---------------------------------------------------------------------------
export async function systemInfo() {
  const [s, books, recycled, loans, activeLoans, last] = await Promise.all([
    getSettings(),
    prisma.book.count({ where: { isArchived: false } }),
    prisma.book.count({ where: { isArchived: true } }),
    prisma.loan.count(),
    prisma.loan.count({ where: { status: 'ACTIVE' } }),
    latestBackup(),
  ]);
  const disk = freeDisk(config.dataDir);
  const next = nextDueAt(s);
  const uptime = Math.round(process.uptime());
  return {
    version: appVersion(),
    os: osName(),
    node: process.version,
    backend: 'Çalışıyor',
    port: config.port,
    networkAccess: config.host === '0.0.0.0' ? 'Açık (yerel ağ)' : 'Kapalı (yalnızca bu bilgisayar)',
    startedAt: startedAt.toISOString(),
    uptimeSeconds: uptime,
    uptimeText: formatDuration(uptime),
    databaseType: 'SQLite',
    databaseSize: dbFileSize(),
    databaseSizeText: formatBytes(dbFileSize()),
    totalBooks: books,
    recycledBooks: recycled,
    totalLoans: loans,
    activeLoans,
    lastBackupAt: last ? last.createdAt.toISOString() : null,
    lastBackupName: last ? last.name : null,
    lastBackupKind: last ? last.kindLabel : null,
    lastAutoBackupAt: s.lastAutoBackupAt ? s.lastAutoBackupAt.toISOString() : null,
    nextBackupAt: next ? next.toISOString() : null,
    autoBackupEnabled: s.backupFrequencyDays > 0,
    lastUpdateAt: s.appUpdatedAt ? s.appUpdatedAt.toISOString() : null,
    freeDisk: disk?.free ?? null,
    freeDiskText: disk ? formatBytes(disk.free) : 'Okunamadı',
    totalDisk: disk?.total ?? null,
    dataDir: config.dataDir,
    backupDir: s.backupLocation || config.backupDir,
  };
}

// ---------------------------------------------------------------------------
// Kontroller
// ---------------------------------------------------------------------------
type CheckDef = { id: string; title: string; category: HealthCategory; run: () => Promise<Outcome> };

const CHECKS: CheckDef[] = [
  {
    id: 'backend',
    title: 'Backend Sunucusu',
    category: 'system',
    run: async () => ok(`Sunucu çalışıyor. Çalışma süresi: ${formatDuration(process.uptime())}. Port: ${config.port}.`),
  },
  {
    id: 'api',
    title: 'API Bağlantısı',
    category: 'system',
    run: async () => {
      const host = config.host === '0.0.0.0' ? '127.0.0.1' : config.host;
      const t = Date.now();
      try {
        const res = await fetch(`http://${host}:${config.port}/api/auth/status`, { signal: AbortSignal.timeout(5000) });
        const ms = Date.now() - t;
        if (!res.ok) {
          return fail(`API isteği başarısız oldu (HTTP ${res.status}).`, {
            solution: 'Uygulamayı kapatıp yeniden başlatın. Sorun sürerse tanılama raporu oluşturun.',
          });
        }
        if (ms > 2000) return warn(`API yanıt veriyor ancak yavaş (${ms} ms).`, { solution: 'Bilgisayardaki diğer yoğun programları kapatın.' });
        return ok(`API yanıt veriyor (${ms} ms).`);
      } catch (e) {
        return fail(`API'ye bağlanılamadı (${errText(e)}).`, {
          solution: 'Uygulamayı kapatıp yeniden başlatın. Güvenlik duvarı veya başka bir program portu engelliyor olabilir.',
        });
      }
    },
  },
  {
    id: 'database',
    title: 'SQLite Veritabanı Bağlantısı',
    category: 'system',
    run: async () => {
      if (!fs.existsSync(config.dbFile)) {
        return fail('Veritabanı dosyası bulunamadı.', { solution: 'Uygulamayı yeniden başlatın; sorun sürerse bir yedekten geri yükleyin.', link: { to: '/ayarlar#yedekleme', label: 'Yedekleme Ayarları' } });
      }
      try {
        await prisma.$queryRawUnsafe('SELECT 1');
        const mode = await prisma.$queryRawUnsafe<{ journal_mode: string }[]>('PRAGMA journal_mode');
        return ok(`Veritabanına bağlanıldı. Boyut: ${formatBytes(dbFileSize())}, günlük kipi: ${mode[0]?.journal_mode ?? '—'}.`);
      } catch (e) {
        return fail(`Veritabanına bağlanılamadı (${errText(e)}).`, { solution: 'Uygulamayı yeniden başlatın. Sorun sürerse tanılama raporu oluşturun.' });
      }
    },
  },
  {
    id: 'integrity',
    title: 'Veritabanı Bütünlüğü',
    category: 'system',
    run: async () => {
      const rows = await prisma.$queryRawUnsafe<{ integrity_check: string }[]>('PRAGMA integrity_check');
      const msgs = rows.map((r) => r.integrity_check).filter((m) => m !== 'ok');
      if (msgs.length) {
        return fail('SQLite bütünlük kontrolü sorun buldu (integrity_check).', {
          affected: msgs.length,
          details: msgs.slice(0, 10).map((m) => m.slice(0, 160)),
          solution: 'Veritabanında değişiklik yapmadan önce yeni bir yedek alın ve en son sağlam yedekten geri yüklemeyi değerlendirin.',
          link: { to: '/ayarlar#yedekleme', label: 'Yedekleme Ayarları' },
        });
      }
      const fk = await prisma.$queryRawUnsafe<{ table: string }[]>('PRAGMA foreign_key_check');
      if (fk.length) {
        return warn('Bütünlük kontrolü başarılı; ancak bağlantısı kopuk kayıtlar var (foreign_key_check).', {
          affected: fk.length,
          details: [...new Set(fk.map((r) => r.table))].map((t) => `Tablo: ${t}`),
          solution: 'Tanılama raporu oluşturup teknik destekle paylaşın. Kayıtlar otomatik olarak değiştirilmez.',
        });
      }
      const idx = await prisma.$queryRawUnsafe<{ name: string }[]>(
        "SELECT name FROM sqlite_master WHERE type='index' AND name IN ('Books_barcode_active_key','Loans_active_book_key')",
      );
      const missing = ['Books_barcode_active_key', 'Loans_active_book_key'].filter((n) => !idx.some((i) => i.name === n));
      if (missing.length) {
        return fail('Bütünlük kontrolü başarılı; ancak benzersizlik kuralları (dizinler) eksik.', {
          affected: missing.length,
          details: missing,
          solution: 'Uygulamayı güncel kurulum dosyasıyla yeniden kurun (veriler korunur).',
        });
      }
      return ok('SQLite bütünlük kontrolü başarılı (integrity_check: ok).');
    },
  },
  {
    id: 'migrations',
    title: 'Veritabanı Güncellemeleri (Migration)',
    category: 'system',
    run: async () => {
      const [pending, applied] = await Promise.all([pendingMigrations(), appliedMigrationList()]);
      const failed = await prisma.$queryRawUnsafe<{ migration_name: string }[]>(
        'SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NULL AND rolled_back_at IS NULL',
      );
      const known = new Set(migrationNames());
      const unknown = applied.filter((m) => !known.has(m));
      if (failed.length) {
        return fail('Yarım kalmış veritabanı güncellemesi var.', {
          affected: failed.length,
          details: failed.map((f) => f.migration_name),
          solution: 'Uygulamayı kapatıp yeniden açın. Sorun sürerse güncelleme öncesi alınan yedekle birlikte teknik destek alın.',
        });
      }
      if (pending.length) {
        return fail('Uygulanmamış veritabanı güncellemesi var.', {
          affected: pending.length,
          details: pending,
          solution: 'Uygulamayı yeniden başlatın; güncellemeler açılışta yedek alınarak uygulanır.',
        });
      }
      if (unknown.length) {
        return warn('Veritabanı bu sürümden daha yeni bir sürümle güncellenmiş.', {
          affected: unknown.length,
          details: unknown,
          solution: 'Uygulamanın en son sürümünü kurun.',
        });
      }
      return ok(`Tüm veritabanı güncellemeleri uygulanmış (${applied.length} adet).`);
    },
  },
  {
    id: 'write',
    title: 'Veri Klasörü Yazma İzni',
    category: 'system',
    run: async () => {
      const problem = checkWritableDir(config.dataDir);
      if (problem) {
        return fail(`Veri klasörüne yazılamıyor. ${problem}`, {
          details: [config.dataDir],
          solution: 'Uygulamayı kuran Windows hesabıyla oturum açın veya klasör izinlerini bilgisayar yöneticisine kontrol ettirin.',
        });
      }
      return ok('Veri klasörüne yazılabiliyor.', { details: [config.dataDir] });
    },
  },
  {
    id: 'backupDir',
    title: 'Yedekleme Klasörü',
    category: 'system',
    run: async () => {
      const s = await getSettings();
      const local = checkWritableDir(config.backupDir);
      if (local) {
        return fail(`Yerel yedek klasörüne yazılamıyor. ${local}`, {
          details: [config.backupDir],
          solution: 'Klasör izinlerini kontrol ettirin. Yedek alınamazsa veri kaybı riski oluşur.',
          link: { to: '/ayarlar#yedekleme', label: 'Yedekleme Ayarları' },
        });
      }
      if (s.backupLocation) {
        const custom = checkWritableDir(s.backupLocation);
        if (custom) {
          return warn(`Seçilen harici yedekleme konumuna erişilemiyor; yedekler yerel klasöre alınıyor. ${custom}`, {
            details: [s.backupLocation],
            solution: 'Harici diski/USB belleği takın veya yedekleme konumunu değiştirin.',
            link: { to: '/ayarlar#yedekleme', label: 'Yedekleme Ayarları' },
          });
        }
      }
      if (s.backupFrequencyDays === 0) {
        return warn('Yedek klasörü yazılabilir; ancak otomatik yedekleme kapalı.', {
          solution: 'Otomatik yedeklemeyi 15 veya 30 günde bir olacak şekilde açın.',
          link: { to: '/ayarlar#yedekleme', label: 'Yedekleme Ayarları' },
        });
      }
      return ok('Yedek klasörü mevcut ve yazılabilir.', { details: [s.backupLocation || config.backupDir] });
    },
  },
  {
    id: 'latestBackup',
    title: 'Son Yedeğin Sağlamlığı',
    category: 'system',
    run: async () => {
      const s = await getSettings();
      const last = await latestBackup();
      const link = { to: '/ayarlar#yedekleme', label: 'Yedekleme Ayarları' };
      if (!last) {
        return warn('Henüz alınmış bir yedek bulunamadı.', { solution: 'Ayarlar > Yedekleme bölümünden "Şimdi Yedek Al" ile yedek alın.', link });
      }
      const tmp = path.join(config.backupDir, `_saglik_kontrolu_${process.pid}_${Date.now()}.db`);
      try {
        const buf = fs.readFileSync(path.join(last.dir, last.name));
        const { db } = await extractBackup(buf);
        fs.writeFileSync(tmp, db);
        await validateDbFile(tmp);
      } catch (e) {
        return fail(`En son yedek doğrulanamadı: ${e instanceof Error ? e.message : 'bilinmeyen hata'}`, {
          details: [last.name],
          solution: 'Hemen yeni bir yedek alın ve yedek dosyasının saklandığı diski kontrol edin.',
          link,
        });
      } finally {
        for (const f of [tmp, `${tmp}-journal`, `${tmp}-wal`, `${tmp}-shm`]) fs.rmSync(f, { force: true });
      }
      const ageDays = Math.floor((Date.now() - last.createdAt.getTime()) / 86400000);
      const limit = s.backupFrequencyDays > 0 ? s.backupFrequencyDays * 2 : 30;
      const info = `${last.name} (${last.kindLabel}, ${formatDateTime(last.createdAt)}, ${formatBytes(last.size)})`;
      if (ageDays > limit) {
        return warn(`Son yedek sağlam; ancak ${ageDays} gün önce alınmış.`, {
          details: [info],
          solution: 'Yeni bir yedek alın.',
          link,
        });
      }
      return ok('En son yedek açıldı ve doğrulandı (SHA-256 ve SQLite bütünlük kontrolü).', { details: [info] });
    },
  },
  {
    id: 'disk',
    title: 'Disk Alanı',
    category: 'system',
    run: async () => {
      const d = freeDisk(config.dataDir);
      if (!d) return warn('Boş disk alanı okunamadı.', { solution: 'Bu bilgisayarın Windows sürümü disk bilgisini vermiyor olabilir.' });
      const size = dbFileSize();
      const text = `Boş alan: ${formatBytes(d.free)} / ${formatBytes(d.total)}`;
      if (d.free < 200 * MB) {
        return fail(`Disk alanı kritik düzeyde az. ${text}.`, {
          solution: 'Gereksiz dosyaları silerek veya diski temizleyerek en az 1 GB boş alan açın; aksi halde kayıt ve yedekleme başarısız olabilir.',
        });
      }
      if (d.free < 1 * GB || d.free < size * 5) {
        return warn(`Disk alanı azalıyor. ${text}.`, { solution: 'Diskte yer açın; yedekleme için veritabanı boyutunun birkaç katı boş alan gerekir.' });
      }
      return ok(`Yeterli disk alanı var. ${text}.`);
    },
  },
  {
    id: 'duplicateBarcodes',
    title: 'Tekrarlanan Barkodlar',
    category: 'data',
    run: async () => {
      // Aktif kitaplar arasında barkod zaten benzersizdir (dizin); büyük/küçük harf ve boşluk farkıyla yazılmış kopyalar aranır.
      const rows = await prisma.$queryRawUnsafe<{ k: string; c: bigint | number }[]>(
        `SELECT UPPER(TRIM(barcode)) AS k, COUNT(*) AS c FROM "Books" WHERE isArchived = 0 GROUP BY k HAVING COUNT(*) > 1 ORDER BY k LIMIT 50`,
      );
      if (rows.length) {
        const books = rows.reduce((s, r) => s + num(r.c), 0);
        return fail('Aynı barkoda sahip (büyük/küçük harf veya boşluk farkıyla) birden fazla kitap var.', {
          affected: books,
          details: rows.slice(0, 15).map((r) => `Barkod ${r.k}: ${num(r.c)} kitap`),
          solution: 'Kitapları Görüntüle ekranında barkodla arayıp yanlış girilen barkodu düzenleyin.',
          link: { to: `/kitaplar?ara=${encodeURIComponent(rows[0].k)}`, label: 'Kitapları Görüntüle' },
        });
      }
      return ok('Tekrarlanan barkod bulunmadı.');
    },
  },
  {
    id: 'loans',
    title: 'Ödünç Kayıtlarının Tutarlılığı',
    category: 'data',
    run: async () => {
      const q = async (sql: string) => (await prisma.$queryRawUnsafe<{ barcode: string }[]>(sql)).map((r) => r.barcode);
      const [loanedNoLoan, activeOnAvailable, multiActive, activeOnArchived, returnedNoDate] = await Promise.all([
        q(`SELECT b.barcode FROM "Books" b WHERE b.status = 'LOANED' AND NOT EXISTS (SELECT 1 FROM "Loans" l WHERE l.bookId = b.id AND l.status = 'ACTIVE')`),
        q(`SELECT b.barcode FROM "Loans" l JOIN "Books" b ON b.id = l.bookId WHERE l.status = 'ACTIVE' AND b.status <> 'LOANED'`),
        q(`SELECT b.barcode FROM "Loans" l JOIN "Books" b ON b.id = l.bookId WHERE l.status = 'ACTIVE' GROUP BY l.bookId HAVING COUNT(*) > 1`),
        q(`SELECT b.barcode FROM "Loans" l JOIN "Books" b ON b.id = l.bookId WHERE l.status = 'ACTIVE' AND b.isArchived = 1`),
        q(`SELECT b.barcode FROM "Loans" l JOIN "Books" b ON b.id = l.bookId WHERE l.status = 'RETURNED' AND l.returnDate IS NULL`),
      ]);
      const groups: [string, string[]][] = [
        ['Ödünçte görünen ancak aktif ödünç kaydı olmayan kitap', loanedNoLoan],
        ['Aktif ödünç kaydı olan ancak kütüphanede görünen kitap', activeOnAvailable],
        ['Birden fazla aktif ödünç kaydı olan kitap', multiActive],
        ['Geri dönüşüm kutusunda olup aktif ödünç kaydı olan kitap', activeOnArchived],
        ['İade edildiği halde iade tarihi olmayan kayıt', returnedNoDate],
      ];
      const total = groups.reduce((s, [, list]) => s + list.length, 0);
      if (total) {
        return fail('Kitap durumu ile ödünç kayıtları arasında uyuşmazlık var.', {
          affected: total,
          details: groups
            .filter(([, l]) => l.length)
            .map(([t, l]) => `${t}: ${l.length} (barkod: ${l.slice(0, 8).join(', ')}${l.length > 8 ? ', …' : ''})`),
          solution: 'Kayıtlar otomatik olarak değiştirilmez. İlgili kitabı Kitapları Görüntüle ekranındaki Tüm Kitaplar ve Ödünç Verilen Kitaplar bölümlerinden kontrol edip iade alma veya düzenleme ile düzeltin.',
          link: { to: '/kitaplar?sekme=odunc', label: 'Ödünç Verilen Kitaplar' },
        });
      }
      return ok('Kitap durumları ve ödünç kayıtları tutarlı.');
    },
  },
  {
    id: 'noShelf',
    title: 'Rafı Belirtilmemiş Kitaplar',
    category: 'data',
    run: async () => {
      const r = await shelfLinkIssues();
      if (r.noShelf) {
        return warn('Raf numarası girilmemiş kitaplar var.', {
          affected: r.noShelf,
          solution: 'Raf Yönetimi > Raf Belirtilmemiş listesinden kitapları seçip bir rafa taşıyın.',
          link: { to: '/raf-yonetimi/none', label: 'Raf Belirtilmemiş Kitaplar' },
        });
      }
      return ok('Tüm kitapların raf numarası girilmiş.');
    },
  },
  {
    id: 'shelfLinks',
    title: 'Raf Bağlantıları',
    category: 'data',
    run: async () => {
      const r = await shelfLinkIssues();
      if (r.unregisteredShelves.length) {
        return warn('Raf listesinde kaydı olmayan raf numaralarına bağlı kitaplar var.', {
          affected: r.unregisteredBooks,
          details: r.unregisteredShelves.slice(0, 20).map((s) => `Raf ${s}`),
          solution: 'Uygulama yeniden başlatıldığında raf kayıtları otomatik tamamlanır; isterseniz Raf Yönetimi ekranından rafı ekleyebilirsiniz.',
          link: { to: '/raf-yonetimi', label: 'Raf Yönetimi' },
        });
      }
      const empty = await prisma.shelf.count();
      return ok(`Tüm kitaplar kayıtlı raflara bağlı (${empty} raf).`);
    },
  },
  {
    id: 'requiredFields',
    title: 'Eksik Zorunlu Bilgiler',
    category: 'data',
    run: async () => {
      const [books, loans, s, t] = await Promise.all([
        prisma.$queryRawUnsafe<{ c: bigint | number }[]>(
          `SELECT COUNT(*) AS c FROM "Books" WHERE TRIM(COALESCE(name,'')) = '' OR TRIM(COALESCE(author,'')) = '' OR TRIM(COALESCE(barcode,'')) = ''`,
        ),
        prisma.$queryRawUnsafe<{ c: bigint | number }[]>(
          `SELECT COUNT(*) AS c FROM "Loans" WHERE TRIM(COALESCE(studentFirstName,'')) = '' OR TRIM(COALESCE(studentLastName,'')) = '' OR TRIM(COALESCE(studentSchoolNumber,'')) = ''`,
        ),
        getSettings(),
        prisma.book.count({ where: { isArchived: false, typeId: null } }),
      ]);
      const b = num(books[0]?.c);
      const l = num(loans[0]?.c);
      const details: string[] = [];
      if (b) details.push(`Kitap adı, yazar adı veya barkodu boş kitap: ${b}`);
      if (t) details.push(`Türü seçilmemiş kitap: ${t}`);
      if (l) details.push(`Öğrenci adı, soyadı veya okul numarası boş ödünç kaydı: ${l}`);
      if (!s.schoolName.trim()) details.push('Okul adı girilmemiş (raporlarda kullanılır)');
      if (details.length) {
        return warn('Bazı kayıtlarda zorunlu bilgiler eksik.', {
          affected: b + t + l + (s.schoolName.trim() ? 0 : 1),
          details,
          solution: b || t ? 'Kitapları Görüntüle ekranından eksik bilgileri tamamlayın.' : !s.schoolName.trim() ? 'Ayarlar > Okul ve Kütüphane Bilgileri bölümünden okul adını girin.' : 'İlgili ödünç kayıtlarını kontrol edin.',
          link: b || t ? { to: b ? '/kitaplar' : `/kitaplar?tur=${TYPE_NONE}`, label: 'Kitapları Görüntüle' } : !s.schoolName.trim() ? { to: '/ayarlar', label: 'Ayarlar' } : { to: '/kitaplar?sekme=odunc', label: 'Ödünç Verilen Kitaplar' },
        });
      }
      return ok('Zorunlu bilgileri eksik kayıt bulunmadı.');
    },
  },
  {
    id: 'appFiles',
    title: 'Uygulama Dosyaları',
    category: 'system',
    run: async () => {
      const compiled = __filename.endsWith('.js');
      const required: [string, string][] = [
        ['Arayüz (index.html)', path.join(config.frontendDist, 'index.html')],
        ['MEB logosu', path.join(config.frontendDist, 'logo.png')],
        ['Başarılı işlem sesi', path.join(config.frontendDist, 'sesler', 'basari.wav')],
        ['Hata sesi', path.join(config.frontendDist, 'sesler', 'hata.wav')],
        ['Veritabanı şeması', path.join(BACKEND_DIR, 'prisma', 'schema.prisma')],
        ['Veritabanı güncellemeleri', path.join(BACKEND_DIR, 'prisma', 'migrations')],
      ];
      if (compiled) required.push(['Sunucu dosyaları', path.join(BACKEND_DIR, 'dist', 'index.js')]);
      const missing = required.filter(([, f]) => !fs.existsSync(f)).map(([n]) => n);
      if (!migrationNames().length) missing.push('Veritabanı güncelleme dosyaları (boş)');
      if (missing.length) {
        return fail('Bazı uygulama dosyaları eksik.', {
          affected: missing.length,
          details: missing,
          solution: 'Güncel Setup.exe ile uygulamayı yeniden kurun. Verileriniz korunur.',
        });
      }
      return ok(`Gerekli uygulama dosyaları mevcut (${required.length} öğe).`);
    },
  },
  {
    id: 'dependencies',
    title: 'Çalışma Zamanı Bağımlılıkları',
    category: 'system',
    run: async () => {
      const missing: string[] = [];
      let deps: Record<string, string> = {};
      try {
        deps = JSON.parse(fs.readFileSync(path.join(BACKEND_DIR, 'package.json'), 'utf8')).dependencies || {};
      } catch {
        missing.push('backend/package.json okunamadı');
      }
      for (const name of Object.keys(deps)) {
        if (!fs.existsSync(path.join(BACKEND_DIR, 'node_modules', name, 'package.json'))) missing.push(`Paket: ${name}`);
      }
      const engineDir = path.join(BACKEND_DIR, 'node_modules', '.prisma', 'client');
      let engine = false;
      try {
        engine = fs.readdirSync(engineDir).some((f) => f.endsWith('.node'));
      } catch {
        engine = false;
      }
      if (!engine) missing.push('Prisma veritabanı motoru');
      const fonts = findFonts();
      if (missing.length) {
        return fail('Bazı çalışma zamanı bileşenleri eksik.', {
          affected: missing.length,
          details: missing,
          solution: 'Güncel Setup.exe ile uygulamayı yeniden kurun. Verileriniz korunur.',
        });
      }
      if (!fonts) {
        return warn('Türkçe karakter destekli yazı tipi bulunamadı; PDF çıktılarında karakter sorunları olabilir.', {
          solution: 'Windows yazı tiplerinin (Arial veya Segoe UI) yüklü olduğundan emin olun.',
        });
      }
      return ok(`Node.js ${process.version}, ${Object.keys(deps).length} paket, Prisma motoru ve PDF yazı tipleri hazır.`);
    },
  },
];

export function checkList() {
  return CHECKS.map(({ id, title, category }) => ({ id, title, category }));
}

/** Son çalıştırma sonuçları (yalnızca bellekte; özet kaydı için) */
const lastResults = new Map<string, HealthResult>();

export async function runCheck(id: string): Promise<HealthResult> {
  const def = CHECKS.find((c) => c.id === id);
  if (!def) throw notFound('Kontrol bulunamadı.');
  const t = Date.now();
  let r: Outcome;
  try {
    r = await def.run();
  } catch (e) {
    r = fail(`Kontrol tamamlanamadı (${errText(e)}).`, { solution: 'Uygulamayı yeniden başlatıp kontrolü tekrarlayın. Sorun sürerse tanılama raporu oluşturun.' });
  }
  const result: HealthResult = {
    id: def.id,
    title: def.title,
    category: def.category,
    status: r.status,
    description: r.description,
    affected: r.affected ?? null,
    solution: r.status === 'ok' ? null : (r.solution ?? null),
    link: r.status === 'ok' ? null : (r.link ?? null),
    details: r.details ?? [],
    checkedAt: new Date().toISOString(),
    durationMs: Date.now() - t,
  };
  lastResults.set(id, result);
  return result;
}

export async function runAllChecks() {
  const results: HealthResult[] = [];
  for (const c of CHECKS) results.push(await runCheck(c.id));
  return results;
}

export function overallStatus(results: { status: HealthStatus }[]): HealthStatus {
  if (results.some((r) => r.status === 'error')) return 'error';
  if (results.some((r) => r.status === 'warning')) return 'warning';
  return 'ok';
}

const STATUS_TEXT: Record<HealthStatus, string> = { ok: 'Sağlıklı', warning: 'Uyarı', error: 'Hata' };

function summaryOf(results: HealthResult[]) {
  return {
    overall: overallStatus(results),
    ok: results.filter((r) => r.status === 'ok').length,
    warning: results.filter((r) => r.status === 'warning').length,
    error: results.filter((r) => r.status === 'error').length,
  };
}

/** Arayüzde tüm kontroller bittiğinde çağrılır: sonuç özetini işlem geçmişine yazar (kişisel bilgi içermez) */
export async function finishRun(user: { id: number; username: string }) {
  const fresh = CHECKS.map((c) => lastResults.get(c.id)).filter(
    (r): r is HealthResult => !!r && Date.now() - new Date(r.checkedAt).getTime() < 15 * 60 * 1000,
  );
  if (fresh.length !== CHECKS.length) return { logged: false };
  const s = summaryOf(fresh);
  await logActivity(user.id, 'SYSTEM_CHECK', `Sistem sağlık kontrolü yapıldı: ${STATUS_TEXT[s.overall]} (${s.ok} sağlıklı, ${s.warning} uyarı, ${s.error} hata).`, prisma, {
    username: user.username,
    details: fresh.filter((r) => r.status !== 'ok').map((r) => ({ field: r.title, before: '', after: STATUS_TEXT[r.status] })),
  });
  return { logged: true, ...s };
}

// ---------------------------------------------------------------------------
// Tanılama raporu
// ---------------------------------------------------------------------------
async function databaseStatus() {
  const [pages, pageSize, journal, tables, applied, pending] = await Promise.all([
    prisma.$queryRawUnsafe<{ page_count: bigint | number }[]>('PRAGMA page_count'),
    prisma.$queryRawUnsafe<{ page_size: bigint | number }[]>('PRAGMA page_size'),
    prisma.$queryRawUnsafe<{ journal_mode: string }[]>('PRAGMA journal_mode'),
    prisma.$queryRawUnsafe<{ name: string }[]>("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"),
    appliedMigrationList(),
    pendingMigrations(),
  ]);
  // Yalnızca kayıt SAYILARI; içerik raporlanmaz
  const counts: Record<string, number> = {};
  for (const t of tables) {
    if (!/^[A-Za-z_]+$/.test(t.name)) continue;
    const r = await prisma.$queryRawUnsafe<{ c: bigint | number }[]>(`SELECT COUNT(*) AS c FROM "${t.name}"`);
    counts[t.name] = num(r[0]?.c);
  }
  return {
    type: 'SQLite',
    file: path.basename(config.dbFile),
    size: dbFileSize(),
    pageCount: num(pages[0]?.page_count),
    pageSize: num(pageSize[0]?.page_size),
    journalMode: journal[0]?.journal_mode ?? null,
    appliedMigrations: applied,
    pendingMigrations: pending,
    tableRowCounts: counts,
  };
}

async function backupReport() {
  const s = await getSettings();
  const list = await listBackups();
  const next = nextDueAt(s);
  return {
    autoBackupEnabled: s.backupFrequencyDays > 0,
    frequencyDays: s.backupFrequencyDays,
    keepCount: s.backupKeepCount,
    customLocationSet: !!s.backupLocation,
    lastAutoBackupAt: s.lastAutoBackupAt ? s.lastAutoBackupAt.toISOString() : null,
    nextBackupAt: next ? next.toISOString() : null,
    lastBackupError: s.lastBackupError ? s.lastBackupError.slice(0, 300) : null,
    lastBackupErrorAt: s.lastBackupErrorAt ? s.lastBackupErrorAt.toISOString() : null,
    totalBackups: list.length,
    latest: list.slice(0, 5).map((b) => ({ name: b.name, kind: b.kindLabel, size: b.size, createdAt: b.createdAt.toISOString() })),
  };
}

export async function buildDiagnostics(user: { id: number; username: string }) {
  const results = await runAllChecks();
  const info = await systemInfo();
  const report = {
    report: 'Okul Kütüphane Yönetim Sistemi - Tanılama Raporu',
    generatedAt: new Date().toISOString(),
    privacy: 'Bu rapor öğrenci kişisel bilgisi, şifre, oturum bilgisi, gizli anahtar veya veritabanı içeriği içermez.',
    appVersion: info.version,
    system: {
      os: info.os,
      node: info.node,
      backend: info.backend,
      port: info.port,
      networkAccess: info.networkAccess,
      startedAt: info.startedAt,
      uptime: info.uptimeText,
      memoryRss: process.memoryUsage().rss,
      cpuCount: os.cpus().length,
      totalMemory: os.totalmem(),
      freeDisk: info.freeDisk,
      totalDisk: info.totalDisk,
      dataDir: info.dataDir,
      backupDir: info.backupDir,
      lastUpdateAt: info.lastUpdateAt,
    },
    summary: summaryOf(results),
    checks: results.map(({ id, title, category, status, description, affected, solution, details, durationMs }) => ({
      id,
      title,
      category,
      status,
      description,
      affected,
      solution,
      details,
      durationMs,
    })),
    database: await databaseStatus(),
    backups: await backupReport(),
    recentErrors: recentErrors(),
  };
  await logActivity(user.id, 'SYSTEM_CHECK', `Tanılama raporu oluşturuldu (${STATUS_TEXT[report.summary.overall]}).`, prisma, { username: user.username });
  return report;
}

export type Diagnostics = Awaited<ReturnType<typeof buildDiagnostics>>;

const dt = (iso: string | null) => (iso ? formatDateTime(new Date(iso)) : '—');

export function diagnosticsText(r: Diagnostics) {
  const L: string[] = [];
  const line = (k: string, v: unknown) => L.push(`${k.padEnd(30, ' ')}: ${v ?? '—'}`);
  L.push(r.report, '='.repeat(r.report.length), '');
  line('Rapor tarihi', dt(r.generatedAt));
  line('Uygulama sürümü', r.appVersion);
  L.push('', r.privacy, '');
  L.push('SİSTEM BİLGİLERİ', '----------------');
  line('İşletim sistemi', r.system.os);
  line('Node.js', r.system.node);
  line('Backend', r.system.backend);
  line('Port', r.system.port);
  line('Yerel ağ erişimi', r.system.networkAccess);
  line('Başlatılma', dt(r.system.startedAt));
  line('Çalışma süresi', r.system.uptime);
  line('Bellek kullanımı', formatBytes(r.system.memoryRss));
  line('İşlemci çekirdeği', r.system.cpuCount);
  line('Toplam bellek', formatBytes(r.system.totalMemory));
  line('Boş disk alanı', `${formatBytes(r.system.freeDisk)} / ${formatBytes(r.system.totalDisk)}`);
  line('Veri klasörü', r.system.dataDir);
  line('Yedek klasörü', r.system.backupDir);
  line('Son güncelleme', dt(r.system.lastUpdateAt));
  L.push('');
  L.push('KONTROL SONUÇLARI', '-----------------');
  line('Genel durum', STATUS_TEXT[r.summary.overall]);
  line('Sağlıklı / Uyarı / Hata', `${r.summary.ok} / ${r.summary.warning} / ${r.summary.error}`);
  L.push('');
  for (const c of r.checks) {
    L.push(`[${STATUS_TEXT[c.status as HealthStatus].toUpperCase()}] ${c.title} (${c.category === 'system' ? 'Sistem' : 'Veri'}, ${c.durationMs} ms)`);
    L.push(`    ${c.description}`);
    if (c.affected != null) L.push(`    Etkilenen kayıt sayısı: ${c.affected}`);
    for (const d of c.details) L.push(`    - ${d}`);
    if (c.solution) L.push(`    Önerilen çözüm: ${c.solution}`);
  }
  L.push('');
  L.push('VERİTABANI DURUMU', '-----------------');
  line('Tür', r.database.type);
  line('Dosya', r.database.file);
  line('Boyut', formatBytes(r.database.size));
  line('Sayfa sayısı / boyutu', `${r.database.pageCount} / ${r.database.pageSize} bayt`);
  line('Günlük kipi', r.database.journalMode);
  line('Uygulanan güncellemeler', r.database.appliedMigrations.length);
  for (const m of r.database.appliedMigrations) L.push(`    - ${m}`);
  line('Bekleyen güncellemeler', r.database.pendingMigrations.length ? r.database.pendingMigrations.join(', ') : 'Yok');
  L.push('    Tablo kayıt sayıları:');
  for (const [t, c] of Object.entries(r.database.tableRowCounts)) L.push(`    - ${t}: ${c}`);
  L.push('');
  L.push('YEDEKLEME DURUMU', '----------------');
  line('Otomatik yedekleme', r.backups.autoBackupEnabled ? `Açık (${r.backups.frequencyDays} günde bir)` : 'Kapalı');
  line('Saklanan otomatik yedek', r.backups.keepCount);
  line('Harici konum seçili', r.backups.customLocationSet ? 'Evet' : 'Hayır');
  line('Son otomatik yedek', dt(r.backups.lastAutoBackupAt));
  line('Sonraki yedek', dt(r.backups.nextBackupAt));
  line('Son yedekleme hatası', r.backups.lastBackupError ? `${r.backups.lastBackupError} (${dt(r.backups.lastBackupErrorAt)})` : 'Yok');
  line('Toplam yedek dosyası', r.backups.totalBackups);
  for (const b of r.backups.latest) L.push(`    - ${b.name} (${b.kind}, ${formatBytes(b.size)}, ${dt(b.createdAt)})`);
  L.push('');
  L.push('SON TEKNİK HATALAR', '------------------');
  if (!r.recentErrors.length) L.push('    Uygulama açıldığından beri beklenmeyen hata kaydedilmedi.');
  for (const e of r.recentErrors) L.push(`    ${dt(e.time)}  ${e.method} ${e.path}  ${e.message}`);
  L.push('');
  return L.join('\r\n');
}
