import os from 'os';
import { exec } from 'child_process';
import { config } from './config';
import { prisma } from './db';
import { createApp } from './app';
import { getSettings } from './services/settings.service';
import { applyPendingMigrations } from './migrate';
import { recordAppVersion, syncAll } from './services/sync.service';
import { startBackupScheduler, waitForBackupIdle } from './services/backup.service';
import { startMailScheduler } from './services/mailbackup.service';
import { startYearArchiver } from './services/yearlyreport.service';
import { cleanupUpdateFiles } from './services/update.service';

async function main() {
  await prisma.$connect();
  // Yeni sürümle gelen veritabanı değişikliklerini (önce yedek alarak) uygula
  const migration = await applyPendingMigrations();
  if (migration.applied.length) {
    console.log('Veritabanı güncellendi: ' + migration.applied.join(', '));
    if (migration.backupFile) console.log('Güncelleme öncesi yedek: ' + migration.backupFile);
  }
  await prisma.$executeRawUnsafe('PRAGMA foreign_keys = ON');
  await getSettings();
  // Önceki sürümlerden gelen kayıtların arama anahtarlarını ve raf kayıtlarını tamamla (içerik değişmez)
  try {
    const synced = await syncAll();
    if (synced.books || synced.logs) console.log(`Arama dizini güncellendi: ${synced.books} kitap, ${synced.logs} işlem kaydı`);
    if (synced.shelves) console.log(`Raf kayıtları tamamlandı: ${synced.shelves} raf`);
  } catch (e) {
    console.error('Arama dizini güncellenemedi:', e instanceof Error ? e.message : e);
  }
  try {
    await recordAppVersion();
  } catch {
    /* sürüm bilgisi kaydedilemezse uygulama yine açılır */
  }

  const app = createApp();
  const server = app.listen(config.port, config.host, () => {
    console.log('');
    console.log('  Okul Kütüphane Yönetim Sistemi çalışıyor');
    console.log(`  Bu bilgisayardan erişim : http://localhost:${config.port}`);
    if (config.host === '0.0.0.0') {
      const nets = os.networkInterfaces();
      for (const list of Object.values(nets)) {
        for (const n of list || []) {
          if (n.family === 'IPv4' && !n.internal) console.log(`  Yerel ağdan erişim      : http://${n.address}:${config.port}`);
        }
      }
    } else {
      console.log('  Yerel ağ erişimi kapalı (yalnızca bu bilgisayar).');
    }
    if (process.stdout.isTTY) console.log('  Kapatmak için bu pencerede Ctrl+C tuşlarına basın.');
    console.log('');
    if (process.env.OPEN_BROWSER === '1' && process.platform === 'win32') {
      exec(`start "" "http://localhost:${config.port}"`);
    }
    // Otomatik yedekleme: açılıştan kısa süre sonra (kaçırılan yedek varsa) ve ardından saatte bir denetlenir
    startBackupScheduler();
    startMailScheduler();
    startYearArchiver();
    cleanupUpdateFiles();
  });

  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`HATA: ${config.port} portu kullanımda. Uygulama zaten açık olabilir.`);
    } else {
      console.error('Sunucu başlatılamadı:', err.message);
    }
    process.exit(1);
  });

  const shutdown = async () => {
    server.close();
    await waitForBackupIdle();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((e) => {
  console.error('Uygulama başlatılamadı:', e instanceof Error ? e.message : e);
  process.exit(1);
});
