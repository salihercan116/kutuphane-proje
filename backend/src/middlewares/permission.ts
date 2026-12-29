import type { Request, Response, NextFunction } from 'express';
import { hasPermission, PERMISSION_LABELS } from '../utils/permissions';
import type { Permission } from '../utils/permissions';

/**
 * İşlem çalışmadan önce izin denetler; izin yoksa 403 döner ve işlem hiç başlamaz.
 * Birden fazla izin verilirse herhangi biri yeterlidir. requireAuth'tan SONRA kullanılır.
 */
export function requirePermission(...anyOf: [Permission, ...Permission[]]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (hasPermission(req.user, ...anyOf)) {
      next();
      return;
    }
    const needed = anyOf.map((p) => `"${PERMISSION_LABELS[p]}"`).join(' veya ');
    res.status(403).json({ message: `Bu işlem için yetkiniz bulunmuyor. Gereken yetki: ${needed}.` });
  };
}
