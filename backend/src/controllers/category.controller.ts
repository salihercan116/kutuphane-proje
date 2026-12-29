import type { Request, Response } from 'express';
import * as categories from '../services/category.service';
import { categoryInputSchema } from '../validators/category.validator';
import { idParam } from '../validators/common';

export async function list(_req: Request, res: Response) {
  res.json(await categories.listCategories());
}

export async function create(req: Request, res: Response) {
  const category = await categories.createCategory(categoryInputSchema.parse(req.body), req.user!);
  res.status(201).json({ category, message: `${category.name} kategorisi oluşturuldu.` });
}

export async function update(req: Request, res: Response) {
  const category = await categories.updateCategory(idParam.parse(req.params.id), categoryInputSchema.parse(req.body), req.user!);
  res.json({ category, message: `${category.name} kategorisi kaydedildi.` });
}

export async function remove(req: Request, res: Response) {
  res.json(await categories.deleteCategory(idParam.parse(req.params.id), req.user!));
}
