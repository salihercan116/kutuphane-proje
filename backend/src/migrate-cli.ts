/**
 * Komut satırından veritabanı hazırlama/güncelleme (install.bat kullanır):
 *   node backend/dist/migrate-cli.js
 * Mevcut veritabanı varsa güncellemeden önce backups klasörüne yedek alınır.
 */
import { config } from './config';
import { prisma } from './db';
import { applyPendingMigrations } from './migrate';

applyPendingMigrations()
  .then(async (r) => {
    if (!r.applied.length) console.log('Veritabanı güncel: ' + config.dbFile);
    else {
      if (r.backupFile) console.log('Güncelleme öncesi yedek alındı: ' + r.backupFile);
      console.log('Uygulanan veritabanı güncellemeleri: ' + r.applied.join(', '));
      console.log('Veritabanı hazır: ' + config.dbFile);
    }
    await prisma.$disconnect();
  })
  .catch(async (e) => {
    console.error('HATA: ' + (e instanceof Error ? e.message : String(e)));
    await prisma.$disconnect().catch(() => undefined);
    process.exit(1);
  });
