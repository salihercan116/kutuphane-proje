import type { NextFunction, Request, Response } from 'express';
import { config } from '../config';
import { getSessionUser } from '../services/auth.service';
import type { SessionUser } from '../utils/permissions';

export type AuthUser = SessionUser;

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

/** Oturum zorunlu: geçerli oturum yoksa 401 */
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  try {
    const user = await getSessionUser(req.cookies?.[config.sessionCookie]);
    if (!user) {
      res.status(401).json({ message: 'Bu işlem için giriş yapmanız gerekiyor.' });
      return;
    }
    req.user = user;
    next();
  } catch (e) {
    next(e);
  }
}

/** Yalnızca yönetici: hiçbir personel yetkisi bu denetimi geçemez */
export function requireAdmin(message: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.user?.role !== 'ADMIN') {
      res.status(403).json({ message });
      return;
    }
    next();
  };
}

export function requireRole(...roles: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user || !roles.includes(req.user.role)) {
      res.status(403).json({ message: 'Bu işlem için yetkiniz bulunmuyor.' });
      return;
    }
    next();
  };
}
