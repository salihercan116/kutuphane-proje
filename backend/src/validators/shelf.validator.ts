import { z } from 'zod';
import { cleanText } from '../utils/text';
import { shelfSchema } from './common';

/** Zorunlu raf numarası (boş olamaz) */
const shelfNumber = shelfSchema.refine((v) => typeof v === 'string' && v.length > 0, 'Raf numarası zorunludur.');

const description = z
  .string({ invalid_type_error: 'Raf açıklaması metin olmalıdır.' })
  .max(200, 'Raf açıklaması en fazla 200 karakter olabilir.')
  .nullable()
  .optional()
  .transform((v) => (v === undefined ? undefined : v ? cleanText(v) || null : null));

export const shelfCreateSchema = z.object({
  number: shelfNumber,
  description,
});

export const shelfUpdateSchema = z
  .object({
    number: shelfNumber.optional(),
    description,
  })
  .refine((v) => v.number !== undefined || v.description !== undefined, 'Güncellenecek bilgi bulunamadı.');
