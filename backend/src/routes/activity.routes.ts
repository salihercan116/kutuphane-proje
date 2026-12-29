import { Router } from 'express';
import * as c from '../controllers/activity.controller';
import { wrap } from '../controllers/helpers';
import { requireRole } from '../middlewares/auth';

/**
 * İşlem Geçmişi: yalnızca yetkili (yönetici) kullanıcılar görüntüler.
 * Kayıtları düzenleyen veya silen bir uç bilerek YOKTUR.
 */
const r = Router();
r.use(requireRole('ADMIN'));
r.get('/', wrap(c.list));
r.get('/filters', wrap(c.filters));
r.get('/export', wrap(c.exportExcel));
export default r;
