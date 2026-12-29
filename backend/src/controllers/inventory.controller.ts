import type { Request, Response } from 'express';
import * as inv from '../services/inventory.service';
import { idParam } from '../validators/common';
import { itemsQuerySchema, markLostSchema, scanSchema, startCountSchema } from '../validators/inventory.validator';
import { logActivity } from '../services/activity.service';
import { sendExcel } from './helpers';

export async function list(_req: Request, res: Response) {
  res.json(await inv.listCounts());
}

export async function start(req: Request, res: Response) {
  const input = startCountSchema.parse(req.body);
  const detail = await inv.startCount({ scope: input.scope, shelfNumber: input.shelfNumber }, req.user!);
  res.status(201).json({ ...detail, message: `Sayım başlatıldı: ${detail.count.scopeLabel}, ${detail.stats.expected} kitap.` });
}

export async function get(req: Request, res: Response) {
  res.json(await inv.getCountDetail(idParam.parse(req.params.id)));
}

export async function items(req: Request, res: Response) {
  res.json(await inv.listItems(idParam.parse(req.params.id), itemsQuerySchema.parse(req.query)));
}

export async function scan(req: Request, res: Response) {
  const input = scanSchema.parse(req.body);
  res.json(await inv.scanBook(idParam.parse(req.params.id), { barcode: input.barcode, shelf: input.shelf }));
}

export async function pause(req: Request, res: Response) {
  res.json({ ...(await inv.setPaused(idParam.parse(req.params.id), true, req.user!)), message: 'Sayım duraklatıldı. Okutulan kitaplar kaydedildi.' });
}

export async function resume(req: Request, res: Response) {
  res.json({ ...(await inv.setPaused(idParam.parse(req.params.id), false, req.user!)), message: 'Sayıma devam ediliyor.' });
}

export async function complete(req: Request, res: Response) {
  res.json({ ...(await inv.completeCount(idParam.parse(req.params.id), req.user!)), message: 'Sayım tamamlandı.' });
}

export async function markLost(req: Request, res: Response) {
  const { itemIds } = markLostSchema.parse(req.body);
  const r = await inv.markLost(idParam.parse(req.params.id), itemIds, req.user!);
  res.json({ ...r, message: `${r.marked} kitap kayıp olarak işaretlendi.` });
}

export async function exportExcel(req: Request, res: Response) {
  const id = idParam.parse(req.params.id);
  const r = await inv.exportCount(id);
  await logActivity(req.user!.id, 'REPORT', `Kitap sayımı sonucu indirildi (#${id})`);
  sendExcel(res, r.filename, r.buffer);
}
