import type { NextFunction, Request, Response } from 'express';
import { isRestoring } from '../services/backup.service';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF koruması:
 * 1) Oturum çerezi SameSite=Strict olarak ayarlanır.
 * 2) Durum değiştiren isteklerde özel başlık zorunludur (başka siteler bu başlığı CORS izni olmadan gönderemez).
 * 3) Origin başlığı varsa sunucu adresiyle eşleşmelidir.
 */
export function csrfProtection(req: Request, res: Response, next: NextFunction) {
  if (SAFE_METHODS.has(req.method)) return next();
  if (req.get('X-Requested-With') !== 'XMLHttpRequest') {
    res.status(403).json({ message: 'Geçersiz istek (güvenlik doğrulaması başarısız).' });
    return;
  }
  const origin = req.get('Origin');
  if (origin) {
    try {
      if (new URL(origin).host !== req.get('Host')) {
        res.status(403).json({ message: 'Geçersiz istek kaynağı.' });
        return;
      }
    } catch {
      res.status(403).json({ message: 'Geçersiz istek kaynağı.' });
      return;
    }
  }
  next();
}

/** Geri yükleme sırasında veritabanı isteklerini beklet */
export function restoreGuard(_req: Request, res: Response, next: NextFunction) {
  if (isRestoring()) {
    res.status(503).json({ message: 'Veritabanı geri yükleniyor. Lütfen birkaç saniye sonra tekrar deneyin.' });
    return;
  }
  next();
}

export function noStore(_req: Request, res: Response, next: NextFunction) {
  res.set('Cache-Control', 'no-store');
  next();
}
