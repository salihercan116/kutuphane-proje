import type { Request, Response } from 'express';
import * as loans from '../services/loan.service';
import {
  loanBulkCreateSchema,
  loanCreateSchema,
  loanExtendSchema,
  loanListQuerySchema,
  loanReturnSchema,
  loanUpdateSchema,
} from '../validators/loan.validator';
import { barcodeSchema, idParam } from '../validators/common';
import { formatDate } from '../utils/dates';

export async function list(req: Request, res: Response) {
  res.json(await loans.listLoans(loanListQuerySchema.parse(req.query)));
}

export async function overdue(_req: Request, res: Response) {
  res.json({ items: await loans.listOverdue() });
}

export async function byBarcode(req: Request, res: Response) {
  res.json(await loans.getActiveLoanByBarcode(barcodeSchema.parse(req.params.barcode)));
}

export async function get(req: Request, res: Response) {
  res.json(await loans.getLoan(idParam.parse(req.params.id)));
}

export async function create(req: Request, res: Response) {
  const loan = await loans.createLoan(loanCreateSchema.parse(req.body), req.user!.id);
  res.status(201).json({ loan, message: 'Kitap başarıyla ödünç verildi.' });
}

/** Çoklu (veya tek) kitap verme: tümü ya da hiçbiri */
export async function createBulk(req: Request, res: Response) {
  const items = await loans.createBulkLoan(loanBulkCreateSchema.parse(req.body), req.user!.id);
  res.status(201).json({
    loans: items,
    message: items.length === 1 ? 'Kitap başarıyla ödünç verildi.' : `${items.length} kitap başarıyla ödünç verildi.`,
  });
}

export async function extend(req: Request, res: Response) {
  const loan = await loans.extendLoan(idParam.parse(req.params.id), loanExtendSchema.parse(req.body), req.user!);
  res.json({ loan, message: `İade süresi uzatıldı. Yeni iade tarihi: ${formatDate(new Date(loan.dueDate))}` });
}

export async function returnBook(req: Request, res: Response) {
  const loan = await loans.returnLoan(loanReturnSchema.parse(req.body), req.user!.id);
  const shelf = loan.book.shelfNumber;
  res.json({
    loan,
    message: shelf
      ? `Kitap başarıyla iade alındı. Kitabı ${shelf} numaralı rafa yerleştiriniz.`
      : 'Kitap başarıyla iade alındı. Bu kitabın raf numarası kayıtlı değil.',
  });
}

export async function update(req: Request, res: Response) {
  const loan = await loans.updateLoan(idParam.parse(req.params.id), loanUpdateSchema.parse(req.body), req.user!.id);
  res.json({ loan, message: 'Ödünç bilgileri güncellendi.' });
}
