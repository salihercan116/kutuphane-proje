import { z } from 'zod';
import { cleanText } from '../utils/text';
import { barcodeSchema, idParam, pageSchema, pageSizeSchema, requiredText } from './common';

const schoolNumber = requiredText('Okul numarası', 30).pipe(
  z.string().regex(/^[\p{L}\p{N}\-\/]+$/u, 'Okul numarası yalnızca harf, rakam, - ve / içerebilir.'),
);

export const loanCreateSchema = z.object({
  studentFirstName: requiredText('Öğrenci adı', 100),
  studentLastName: requiredText('Öğrenci soyadı', 100),
  studentSchoolNumber: schoolNumber,
  barcode: barcodeSchema,
});

/** Çoklu kitap verme: öğrenci bilgileri bir kez, kitaplar barkod listesi olarak */
export const loanBulkCreateSchema = z.object({
  studentFirstName: requiredText('Öğrenci adı', 100),
  studentLastName: requiredText('Öğrenci soyadı', 100),
  studentSchoolNumber: schoolNumber,
  barcodes: z
    .array(barcodeSchema, { required_error: 'Lütfen en az bir kitap ekleyin.', invalid_type_error: 'Geçersiz kitap listesi.' })
    .min(1, 'Lütfen en az bir kitap ekleyin.')
    .max(30, 'Tek işlemde en fazla 30 kitap verilebilir.'),
});

/** İade süresi uzatma: hızlı seçenek (7/15/30 gün) veya özel tarih */
export const loanExtendSchema = z
  .object({
    days: z
      .union([z.literal(7), z.literal(15), z.literal(30)], { errorMap: () => ({ message: 'Uzatma süresi 7, 15 veya 30 gün olmalıdır.' }) })
      .optional(),
    dueDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Yeni iade tarihi geçersiz.')
      .optional(),
    note: z
      .string()
      .max(300, 'Uzatma açıklaması en fazla 300 karakter olabilir.')
      .optional()
      .nullable()
      .transform((v) => (v ? cleanText(v) || null : null)),
  })
  .refine((v) => (v.days ? 1 : 0) + (v.dueDate ? 1 : 0) === 1, 'Lütfen bir uzatma süresi seçin veya özel tarih belirleyin.');

export const loanUpdateSchema = z
  .object({
    studentFirstName: requiredText('Öğrenci adı', 100).optional(),
    studentLastName: requiredText('Öğrenci soyadı', 100).optional(),
    studentSchoolNumber: schoolNumber.optional(),
    dueDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Planlanan iade tarihi geçersiz.')
      .optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Güncellenecek bilgi bulunamadı.');

export const loanReturnSchema = z
  .object({
    barcode: barcodeSchema.optional(),
    loanId: idParam.optional(),
  })
  .refine((v) => v.barcode || v.loanId, 'Kitap barkod kodu zorunludur.');

export const loanListQuerySchema = z.object({
  q: z.string().max(200).optional().catch(undefined),
  field: z.enum(['all', 'firstName', 'lastName', 'schoolNumber', 'bookName', 'author', 'barcode', 'shelf']).catch('all'),
  filter: z.enum(['all', 'active', 'overdue', 'returned']).catch('all'),
  page: pageSchema,
  pageSize: pageSizeSchema,
});
