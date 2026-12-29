import { Router } from 'express';
import * as c from '../controllers/loan.controller';
import { wrap } from '../controllers/helpers';
import { requirePermission } from '../middlewares/permission';

const r = Router();
const canLend = requirePermission('kitap_verme');
const canReturn = requirePermission('kitap_alma');
const canEditStudent = requirePermission('uye_yonetimi');
/** Ödünç kayıtları öğrenci bilgisi içerir: üç yetkiden en az biri gerekir */
const canView = requirePermission('kitap_verme', 'kitap_alma', 'uye_yonetimi');

r.get('/', canView, wrap(c.list));
r.post('/', canLend, wrap(c.create));
r.post('/bulk', canLend, wrap(c.createBulk));
r.get('/overdue', canView, wrap(c.overdue));
r.post('/return', canReturn, wrap(c.returnBook));
r.get('/barcode/:barcode', canView, wrap(c.byBarcode));
r.post('/:id/extend', canLend, wrap(c.extend));
r.get('/:id', canView, wrap(c.get));
r.patch('/:id', canEditStudent, wrap(c.update));
export default r;
