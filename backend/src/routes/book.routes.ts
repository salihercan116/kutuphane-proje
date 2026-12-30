import { Router } from 'express';
import * as c from '../controllers/book.controller';
import { wrap } from '../controllers/helpers';
import { requireAdmin } from '../middlewares/auth';
import { requirePermission } from '../middlewares/permission';
import { excelUpload } from '../middlewares/upload';

const r = Router();
const canAdd = requirePermission('kitap_ekleme');
const canEdit = requirePermission('kitap_duzenleme');
// Kitap silme hiçbir yetkiyle personele açılmaz
const canDelete = requireAdmin('Kitap silme işlemini yalnızca yönetici yapabilir.');
// Sabit yollar dinamik parametreli yollardan ÖNCE tanımlanır
r.get('/', wrap(c.list));
r.post('/', canAdd, wrap(c.create));
r.get('/export', wrap(c.exportBooks));
r.get('/shelves', wrap(c.shelves));
r.post('/bulk-shelf', canEdit, wrap(c.bulkShelf));
r.post('/bulk-type', canEdit, wrap(c.bulkType));
r.post('/bulk-condition', canEdit, wrap(c.bulkCondition));
r.post('/bulk-delete', canDelete, wrap(c.bulkRemove));
r.get('/import/template', canAdd, wrap(c.importTemplate));
r.post('/import/preview', canAdd, excelUpload, wrap(c.importPreview));
r.post('/import/confirm', canAdd, wrap(c.importConfirm));
r.get('/barcode/:barcode', wrap(c.byBarcode));
r.get('/:id/history', wrap(c.history));
r.post('/:id/condition', canEdit, wrap(c.changeCondition));
r.get('/:id', wrap(c.get));
r.put('/:id', canEdit, wrap(c.update));
r.delete('/:id', canDelete, wrap(c.remove));
export default r;
