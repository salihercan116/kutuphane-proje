import { Router } from 'express';
import * as c from '../controllers/shelf.controller';
import { wrap } from '../controllers/helpers';
import { requirePermission } from '../middlewares/permission';

/** Raf Yönetimi */
const r = Router();
const canEdit = requirePermission('kitap_duzenleme');
r.get('/', wrap(c.list));
r.post('/', canEdit, wrap(c.create));
r.get('/:id', wrap(c.detail));
r.patch('/:id', canEdit, wrap(c.update));
r.delete('/:id', canEdit, wrap(c.remove));
export default r;
