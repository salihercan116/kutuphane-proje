import { Router } from 'express';
import { wrap } from '../controllers/helpers';
import { startUpdate, updateStatus } from '../services/update.service';

/** Uygulama güncellemesi; tamamı yalnızca yöneticiye açıktır (bkz. app.ts) */
const r = Router();
r.get('/', wrap(async (_req, res) => res.json(await updateStatus(false))));
r.post('/check', wrap(async (_req, res) => res.json(await updateStatus(true))));
r.post('/install', wrap(async (req, res) => res.status(202).json(await startUpdate(req.user!.id, req.socket.remoteAddress))));
export default r;
