import { Router } from 'express';
import * as c from '../controllers/inventory.controller';
import { wrap } from '../controllers/helpers';

const r = Router();
r.get('/', wrap(c.list));
r.post('/', wrap(c.start));
r.get('/:id', wrap(c.get));
r.get('/:id/items', wrap(c.items));
r.get('/:id/export', wrap(c.exportExcel));
r.post('/:id/scan', wrap(c.scan));
r.post('/:id/pause', wrap(c.pause));
r.post('/:id/resume', wrap(c.resume));
r.post('/:id/complete', wrap(c.complete));
r.post('/:id/mark-lost', wrap(c.markLost));
export default r;
