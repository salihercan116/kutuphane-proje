import { z } from 'zod';
import { requiredText } from './common';

export const usernameSchema = requiredText('Kullanıcı adı', 50).pipe(
  z
    .string()
    .min(3, 'Kullanıcı adı en az 3 karakter olmalıdır.')
    .regex(/^[a-zA-Z0-9._-]+$/, 'Kullanıcı adı yalnızca İngilizce harf, rakam ve . _ - içerebilir.'),
);

export const passwordSchema = z
  .string({ required_error: 'Şifre zorunludur.' })
  .min(8, 'Şifre en az 8 karakter olmalıdır.')
  .max(128, 'Şifre en fazla 128 karakter olabilir.')
  .refine((p) => /[A-Za-zÇĞİÖŞÜçğıöşü]/.test(p) && /\d/.test(p), 'Şifre en az bir harf ve bir rakam içermelidir.');

export const loginSchema = z.object({
  username: z.string({ required_error: 'Kullanıcı adı zorunludur.' }).trim().min(1, 'Kullanıcı adı zorunludur.').max(50),
  password: z.string({ required_error: 'Şifre zorunludur.' }).min(1, 'Şifre zorunludur.').max(128),
});

export const setupSchema = z.object({
  schoolName: requiredText('Okul adı', 200),
  username: usernameSchema,
  password: passwordSchema,
});

export const accountUpdateSchema = z
  .object({
    currentPassword: z.string({ required_error: 'Mevcut şifre zorunludur.' }).min(1, 'Mevcut şifre zorunludur.'),
    newUsername: usernameSchema.optional(),
    newPassword: passwordSchema.optional(),
  })
  .refine((v) => v.newUsername || v.newPassword, 'Yeni kullanıcı adı veya yeni şifre giriniz.');
