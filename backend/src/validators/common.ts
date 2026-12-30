import { z } from 'zod';
import { cleanText, normalizeShelf } from '../utils/text';

/** Zorunlu, temizlenmiş metin alanı */
export const requiredText = (label: string, max = 200) =>
  z
    .string({ required_error: `${label} zorunludur.`, invalid_type_error: `${label} metin olmalıdır.` })
    .transform(cleanText)
    .pipe(
      z
        .string()
        .min(1, `${label} zorunludur.`)
        .max(max, `${label} en fazla ${max} karakter olabilir.`),
    );

/** Barkod: metin olarak saklanır, baştaki sıfırlar korunur */
export const barcodeSchema = z
  .union([z.string(), z.number()], {
    required_error: 'Kitap barkod kodu zorunludur.',
    invalid_type_error: 'Kitap barkod kodu metin olmalıdır.',
  })
  .transform((v) => cleanText(String(v)).replace(/\s/g, ''))
  .pipe(
    z
      .string()
      .min(1, 'Kitap barkod kodu zorunludur.')
      .max(64, 'Kitap barkod kodu en fazla 64 karakter olabilir.')
      .regex(/^[\p{L}\p{N}\-_.\/]+$/u, 'Kitap barkod kodu yalnızca harf, rakam ve - _ . / karakterlerini içerebilir.'),
  );

/** Raf numarası: isteğe bağlı metin (ör. 1, A1, B-05, RAF-12). Boş değer = Raf Belirtilmemiş (null) */
export const shelfSchema = z
  .union([z.string(), z.number(), z.null()], { invalid_type_error: 'Raf numarası metin olmalıdır.' })
  .optional()
  // undefined = alan gönderilmedi (değiştirme), null/boş = rafı kaldır
  .transform((v) => (v === undefined ? undefined : v === null ? null : normalizeShelf(String(v))))
  .pipe(
    z
      .string()
      .max(30, 'Raf numarası en fazla 30 karakter olabilir.')
      .regex(/^[\p{L}\p{N}\-_.\/ ]+$/u, 'Raf numarası yalnızca harf, rakam, boşluk ve - _ . / karakterlerini içerebilir.')
      .nullable()
      .optional(),
  );

/** Zorunlu raf numarası (kitap ekleme ve düzenleme, raf kaydı, toplu taşıma) */
export const requiredShelfSchema = shelfSchema
  .refine((v) => typeof v === 'string' && v.length > 0, 'Raf numarası zorunludur.')
  .transform((v) => v as string);

export const idParam = z.coerce
  .number({ invalid_type_error: 'Geçersiz kayıt numarası.' })
  .int('Geçersiz kayıt numarası.')
  .positive('Geçersiz kayıt numarası.');

export const pageSchema = z.coerce.number().int().min(1).catch(1);
export const pageSizeSchema = z.coerce
  .number()
  .int()
  .refine((n) => [25, 50, 100].includes(n))
  .catch(25);
