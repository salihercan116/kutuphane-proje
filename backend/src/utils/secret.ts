import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { config } from '../config';

/**
 * Veritabanında saklanan şifreleri (SMTP) AES-256-GCM ile şifreler.
 * Anahtar veri klasöründeki ayrı dosyadadır: veritabanında ve yedeklerde bulunmaz. Yedek başka bir
 * bilgisayara yüklenirse eski şifre çözülemez ve yöneticiden yeniden istenir.
 */
const KEY_FILE = path.join(config.dataDir, 'sifreleme.anahtar');

function readKey(create: boolean): Buffer {
  if (create && !fs.existsSync(KEY_FILE)) fs.writeFileSync(KEY_FILE, crypto.randomBytes(32), { flag: 'wx', mode: 0o600 });
  const key = fs.readFileSync(KEY_FILE);
  if (key.length !== 32) throw new Error('Şifreleme anahtarı geçersiz.');
  return key;
}

export function encryptSecret(text: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', readKey(true), iv);
  const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), data.toString('base64')].join(':');
}

/** Çözülemezse (anahtar yok, değişmiş veya veri bozuk) null döner */
export function decryptSecret(stored: string | null): string | null {
  try {
    const [version, iv, tag, data] = (stored ?? '').split(':');
    if (version !== 'v1') return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', readKey(false), Buffer.from(iv, 'base64'));
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return decipher.update(data, 'base64', 'utf8') + decipher.final('utf8');
  } catch {
    return null;
  }
}
