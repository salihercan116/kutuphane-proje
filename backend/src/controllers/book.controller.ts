import type { Request, Response } from 'express';
import * as books from '../services/book.service';
import * as importer from '../services/import.service';
import { buildImportTemplate } from '../services/excel.service';
import { generateReport } from '../services/report.service';
import {
  bookInputSchema,
  bookListQuerySchema,
  bulkConditionSchema,
  bulkDeleteSchema,
  bulkShelfSchema,
  bulkTypeSchema,
  conditionChangeSchema,
  importConfirmSchema,
  purgeSchema,
  recycleListQuerySchema,
  restoreSchema,
} from '../validators/book.validator';
import { barcodeSchema, idParam } from '../validators/common';
import { badRequest } from '../utils/errors';
import { CONDITION_LABEL } from '../utils/bookStatus';
import { hideStudents } from '../utils/studentPrivacy';
import { sendExcel } from './helpers';

export async function list(req: Request, res: Response) {
  res.json(await books.listBooks(bookListQuerySchema.parse(req.query)));
}

export async function shelves(_req: Request, res: Response) {
  res.json(await books.listShelves());
}

export async function get(req: Request, res: Response) {
  res.json(hideStudents(req.user, await books.getBook(idParam.parse(req.params.id))));
}

export async function byBarcode(req: Request, res: Response) {
  res.json(hideStudents(req.user, await books.getBookByBarcode(barcodeSchema.parse(req.params.barcode))));
}

export async function create(req: Request, res: Response) {
  const { book, inRecycleBin } = await books.createBook(bookInputSchema.parse(req.body), req.user!.id);
  res.status(201).json({
    book,
    message: inRecycleBin
      ? 'Kitap başarıyla kaydedildi. Not: Bu barkod Geri Dönüşüm Kutusundaki bir kitapta da kayıtlı; o kitap barkod çakışması nedeniyle geri yüklenemez.'
      : 'Kitap başarıyla kaydedildi.',
  });
}

export async function update(req: Request, res: Response) {
  const book = await books.updateBook(idParam.parse(req.params.id), bookInputSchema.parse(req.body), req.user!.id);
  res.json({ book, message: 'Kitap bilgileri güncellendi.' });
}

export async function bulkShelf(req: Request, res: Response) {
  const { ids, shelfNumber } = bulkShelfSchema.parse(req.body);
  const result = await books.bulkUpdateShelf(ids, shelfNumber, req.user!.id);
  res.json({ ...result, message: `${result.updated} kitabın rafı "${shelfNumber}" olarak güncellendi.` });
}

export async function bulkType(req: Request, res: Response) {
  const { ids, typeId } = bulkTypeSchema.parse(req.body);
  const { typeName, ...result } = await books.bulkUpdateType(ids, typeId, req.user!.id);
  res.json({ ...result, message: `${result.updated} kitabın türü "${typeName}" olarak güncellendi.` });
}

export async function bulkCondition(req: Request, res: Response) {
  const { ids, ...input } = bulkConditionSchema.parse(req.body);
  const result = await books.bulkChangeCondition(ids, input, req.user!);
  const label = CONDITION_LABEL[input.condition];
  const same = result.unchanged ? ` ${result.unchanged} kitap zaten bu durumdaydı.` : '';
  res.json({ ...result, message: `${result.updated} kitabın durumu "${label}" olarak güncellendi.${same}` });
}

/** Toplu silme = Geri Dönüşüm Kutusuna taşıma */
export async function bulkRemove(req: Request, res: Response) {
  const result = await books.bulkDeleteBooks(bulkDeleteSchema.parse(req.body).ids, req.user!);
  const skipped = result.skipped.length ? ` ${result.skipped.length} kitap ödünçte, hasarlı veya kayıp olduğu için silinmedi.` : '';
  res.json({ ...result, message: `${result.deleted} kitap Geri Dönüşüm Kutusuna taşındı.${skipped}` });
}

export async function changeCondition(req: Request, res: Response) {
  const input = conditionChangeSchema.parse(req.body);
  const book = await books.changeCondition(idParam.parse(req.params.id), input, req.user!);
  res.json({ book, message: `Kitap durumu "${CONDITION_LABEL[input.condition]}" olarak güncellendi.` });
}

/** Silme = Geri Dönüşüm Kutusuna taşıma */
export async function remove(req: Request, res: Response) {
  res.json(await books.deleteBook(idParam.parse(req.params.id), req.user!));
}

export async function history(req: Request, res: Response) {
  res.json(hideStudents(req.user, await books.bookHistory(idParam.parse(req.params.id))));
}

// ---- Geri Dönüşüm Kutusu ----
export async function recycleList(req: Request, res: Response) {
  res.json(await books.listRecycleBin(recycleListQuerySchema.parse(req.query)));
}

export async function recycleRestore(req: Request, res: Response) {
  const { ids } = restoreSchema.parse(req.body);
  const r = await books.restoreBooks(ids, req.user!);
  const message =
    r.failed.length === 0
      ? `${r.restored} kitap geri yüklendi. Raf numarası ve fiziksel durumu korundu.`
      : `${r.restored} kitap geri yüklendi, ${r.failed.length} kitap geri yüklenemedi.`;
  res.json({ ...r, message });
}

export async function recyclePurge(req: Request, res: Response) {
  purgeSchema.parse(req.body ?? {});
  res.json(await books.purgeBook(idParam.parse(req.params.id), req.user!));
}

export async function importTemplate(_req: Request, res: Response) {
  sendExcel(res, 'Toplu_Kitap_Ekleme_Sablonu.xlsx', await buildImportTemplate());
}

export async function importPreview(req: Request, res: Response) {
  if (!req.file) throw badRequest('Lütfen bir Excel dosyası seçin.');
  const rows = await importer.validateRows(await importer.parseImportFile(req.file.buffer));
  res.json({ summary: importer.summarize(rows), rows });
}

export async function importConfirm(req: Request, res: Response) {
  const { rows } = importConfirmSchema.parse(req.body);
  const result = await importer.confirmImport(rows, req.user!.id);
  res.json({ ...result, message: `${result.inserted} kitap başarıyla eklendi.` });
}

/** Milli Eğitim kitap envanter raporu */
export async function exportBooks(_req: Request, res: Response) {
  const r = await generateReport('meb');
  sendExcel(res, r.filename, r.buffer);
}
