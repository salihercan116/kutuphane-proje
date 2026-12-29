import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import dotenv from 'dotenv';

// src/ veya dist/ klasöründen proje köküne çık
export const ROOT_DIR = path.resolve(__dirname, '..', '..');

dotenv.config({ path: path.join(ROOT_DIR, 'backend', '.env') });

const dataDir = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT_DIR, 'data');
const backupDir = process.env.BACKUP_DIR ? path.resolve(process.env.BACKUP_DIR) : path.join(ROOT_DIR, 'backups');

fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(backupDir, { recursive: true });

const dbFile = path.join(dataDir, process.env.DB_FILE_NAME || 'kutuphane.db');

// Çalışma zamanında veritabanı yolunu mutlak olarak belirle
process.env.DATABASE_URL = 'file:' + dbFile.replace(/\\/g, '/');

/** Güncellemelerin alınacağı GitHub deposu: "kullanıcı/depo" biçiminde değilse güncelleme kapalıdır */
function updateRepo(): string {
  let repo = process.env.GUNCELLEME_DEPOSU;
  if (!repo) {
    try {
      repo = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'backend', 'package.json'), 'utf8')).guncellemeDeposu;
    } catch {
      /* sürüm dosyası okunamadı */
    }
  }
  return /^[\w.-]+\/[\w.-]+$/.test(repo ?? '') ? repo! : '';
}

const sessionHours = Number(process.env.SESSION_HOURS || 12);

function testMailServer() {
  const [host, port, security] = (process.env.EPOSTA_SUNUCUSU || '').split(':');
  return host ? { host, port: Number(port), security: security === 'tls' ? ('tls' as const) : ('starttls' as const) } : null;
}

export const config = {
  port: Number(process.env.PORT || 3000),
  host: process.env.HOST || '127.0.0.1',
  dataDir,
  backupDir,
  dbFile,
  frontendDist: path.join(ROOT_DIR, 'frontend', 'dist'),
  sessionHours: Number.isFinite(sessionHours) && sessionHours > 0 ? sessionHours : 12,
  sessionCookie: 'kys_oturum',
  /** Depo backend/package.json > guncellemeDeposu alanındadır (sürüm numarasıyla aynı dosya); api yalnızca testlerde değiştirilir */
  update: { repo: updateRepo(), api: process.env.GUNCELLEME_API || 'https://api.github.com' },
  /** Yalnızca testlerde: gönderen adresin sunucusu yerine kullanılır (sunucu:port:güvenlik) */
  mailServer: testMailServer(),
  /** Veri klasörünü tanımlayan kısa özet; gizli bilgi içermez */
  instanceKey: crypto.createHash('sha256').update(dataDir.toLowerCase(), 'utf8').digest('hex').slice(0, 16),
};
