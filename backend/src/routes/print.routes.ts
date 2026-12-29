import { Router } from 'express';
import * as c from '../controllers/print.controller';
import { wrap } from '../controllers/helpers';

/** Yazdırılabilir envanter listeleri (öğrenci bilgisi içermez) */
const r = Router();
r.get('/kinds', wrap(c.kinds));
r.get('/books', wrap(c.data));
r.get('/books.pdf', wrap(c.pdf));
export default r;
