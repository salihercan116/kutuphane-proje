import { z } from 'zod';
import { requiredText } from './common';

const MAX_LOGO_LENGTH = 700_000; // ~500 KB görsel

export const settingsUpdateSchema = z.object({
  schoolName: requiredText('Okul adı', 200),
  libraryName: requiredText('Kütüphane adı', 200),
  defaultLoanDays: z.coerce
    .number({ invalid_type_error: 'İade süresi sayı olmalıdır.' })
    .int('İade süresi tam sayı olmalıdır.')
    .min(1, 'İade süresi en az 1 gün olmalıdır.')
    .max(365, 'İade süresi en fazla 365 gün olabilir.'),
  schoolLogo: z
    .string()
    .max(MAX_LOGO_LENGTH, 'Logo dosyası en fazla 500 KB olabilir.')
    .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, 'Logo PNG, JPG veya WEBP formatında olmalıdır.')
    .nullable()
    .optional(),
});

/** Bildirim sesleri tercihi */
export const soundSettingsSchema = z.object({
  soundEnabled: z.boolean({ invalid_type_error: 'Geçersiz ses tercihi.', required_error: 'Ses tercihi zorunludur.' }),
  soundVolume: z.coerce
    .number({ invalid_type_error: 'Ses seviyesi sayı olmalıdır.' })
    .int('Ses seviyesi tam sayı olmalıdır.')
    .min(0, 'Ses seviyesi 0 ile 100 arasında olmalıdır.')
    .max(100, 'Ses seviyesi 0 ile 100 arasında olmalıdır.'),
});

/** Otomatik yedekleme ayarları */
export const backupSettingsSchema = z.object({
  backupFrequencyDays: z.union([z.literal(0), z.literal(15), z.literal(30)], {
    errorMap: () => ({ message: 'Yedekleme sıklığı 15 gün, 30 gün veya Kapalı olmalıdır.' }),
  }),
  backupKeepCount: z.coerce
    .number({ invalid_type_error: 'Saklanacak yedek sayısı sayı olmalıdır.' })
    .int('Saklanacak yedek sayısı tam sayı olmalıdır.')
    .min(1, 'En az 1 yedek saklanmalıdır.')
    .max(100, 'En fazla 100 yedek saklanabilir.'),
  /** Boş / null = varsayılan yerel konum */
  backupLocation: z
    .string()
    .max(240, 'Yedekleme konumu en fazla 240 karakter olabilir.')
    .nullable()
    .optional()
    .transform((v) => (v && v.trim() ? v.trim() : null))
    .refine((v) => v === null || /^(?:[A-Za-z]:\\|\\\\[^\\/:*?"<>|]+\\[^\\/:*?"<>|]+)/.test(v), 'Yedekleme konumu tam bir klasör yolu olmalıdır (ör. E:\\KutuphaneYedek).')
    .refine((v) => v === null || !/[*?"<>|]/.test(v.slice(2)), 'Yedekleme konumu geçersiz karakter içeriyor.'),
});

const mailAddress = (label: string) =>
  z
    .string({ required_error: `${label} zorunludur.` })
    .trim()
    .max(200, `${label} çok uzun.`)
    .regex(/^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/, `${label} geçerli bir e-posta adresi olmalıdır.`);

/** E-postaya yedekleme: gönderici (SMTP) bilgileri ve hedef adres */
export const mailSettingsSchema = z.object({
  host: z
    .string({ required_error: 'E-posta sunucusu zorunludur.' })
    .trim()
    .max(200, 'E-posta sunucusu adresi çok uzun.')
    .regex(/^[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/, 'E-posta sunucusu geçersiz (ör. smtp.gmail.com).'),
  port: z.coerce.number({ invalid_type_error: 'Bağlantı noktası sayı olmalıdır.' }).int().min(1, 'Bağlantı noktası geçersiz.').max(65535, 'Bağlantı noktası geçersiz.'),
  security: z.enum(['starttls', 'tls'], { errorMap: () => ({ message: 'Güvenlik türü STARTTLS veya SSL/TLS olmalıdır.' }) }),
  username: requiredText('E-posta kullanıcı adı', 200),
  /** Boş bırakılırsa kayıtlı şifre korunur */
  password: z.string().max(200, 'E-posta şifresi çok uzun.').optional(),
  fromAddress: mailAddress('Gönderen adresi'),
  toAddress: mailAddress('Alıcı adresi'),
});
export type MailSettingsInput = z.infer<typeof mailSettingsSchema>;

/** Otomatik e-posta yedeği: periyot (0 = kapalı) ve saat */
export const mailAutoSchema = z.object({
  frequencyDays: z.union([z.literal(0), z.literal(1), z.literal(7), z.literal(30)], {
    errorMap: () => ({ message: 'Periyot Her gün, Haftada bir veya Ayda bir olmalıdır.' }),
  }),
  autoTime: z.string({ required_error: 'Saat zorunludur.' }).regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Saat geçersiz.'),
});
export type MailAutoInput = z.infer<typeof mailAutoSchema>;

/** Yedek Al ve Gönder: mailPassword yalnızca gönderen adres ilk kez kullanılırken gelir */
export const mailSendSchema = z.object({
  fromAddress: mailAddress('Gönderen e-posta adresi'),
  toAddress: mailAddress('Gönderilecek e-posta adresi'),
  adminPassword: z.string({ required_error: 'Yönetici şifresini girin.' }).min(1, 'Yönetici şifresini girin.').max(200, 'Yönetici şifresi hatalı.'),
  mailPassword: z.string().max(200, 'E-posta şifresi çok uzun.').optional(),
});
export type MailSendInput = z.infer<typeof mailSendSchema>;

export const backupFileQuerySchema = z.object({
  loc: z.enum(['default', 'custom']),
  name: z.string().regex(/^[A-Za-z0-9_.\-]{1,120}\.(zip|db)$/, 'Geçersiz yedek dosyası adı.'),
});

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const monthDay = (label: string) =>
  z
    .string({ required_error: `${label} zorunludur.` })
    .regex(/^\d{2}-\d{2}$/, `${label} geçersiz.`)
    .refine((v) => {
      const [m, d] = v.split('-').map(Number);
      return m >= 1 && m <= 12 && d >= 1 && d <= DAYS_IN_MONTH[m - 1];
    }, `${label} geçersiz (ay ve gün uyumlu olmalıdır; 29 Şubat seçilemez).`);

/** Eğitim öğretim yılı başlangıç ve bitiş günü (AA-GG) */
export const schoolYearSettingsSchema = z
  .object({
    schoolYearStart: monthDay('Başlangıç tarihi'),
    schoolYearEnd: monthDay('Bitiş tarihi'),
  })
  .refine((v) => v.schoolYearStart !== v.schoolYearEnd, 'Başlangıç ve bitiş günü aynı olamaz.');

/** Faaliyet raporu dönemi: eğitim öğretim yılı (başlangıç yılı) veya özel tarih aralığı */
export const schoolYearQuerySchema = z.object({
  year: z.coerce.number().int().min(2000, 'Geçersiz eğitim öğretim yılı.').max(2100, 'Geçersiz eğitim öğretim yılı.').optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Başlangıç tarihi geçersiz.').optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Bitiş tarihi geçersiz.').optional(),
});

export const reportQuerySchema = z.object({
  type: z.enum(['meb', 'inventory', 'all', 'available', 'loaned', 'overdue', 'returned', 'range']).optional(),
  status: z.enum(['AVAILABLE', 'LOANED', 'DAMAGED', 'LOST']).optional().catch(undefined),
  shelf: z.string().max(40).optional().catch(undefined),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});
