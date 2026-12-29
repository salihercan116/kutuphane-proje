import { Router } from 'express';
import * as c from '../controllers/auth.controller';
import { wrap } from '../controllers/helpers';
import { requireAuth } from '../middlewares/auth';

const r = Router();
r.get('/status', wrap(c.status));
r.post('/setup', wrap(c.setup));
r.post('/login', wrap(c.login));
r.post('/logout', wrap(c.logout));
r.get('/me', requireAuth, wrap(c.me));
export default r;
