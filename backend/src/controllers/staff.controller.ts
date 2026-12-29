import type { Request, Response } from 'express';
import * as staff from '../services/staff.service';
import { staffCreateSchema, staffUpdateSchema } from '../validators/staff.validator';
import { idParam } from '../validators/common';

export async function list(_req: Request, res: Response) {
  res.json({ items: await staff.listStaff() });
}

export async function create(req: Request, res: Response) {
  const user = await staff.createStaff(staffCreateSchema.parse(req.body), req.user!.id);
  res.status(201).json({ user, message: 'Personel hesabı oluşturuldu.' });
}

export async function update(req: Request, res: Response) {
  const user = await staff.updateStaff(idParam.parse(req.params.id), staffUpdateSchema.parse(req.body), req.user!.id);
  res.json({ user, message: 'Personel hesabı güncellendi.' });
}

export async function remove(req: Request, res: Response) {
  await staff.deleteStaff(idParam.parse(req.params.id), req.user!.id);
  res.json({ message: 'Personel hesabı silindi.' });
}
