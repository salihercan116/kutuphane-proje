import { Router } from 'express';
import * as c from '../controllers/book.controller';
import { wrap } from '../controllers/helpers';

/**
 * Geri Dönüşüm Kutusu: silinen kitaplar (otomatik kalıcı silme YOKTUR).
 * Silme işleminin parçasıdır; tamamı yalnızca yöneticiye açıktır (bkz. app.ts).
 */
const r = Router();
r.get('/', wrap(c.recycleList));
r.post('/restore', wrap(c.recycleRestore));
// Kalıcı silme ikinci onayla yapılır
r.delete('/:id', wrap(c.recyclePurge));
export default r;
