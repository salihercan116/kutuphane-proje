import type { Request, Response } from 'express';
import * as types from '../services/type.service';
import { typeInputSchema } from '../validators/type.validator';
import { idParam } from '../validators/common';

export async function list(_req: Request, res: Response) {
  res.json(await types.listTypes());
}

export async function create(req: Request, res: Response) {
  const type = await types.createType(typeInputSchema.parse(req.body).name, req.user!);
  res.status(201).json({ type, message: `${type.name} türü eklendi.` });
}

export async function update(req: Request, res: Response) {
  const type = await types.updateType(idParam.parse(req.params.id), typeInputSchema.parse(req.body).name, req.user!);
  res.json({ type, message: `${type.name} türü kaydedildi.` });
}

export async function remove(req: Request, res: Response) {
  res.json(await types.deleteType(idParam.parse(req.params.id), req.user!));
}
