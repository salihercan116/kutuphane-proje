import { z } from 'zod';
import { cleanText } from '../utils/text';
import { requiredShelfSchema } from './common';

const description = z
  .string({ invalid_type_error: 'Raf açıklaması metin olmalıdır.' })
  .max(200, 'Raf açıklaması en fazla 200 karakter olabilir.')
  .nullable()
  .optional()
  .transform((v) => (v === undefined ? undefined : v ? cleanText(v) || null : null));

export const shelfCreateSchema = z.object({
  number: requiredShelfSchema,
  description,
});

export const shelfUpdateSchema = z
  .object({
    number: requiredShelfSchema.optional(),
    description,
  })
  .refine((v) => v.number !== undefined || v.description !== undefined, 'Güncellenecek bilgi bulunamadı.');
