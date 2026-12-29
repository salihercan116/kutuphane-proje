// Otomatik yedekleme zamanlaması ve saklama sınırı: tarih simülasyonu testi
// Çalıştırma (backend klasöründe, derlemeden sonra): node tests/yedek-simulasyon.mjs
//
// Gerçek veritabanına DOKUNMAZ: geçici bir klasörde yeni bir test veritabanı oluşturur ve
// zamanlayıcının saatlik denetimini (runAutoBackupIfDue) simüle edilen tarihlerle çağırır.
// Uygulama yalnızca okul saatlerinde (08:00-17:00) açık kabul edilir; tatillerde hiç açılmaz.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const BACKEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kys-yedek-sim-'));
process.env.DATA_DIR = path.join(TMP, 'data');
process.env.BACKUP_DIR = path.join(TMP, 'backups');
process.env.DB_FILE_NAME = 'kutuphane.db';
delete process.env.DATABASE_URL;

const require = createRequire(import.meta.url);
const { config } = require(path.join(BACKEND, 'dist', 'config.js'));
const { prisma } = require(path.join(BACKEND, 'dist', 'db.js'));
const { applyPendingMigrations } = require(path.join(BACKEND, 'dist', 'migrate.js'));
const backup = require(path.join(BACKEND, 'dist', 'services', 'backup.service.js'));

if (!config.dbFile.startsWith(TMP)) throw new Error('Güvenlik: test veritabanı geçici klasörde değil: ' + config.dbFile);

