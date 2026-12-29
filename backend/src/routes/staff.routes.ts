import { Router } from 'express';
import * as c from '../controllers/staff.controller';
import { wrap } from '../controllers/helpers';
import { requireRole } from '../middlewares/auth';

const r = Router();

// Hesap yönetiminin tamamı yalnızca yöneticiye açıktır
r.use(requireRole('ADMIN'));

r.get('/', wrap(c.list));
r.post('/', wrap(c.create));
r.patch('/:id', wrap(c.update));
r.delete('/:id', wrap(c.remove));

export default r;
