// Kurulum ve güncelleme sırasında Setup.exe tarafından paketlenmiş Node.js ile çalıştırılır.
// Veri klasörlerini oluşturur ve bekleyen veritabanı güncellemelerini (Prisma migration) uygular.
// Mevcut veritabanının üzerine asla boş veritabanı yazmaz: migrate deploy yalnızca eksik migration'ları uygular.
//
// Kullanım: node veritabani-hazirla.js "<veri kök klasörü>"
'use strict';
const path = require('path');
const fs = require('fs');
const { spawnSync } = require('child_process');

const dataRoot = path.resolve(process.argv[2] || path.join(process.env.ProgramData || 'C:\\ProgramData', 'KutuphaneUygulamasi'));
for (const d of ['data', 'backups', 'logs', 'uploads', 'config']) fs.mkdirSync(path.join(dataRoot, d), { recursive: true });

const logFile = path.join(dataRoot, 'logs', 'kurulum.log');
const log = (msg) => fs.appendFileSync(logFile, `[${new Date().toLocaleString('tr-TR')}] ${msg}\n`, 'utf8');

const backendDir = path.resolve(__dirname, '..', 'backend');
const dbFile = path.join(dataRoot, 'data', 'kutuphane.db');
const cli = path.join(backendDir, 'node_modules', 'prisma', 'build', 'index.js');
const schema = path.join(backendDir, 'prisma', 'schema.prisma');

log(`Veritabanı hazırlanıyor: ${dbFile} (${fs.existsSync(dbFile) ? 'mevcut veritabanı korunuyor' : 'yeni veritabanı oluşturulacak'})`);

const r = spawnSync(process.execPath, [cli, 'migrate', 'deploy', '--schema', schema], {
  cwd: backendDir,
  encoding: 'utf8',
  windowsHide: true,
  env: {
    ...process.env,
    DATABASE_URL: 'file:' + dbFile.replace(/\\/g, '/'),
    CHECKPOINT_DISABLE: '1',
    PRISMA_HIDE_UPDATE_MESSAGE: '1',
    NO_COLOR: '1',
  },
});

if (r.stdout) log(r.stdout.trim());
if (r.stderr) log(r.stderr.trim());
if (r.error) log('HATA: ' + r.error.message);
log(r.status === 0 ? 'Veritabanı hazır.' : `Veritabanı hazırlanamadı (çıkış kodu ${r.status}).`);
process.exit(r.status === 0 ? 0 : 1);
