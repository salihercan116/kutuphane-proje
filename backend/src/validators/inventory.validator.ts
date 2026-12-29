import { z } from 'zod';
import { barcodeSchema, idParam, pageSchema, shelfSchema } from './common';

export const startCountSchema = z
  .object({
    scope: z.enum(['ALL', 'SHELF'], { errorMap: () => ({ message: 'Sayım türü seçilmelidir.' }) }),
    shelfNumber: shelfSchema,
  })
  .refine((v) => v.scope === 'ALL' || !!v.shelfNumber, { message: 'Sayılacak rafı seçin.', path: ['shelfNumber'] });

export const scanSchema = z.object({
  barcode: barcodeSchema,
  /** Tüm kütüphane sayımında şu an sayılan fiziksel raf (isteğe bağlı) */
  shelf: shelfSchema,
});

export const INVENTORY_CATEGORIES = ['all', 'scanned', 'pending', 'misplaced', 'loaned', 'damaged', 'lost', 'found', 'missing'] as const;
export type InventoryCategory = (typeof INVENTORY_CATEGORIES)[number];

export const itemsQuerySchema = z.object({
  category: z.enum(INVENTORY_CATEGORIES).catch('all'),
  q: z.string().max(200).optional().catch(undefined),
  page: pageSchema,
  pageSize: z.coerce
    .number()
    .int()
    .refine((n) => [25, 50, 100].includes(n))
    .catch(50),
});

export const markLostSchema = z.object({
  itemIds: z
    .array(idParam, { required_error: 'Lütfen en az bir kitap seçin.' })
    .min(1, 'Lütfen en az bir kitap seçin.')
    .max(5000, 'Tek seferde en fazla 5.000 kitap işaretlenebilir.'),
});
