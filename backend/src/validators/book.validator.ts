import { z } from 'zod';
import { cleanText } from '../utils/text';
import { barcodeSchema, idParam, pageSchema, pageSizeSchema, requiredText, shelfSchema } from './common';

export const bookInputSchema = z.object({
  name: requiredText('Kitap adı', 300),
  author: requiredText('Yazar adı', 200),
  barcode: barcodeSchema,
  /** Gönderilmezse (düzenlemede) raf numarası değişmez */
  shelfNumber: shelfSchema,
  /** Kategori ve türü; gönderilmezse (düzenlemede) değişmez, null = belirtilmemiş */
  categoryId: idParam.nullable().optional(),
  typeId: idParam.nullable().optional(),
});
export type BookInput = z.infer<typeof bookInputSchema>;

/** "Raf Belirtilmemiş" kitapları süzmek için özel değer */
export const SHELF_NONE = '__NONE__';
/** Kategorisi belirtilmemiş kitapları süzmek için özel değer */
export const CATEGORY_NONE = '__NONE__';

const dayParam = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .optional()
  .catch(undefined);

/** Kitap arama ve filtre parametreleri (liste, yazdırma ve PDF ortak) */
export const bookFilterSchema = z.object({
  q: z.string().max(200).optional().catch(undefined),
  field: z.enum(['all', 'name', 'author', 'barcode', 'shelf', 'status', 'category', 'type']).catch('all'),
  status: z.enum(['all', 'AVAILABLE', 'LOANED', 'DAMAGED', 'LOST']).catch('all'),
  shelf: z.string().max(40).optional().catch(undefined),
  author: z.string().max(200).optional().catch(undefined),
  category: z.union([z.literal(CATEGORY_NONE), idParam]).optional().catch(undefined),
  bookType: idParam.optional().catch(undefined),
  from: dayParam,
  to: dayParam,
  sort: z
    .enum(['name_asc', 'name_desc', 'author_asc', 'author_desc', 'barcode_asc', 'shelf_asc', 'shelf_desc', 'newest', 'oldest'])
    .catch('name_asc'),
});

export const bookListQuerySchema = bookFilterSchema.extend({
  page: pageSchema,
  pageSize: pageSizeSchema,
});

export const recycleListQuerySchema = z.object({
  q: z.string().max(200).optional().catch(undefined),
  page: pageSchema,
  pageSize: pageSizeSchema,
});

export const restoreSchema = z.object({
  ids: z
    .array(idParam, { required_error: 'Lütfen en az bir kitap seçin.', invalid_type_error: 'Geçersiz kitap listesi.' })
    .min(1, 'Lütfen en az bir kitap seçin.')
    .max(5000, 'Tek seferde en fazla 5.000 kitap geri yüklenebilir.'),
});

/** Kalıcı silme: arayüzdeki ikinci onayın sunucuya da iletilmesi zorunludur */
export const purgeSchema = z.object({
  confirm: z.literal(true, { errorMap: () => ({ message: 'Kalıcı silme için ikinci onay gereklidir.' }) }),
});

export const bulkShelfSchema = z.object({
  ids: z
    .array(idParam, { required_error: 'Lütfen en az bir kitap seçin.', invalid_type_error: 'Geçersiz kitap listesi.' })
    .min(1, 'Lütfen en az bir kitap seçin.')
    .max(5000, 'Tek seferde en fazla 5.000 kitabın rafı güncellenebilir.'),
  shelfNumber: shelfSchema,
});

export const BOOK_CONDITIONS = ['GOOD', 'DAMAGED', 'LOST'] as const;
export type BookCondition = (typeof BOOK_CONDITIONS)[number];

export const conditionChangeSchema = z.object({
  condition: z.enum(BOOK_CONDITIONS, { errorMap: () => ({ message: 'Geçersiz kitap durumu.' }) }),
  note: z
    .string()
    .max(500, 'Açıklama en fazla 500 karakter olabilir.')
    .optional()
    .nullable()
    .transform((v) => (v ? cleanText(v) || null : null)),
});

export const importConfirmSchema = z.object({
  rows: z
    .array(
      z.object({
        name: z.string(),
        author: z.string(),
        barcode: z.union([z.string(), z.number()]),
        shelfNumber: z.union([z.string(), z.number(), z.null()]).optional(),
      }),
    )
    .min(1, 'Eklenecek geçerli kitap bulunamadı.')
    .max(20000, 'Tek seferde en fazla 20.000 kitap eklenebilir.'),
});
