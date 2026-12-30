import { z } from 'zod';
import { cleanText } from '../utils/text';
import { barcodeSchema, idParam, pageSchema, pageSizeSchema, requiredShelfSchema, requiredText } from './common';

/** Tür seçimi: boş, null veya gönderilmemiş değer kabul edilmez */
const TYPE_REQUIRED = 'Tür seçimi zorunludur.';
const typeIdSchema = z.coerce.number({ invalid_type_error: TYPE_REQUIRED }).int(TYPE_REQUIRED).positive(TYPE_REQUIRED);

export const bookInputSchema = z.object({
  name: requiredText('Kitap adı', 300),
  author: requiredText('Yazar adı', 200),
  barcode: barcodeSchema,
  shelfNumber: requiredShelfSchema,
  typeId: typeIdSchema,
});
export type BookInput = z.infer<typeof bookInputSchema>;

/** "Raf Belirtilmemiş" kitapları süzmek için özel değer */
export const SHELF_NONE = '__NONE__';
/** Türü belirtilmemiş kitapları süzmek için özel değer */
export const TYPE_NONE = '__NONE__';

const dayParam = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .optional()
  .catch(undefined);

/** Kitap arama ve filtre parametreleri (liste, yazdırma ve PDF ortak) */
export const bookFilterSchema = z.object({
  q: z.string().max(200).optional().catch(undefined),
  field: z.enum(['all', 'name', 'author', 'barcode', 'shelf', 'status', 'type']).catch('all'),
  status: z.enum(['all', 'AVAILABLE', 'LOANED', 'DAMAGED', 'LOST']).catch('all'),
  shelf: z.string().max(40).optional().catch(undefined),
  author: z.string().max(200).optional().catch(undefined),
  bookType: z.union([z.literal(TYPE_NONE), idParam]).optional().catch(undefined),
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

const bulkIds = z
  .array(idParam, { required_error: 'Lütfen en az bir kitap seçin.', invalid_type_error: 'Geçersiz kitap listesi.' })
  .min(1, 'Lütfen en az bir kitap seçin.')
  .max(5000, 'Tek seferde en fazla 5.000 kitap için işlem yapılabilir.');
export const bulkShelfSchema = z.object({ ids: bulkIds, shelfNumber: requiredShelfSchema });
export const bulkTypeSchema = z.object({ ids: bulkIds, typeId: typeIdSchema });
export const bulkDeleteSchema = z.object({ ids: bulkIds });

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

export const bulkConditionSchema = conditionChangeSchema.extend({ ids: bulkIds });

export const importConfirmSchema = z.object({
  rows: z
    .array(
      z.object({
        name: z.string(),
        author: z.string(),
        barcode: z.union([z.string(), z.number()]),
        shelfNumber: z.union([z.string(), z.number(), z.null()]).optional(),
        type: z.union([z.string(), z.number(), z.null()]).optional(),
      }),
    )
    .min(1, 'Eklenecek geçerli kitap bulunamadı.')
    .max(20000, 'Tek seferde en fazla 20.000 kitap eklenebilir.'),
});
