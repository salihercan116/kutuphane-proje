import { z } from 'zod';
import { usernameSchema, passwordSchema } from './auth.validator';

const flag = z.boolean({ invalid_type_error: 'Yetki değeri geçersiz.' });

/** strict: tanımsız bir alan (ör. role) gönderilirse istek reddedilir */
const permissionsSchema = z
  .object({
    kitap_verme: flag.optional(),
    kitap_alma: flag.optional(),
    uye_yonetimi: flag.optional(),
    kitap_ekleme: flag.optional(),
    kitap_duzenleme: flag.optional(),
  })
  .strict('Geçersiz yetki adı.');

export const staffCreateSchema = z
  .object({
    username: usernameSchema,
    password: passwordSchema,
    /** Gönderilmeyen izinler kapalı kabul edilir */
    permissions: permissionsSchema.default({}),
  })
  .strict('Geçersiz alan gönderildi.');

export const staffUpdateSchema = z
  .object({
    username: usernameSchema.optional(),
    /** Gönderilmezse şifre değişmez */
    password: passwordSchema.optional(),
    /** Gönderilmeyen izinler değişmez */
    permissions: permissionsSchema.optional(),
  })
  .strict('Geçersiz alan gönderildi.')
  .refine((v) => v.username || v.password || v.permissions, 'Güncellenecek bilgi bulunamadı.');

export type StaffCreateInput = z.infer<typeof staffCreateSchema>;
export type StaffUpdateInput = z.infer<typeof staffUpdateSchema>;
