import { Router } from 'express';
import * as c from '../controllers/type.controller';
import { wrap } from '../controllers/helpers';
import { requirePermission } from '../middlewares/permission';

/** Kitap türleri: listeyi herkes okur, raflar gibi Kitap Düzenleme yetkisiyle değiştirilir */
const r = Router();
const canEdit = requirePermission('kitap_duzenleme');
r.get('/', wrap(c.list));
r.post('/', canEdit, wrap(c.create));
r.put('/:id', canEdit, wrap(c.update));
r.delete('/:id', canEdit, wrap(c.remove));
export default r;
