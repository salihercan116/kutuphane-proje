import { prisma } from '../db';
import { diff, logActivity } from './activity.service';

export async function getSettings() {
  const s = await prisma.setting.findUnique({ where: { id: 1 } });
  if (s) return s;
  return prisma.setting.create({ data: { id: 1 } });
}

export async function updateSettings(
  data: {
    schoolName: string;
    libraryName: string;
    defaultLoanDays: number;
    schoolLogo?: string | null;
  },
  userId?: number,
) {
  const before = await getSettings();
  const after = await prisma.setting.update({
    where: { id: 1 },
    data: {
      schoolName: data.schoolName,
      libraryName: data.libraryName,
      defaultLoanDays: data.defaultLoanDays,
      ...(data.schoolLogo !== undefined ? { schoolLogo: data.schoolLogo } : {}),
    },
  });
  if (userId) {
    const logoText = (v: string | null) => (v ? 'Özel logo' : 'Varsayılan logo');
    const details = [
      ...diff([
        ['Okul Adı', before.schoolName, after.schoolName],
        ['Kütüphane Adı', before.libraryName, after.libraryName],
        ['Varsayılan İade Süresi (gün)', before.defaultLoanDays, after.defaultLoanDays],
      ]),
      ...(before.schoolLogo !== after.schoolLogo
        ? [{ field: 'Okul Logosu', before: logoText(before.schoolLogo), after: after.schoolLogo ? (before.schoolLogo ? 'Yeni logo yüklendi' : 'Özel logo') : 'Varsayılan logo' }]
        : []),
    ];
    if (details.length) await logActivity(userId, 'SETTINGS', 'Genel ayarlar değiştirildi.', prisma, { details });
  }
  return after;
}

/** Bildirim sesleri tercihi (veritabanında saklanır; tüm tarayıcılarda geçerlidir) */
export async function updateSoundSettings(data: { soundEnabled: boolean; soundVolume: number }, userId: number) {
  const before = await getSettings();
  const after = await prisma.setting.update({ where: { id: 1 }, data });
  const details = diff([
    ['Bildirim Sesleri', before.soundEnabled ? 'Açık' : 'Kapalı', after.soundEnabled ? 'Açık' : 'Kapalı'],
    ['Ses Seviyesi', before.soundVolume, after.soundVolume],
  ]);
  if (details.length) await logActivity(userId, 'SETTINGS', 'Bildirim sesi ayarları değiştirildi.', prisma, { details });
  return { soundEnabled: after.soundEnabled, soundVolume: after.soundVolume };
}
