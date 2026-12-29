import type { Request, Response } from 'express';
import { z } from 'zod';
import { buildPdf, buildPrintData, pdfFileName, PRINT_KINDS } from '../services/print.service';
import { bookFilterSchema } from '../validators/book.validator';
import { logActivity } from '../services/activity.service';
import { sendFile } from './helpers';

const printQuerySchema = bookFilterSchema.extend({
  kind: z.enum(['all', 'shelf', 'available', 'loaned', 'damaged', 'lost', 'meb', 'filtered']).catch('all'),
  orientation: z.enum(['portrait', 'landscape']).catch('portrait'),
});

export async function kinds(_req: Request, res: Response) {
  res.json({ items: PRINT_KINDS });
}

/** Yazdırma önizlemesi için veri */
export async function data(req: Request, res: Response) {
  const q = printQuerySchema.parse(req.query);
  res.json(await buildPrintData(q.kind, q));
}

export async function pdf(req: Request, res: Response) {
  const q = printQuerySchema.parse(req.query);
  const d = await buildPrintData(q.kind, q);
  const buffer = await buildPdf(d, q.orientation);
  await logActivity(req.user!.id, 'REPORT', `PDF envanter listesi oluşturuldu: ${d.subtitle} (${d.total} kitap)`);
  sendFile(res, pdfFileName(q.kind), buffer, 'application/pdf');
}