const DAY = 86400000;
const HOUR = 3600000;
let passed = 0;
let failed = 0;
const results = [];
function test(name, fn) {
  try {
    const extra = fn();
    passed++;
    results.push(`GEÇTİ  ${name}${extra ? ' — ' + extra : ''}`);
  } catch (e) {
    failed++;
    results.push(`KALDI  ${name} — ${e.message}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m);
};

const B = config.backupDir;
const autoFiles = () =>
  fs
    .readdirSync(B)
    .filter((f) => backup.AUTO_RE.test(f))
    .sort();
const allFiles = () => fs.readdirSync(B).sort();
/** Yerel tarih (YYYY-AA-GG); toISOString UTC'ye çevirdiği için gece yarısı bir önceki güne kayar */
const fmt = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const setSettings = (data) => prisma.setting.update({ where: { id: 1 }, data });

/** Her otomatik yedek olayı: tarih, dosya, silinenler, sonrası otomatik yedek sayısı */
const events = [];
const ticks = { count: 0 };

/** Uygulama [from, to) aralığında her gün 08:00-17:00 açık; saatlik denetim yapılır. closed: kapalı gün aralıkları */
async function simulate(from, days, closed = []) {
  for (let d = 0; d < days; d++) {
    const day = new Date(from.getTime() + d * DAY);
    if (closed.some(([a, b]) => d >= a && d < b)) continue;
    for (let h = 8; h <= 17; h++) {
      const now = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, 0, 0);
      ticks.count++;
      const r = await backup.runAutoBackupIfDue(now);
      if (r.ran) events.push({ at: now, file: path.basename(r.file), removed: r.removed, count: autoFiles().length });
      else if (r.reason === 'error') throw new Error('Yedekleme hatası: ' + r.error);
    }
  }
}

async function main() {
  await applyPendingMigrations({ backup: false });
  await prisma.user.create({ data: { username: 'simulasyon', passwordHash: 'yalnizca-test', role: 'ADMIN' } });
  const s0 = await prisma.setting.upsert({ where: { id: 1 }, update: {}, create: { id: 1 } });
  for (let i = 1; i <= 5; i++) await prisma.book.create({ data: { name: `Simülasyon Kitabı ${i}`, author: 'Yazar', barcode: `SIM${i}`, searchKey: `simulasyon kitabi ${i}`, authorKey: 'yazar' } });

  test('Varsayılan ayarlar: 15 günde bir, en fazla 12 otomatik yedek', () => {
    assert(s0.backupFrequencyDays === 15, 'sıklık ' + s0.backupFrequencyDays);
    assert(s0.backupKeepCount === 12, 'saklama ' + s0.backupKeepCount);
  });

  // Sınıra dahil olmaması gereken yedekler: manuel, güncelleme öncesi, migration öncesi, geri yükleme öncesi
  const manual = await backup.createManualBackup(1);
  const protectedFiles = [manual.name, 'guncelleme_oncesi_20261201_100000.db', 'migration_oncesi_2026-12-01_10-00-00.db', 'geri_yukleme_oncesi_guvenlik_2026-12-01_10-00-00.db'];
  for (const f of protectedFiles.slice(1)) fs.copyFileSync(config.dbFile, path.join(B, f));
  for (const f of protectedFiles) {
    const t = new Date(2025, 0, 1);
    fs.utimesSync(path.join(B, f), t, t);
  }

  // --- Aşama 1: 15 günde bir, 400 gün; 120-180. günler arası (60 gün) yaz tatili: uygulama hiç açılmaz
  const start = new Date(2027, 0, 4); // 4 Ocak 2027
  await setSettings({ lastAutoBackupAt: null });
  await simulate(start, 400, [[120, 180]]);
  const phase1 = [...events];

  test('15 günde bir: art arda iki otomatik yedek arasında en az 15 gün var', () => {
    for (let i = 1; i < phase1.length; i++) {
      const gap = (phase1[i].at - phase1[i - 1].at) / DAY;
      assert(gap >= 15, `${fmt(phase1[i - 1].at)} → ${fmt(phase1[i].at)} arası ${gap.toFixed(2)} gün`);
    }
    return `${phase1.length} otomatik yedek, ${ticks.count} saatlik denetim`;
  });

  test('15 günde bir: süre dolduğu gün tam olarak bir yedek alınır (aynı gün ikinci yedek yok)', () => {
    const days = phase1.map((e) => fmt(e.at));
    assert(new Set(days).size === days.length, 'aynı günde birden fazla yedek');
    // Tatil dışında her aralık 15 gündür (saat 08:00 denetiminde)
    const normal = phase1.slice(1).filter((e, i) => {
      const gap = Math.round((e.at - phase1[i].at) / DAY);
      return gap !== 15;
    });
    assert(normal.length === 1, 'beklenmeyen aralıklar: ' + normal.map((e) => fmt(e.at)).join(','));
  });

  test('Kaçırılan yedek: 60 günlük tatilden sonraki ilk açılışta yalnızca bir yedek alınır', () => {
    const reopen = new Date(start.getTime() + 180 * DAY);
    const after = phase1.filter((e) => e.at >= reopen);
    const firstDay = after.filter((e) => fmt(e.at) === fmt(reopen));
    assert(firstDay.length === 1, 'tatil dönüşü ilk gün yedek sayısı ' + firstDay.length);
    assert(firstDay[0].at.getHours() === 8, 'ilk denetimde alınmadı: ' + firstDay[0].at.toISOString());
    assert((after[1].at - after[0].at) / DAY >= 15, 'tatil sonrası ikinci yedek 15 günden önce alındı');
    const holiday = phase1.filter((e) => e.at >= new Date(start.getTime() + 120 * DAY) && e.at < reopen);
    assert(holiday.length === 0, 'tatilde yedek alındı');
    return `tatil dönüşü: ${fmt(firstDay[0].at)} 08:00`;
  });

  test('12 adet sınırı: 15 gün içinde 12 yedek oluşmaz, otomatik yedek sayısı hiçbir zaman 12yi aşmaz', () => {
    assert(phase1.every((e) => e.count <= 12), 'sayı aşıldı: ' + phase1.map((e) => e.count).join(','));
    const in15 = phase1.filter((e) => e.at - phase1[0].at < 15 * DAY).length;
    assert(in15 === 1, 'ilk 15 günde ' + in15 + ' yedek');
    assert(autoFiles().length === 12, 'kalan otomatik yedek ' + autoFiles().length);
  });

  test('13. otomatik yedek doğrulanınca yalnızca en eski otomatik yedek silinir', () => {
    const e13 = phase1[12];
    assert(e13, '13. yedek oluşmadı');
    assert(phase1.slice(0, 12).every((e) => e.removed.length === 0), '12. yedeğe kadar silme yapıldı');
    assert(e13.removed.length === 1 && e13.removed[0] === phase1[0].file, `silinen: ${e13.removed.join(',')} beklenen: ${phase1[0].file}`);
    assert(phase1.slice(13).every((e, i) => e.removed.length === 1 && e.removed[0] === phase1[i + 1].file), 'sonraki silmeler en eski yedeği seçmedi');
    const expected = phase1.slice(-12).map((e) => e.file).sort();
    assert(JSON.stringify(autoFiles()) === JSON.stringify(expected), 'kalan yedekler son 12 yedek değil');
    return `silinen ilk yedek: ${e13.removed[0]}`;
  });

  test('Manuel, güncelleme öncesi ve geri yükleme öncesi yedekler sınıra dahil edilmez ve silinmez', () => {
    const files = allFiles();
    for (const f of protectedFiles) assert(files.includes(f), f + ' silindi');
  });

  // Son yedeği gerçekten aç ve doğrula (bütünlük + SHA-256)
  {
    const last = phase1[phase1.length - 1].file;
    try {
      const { db, manifest } = await backup.extractBackup(fs.readFileSync(path.join(B, last)));
      const tmp = path.join(TMP, 'kontrol.db');
      fs.writeFileSync(tmp, db);
      await backup.validateDbFile(tmp);
      test('Son otomatik yedek bütünlük ve SHA-256 doğrulamasından geçer', () => {
        assert(manifest.kind === 'auto' && manifest.counts.books === 5, 'manifest ' + JSON.stringify(manifest.counts));
      });
    } catch (e) {
      test('Son otomatik yedek bütünlük ve SHA-256 doğrulamasından geçer', () => {
        throw e;
      });
    }
  }

  // --- Aşama 2: 30 günde bir, 365 gün
  await setSettings({ backupFrequencyDays: 30 });
  const p2Start = new Date(start.getTime() + 400 * DAY);
  const before2 = events.length;
  await simulate(p2Start, 365);
  const phase2 = events.slice(before2);
  test('30 günde bir: art arda iki otomatik yedek arasında en az 30 gün var', () => {
    const all = [phase1[phase1.length - 1], ...phase2];
    for (let i = 1; i < all.length; i++) {
      const gap = (all[i].at - all[i - 1].at) / DAY;
      assert(gap >= 30, `${fmt(all[i - 1].at)} → ${fmt(all[i].at)} arası ${gap.toFixed(2)} gün`);
    }
    assert(phase2.length >= 11 && phase2.length <= 13, '365 günde ' + phase2.length + ' yedek');
    assert(autoFiles().length === 12, 'otomatik yedek sayısı ' + autoFiles().length);
    return `${phase2.length} otomatik yedek`;
  });

  // --- Aşama 3: Kapalı, 120 gün
  await setSettings({ backupFrequencyDays: 0 });
  const before3 = events.length;
  const filesBefore3 = autoFiles();
  await simulate(new Date(p2Start.getTime() + 365 * DAY), 120);
  test('Kapalı: 120 gün boyunca otomatik yedek alınmaz ve mevcut yedekler silinmez', () => {
    assert(events.length === before3, 'kapalıyken yedek alındı');
    assert(JSON.stringify(autoFiles()) === JSON.stringify(filesBefore3), 'yedekler değişti');
  });

  // --- Aşama 4: Saklama sınırı 5'e düşürülür; bir sonraki otomatik yedekte en eski yedekler silinir
  await setSettings({ backupFrequencyDays: 15, backupKeepCount: 5 });
  const p4Start = new Date(p2Start.getTime() + 485 * DAY);
  const before4 = events.length;
  const old4 = autoFiles();
  await simulate(p4Start, 1);
  test('Saklama sınırı 5 yapıldığında sonraki yedekte en yeni 5 otomatik yedek kalır', () => {
    const e = events.slice(before4);
    assert(e.length === 1, 'yedek sayısı ' + e.length);
    const left = autoFiles();
    assert(left.length === 5 && left.includes(e[0].file), 'kalan ' + left.join(','));
    const newestOld = [...old4].sort().slice(-4);
    assert(newestOld.every((f) => left.includes(f)), 'en yeni eski yedekler korunmadı');
    for (const f of protectedFiles) assert(allFiles().includes(f), f + ' silindi');
  });

  // --- Aşama 5: Bilgisayar saati geri alınmış (son yedek tarihi ileride)
  const before5 = events.length;
  await simulate(new Date(2026, 5, 1), 20);
  test('Saat geri alınırsa yedekleme durmaz; tek yedek alınır ve yeni yedek silinmez', () => {
    const e = events.slice(before5);
    assert(e.length >= 1 && e.length <= 2, 'yedek sayısı ' + e.length);
    assert(fmt(e[0].at) === '2026-06-01', 'ilk gün alınmadı');
    if (e[1]) assert((e[1].at - e[0].at) / DAY >= 15, 'ikinci yedek erken');
    const left = autoFiles();
    // Yeni alınan yedek (dosya tarihi diğerlerinden eski görünse de) saklama sınırında silinmez
    assert(left.includes(e[e.length - 1].file), 'yeni yedek silindi');
    assert(e.every((x) => x.removed.every((f) => f !== x.file)), 'yeni yedek kendi saklama işleminde silindi');
    assert(left.length === 5, 'sınır: ' + left.length);
  });

  // --- Aşama 6: Yedek yazılamazsa (izin hatası) eski yedekler silinmez, son başarılı tarih değişmez
  const sBefore6 = await prisma.setting.findUnique({ where: { id: 1 } });
  const files6 = autoFiles();
  let r6;
  if (process.platform === 'win32') {
    execSync(`icacls "${B}" /deny "${process.env.USERNAME}:(WD)"`, { stdio: 'ignore' });
    try {
      r6 = await backup.runAutoBackupIfDue(new Date(sBefore6.lastAutoBackupAt.getTime() + 16 * DAY));
    } finally {
      execSync(`icacls "${B}" /remove:d "${process.env.USERNAME}"`, { stdio: 'ignore' });
    }
    const sAfter6 = await prisma.setting.findUnique({ where: { id: 1 } });
    test('Yedek başarısız olursa eski otomatik yedekler silinmez ve son başarılı yedek tarihi değişmez', () => {
      assert(r6.ran === false && r6.reason === 'error', 'yedek başarısız olmadı: ' + JSON.stringify(r6));
      assert(JSON.stringify(autoFiles()) === JSON.stringify(files6), 'yedekler değişti');
      assert(sAfter6.lastAutoBackupAt.getTime() === sBefore6.lastAutoBackupAt.getTime(), 'son yedek tarihi değişti');
      assert(sAfter6.lastBackupError, 'hata kaydedilmedi');
    });
  }

  const st = await backup.backupStatus();
  test('Durum bilgisi: mevcut otomatik yedek sayısı ve toplam yedek boyutu', () => {
    assert(st.autoCount === autoFiles().length, 'autoCount ' + st.autoCount);
    const total = allFiles().filter((f) => !f.startsWith('_')).reduce((t, f) => t + fs.statSync(path.join(B, f)).size, 0);
    assert(st.totalSize === total && st.totalSize > st.autoSize && st.autoSize > 0, `boyut ${st.totalSize}/${total}`);
    assert(st.lastSuccessfulBackupAt && st.keepCount === 5, 'son başarılı yedek');
    return `otomatik ${st.autoCount}, toplam ${st.totalCount} yedek, ${st.totalSize} bayt`;
  });

  await prisma.$disconnect();
}

try {
  await main();
} catch (e) {
  failed++;
  results.push('KALDI  Simülasyon çalıştırılamadı — ' + (e.stack || e.message));
}
console.log(results.join('\n'));
console.log(`\nSONUÇ: ${passed} geçti, ${failed} kaldı (${ticks.count} saatlik denetim simüle edildi)`);
try {
  fs.rmSync(TMP, { recursive: true, force: true });
} catch {
  /* geçici klasör sonra temizlenebilir */
}
process.exit(failed ? 1 : 0);
