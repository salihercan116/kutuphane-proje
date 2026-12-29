import type { Request, Response } from 'express';
import * as shelves from '../services/shelf.service';
import { shelfCreateSchema, shelfUpdateSchema } from '../validators/shelf.validator';
import { idParam } from '../validators/common';

export async function list(_req: Request, res: Response) {
  res.json(await shelves.listShelfCards());
}

/** :id sayısal raf kimliği veya "none" (Raf Belirtilmemiş kitaplar) */
export async function detail(req: Request, res: Response) {
  res.json(await shelves.shelfDetail(req.params.id === 'none' ? 'none' : idParam.parse(req.params.id)));
}

export async function create(req: Request, res: Response) {
  const input = shelfCreateSchema.parse(req.body);
  const shelf = await shelves.createShelf({ number: input.number as string, description: input.description ?? null }, req.user!);
  res.status(201).json({ shelf, message: `${shelf.number} numaralı raf oluşturuldu.` });
}

export async function update(req: Request, res: Response) {
  const input = shelfUpdateSchema.parse(req.body);
  const r = await shelves.updateShelf(idParam.parse(req.params.id), { number: input.number ?? undefined, description: input.description }, req.user!);
  res.json({
    ...r,
    message: r.movedBooks ? `Raf bilgileri güncellendi. ${r.movedBooks} kitabın raf numarası ${r.shelf.number} olarak değiştirildi.` : 'Raf bilgileri güncellendi.',
  });
}

export async function remove(req: Request, res: Response) {
  res.json(await shelves.deleteShelf(idParam.parse(req.params.id), req.user!));
}
