import {
  Archive,
  CalendarRange,
  DatabaseBackup,
  KeyRound,
  Mail,
  RefreshCw,
  RotateCcw,
  School,
  ShieldCheck,
  Volume2,
  type LucideIcon,
} from 'lucide-react';
import { isAdmin, type SessionUser } from './permissions';

export const SETTINGS_PATH = '/ayarlar';

export type SettingsKey =
  | 'okul'
  | 'egitim-ogretim-yili'
  | 'hesap'
  | 'sesler'
  | 'guncelleme'
  | 'yedekleme'
  | 'yedek-dosyalari'
  | 'eposta-yedekleme'
  | 'geri-yukleme'
  | 'sistem-sagligi';

/** Ayar bölümleri: sol menüdeki "Ayarlar" altında bu sırayla listelenir. Personel yalnızca "all" işaretli olanları görür. */
const SECTIONS: { key: SettingsKey; label: string; icon: LucideIcon; all?: boolean }[] = [
  { key: 'okul', label: 'Okul Bilgileri', icon: School },
  { key: 'egitim-ogretim-yili', label: 'Eğitim Yılı', icon: CalendarRange },
  { key: 'hesap', label: 'Yönetici Hesabı', icon: KeyRound, all: true },
  { key: 'sesler', label: 'Bildirim Sesleri', icon: Volume2, all: true },
  { key: 'guncelleme', label: 'Güncelleme', icon: RefreshCw },
  { key: 'yedekleme', label: 'Otomatik Yedek', icon: DatabaseBackup },
  { key: 'yedek-dosyalari', label: 'Yedek Dosyaları', icon: Archive },
  { key: 'eposta-yedekleme', label: 'E-Posta Yedeği', icon: Mail },
  { key: 'geri-yukleme', label: 'Geri Yükleme', icon: RotateCcw },
  { key: 'sistem-sagligi', label: 'Sistem Sağlığı', icon: ShieldCheck },
];

/** Kullanıcının görebildiği bölümler; ilki /ayarlar adresinde, diğerleri ?sekme=... ile açılır */
export function settingsSections(user: SessionUser | null | undefined) {
  const admin = isAdmin(user);
  return SECTIONS.filter((s) => admin || s.all).map(({ key, label, icon }, i) => ({
    key,
    label: key === 'hesap' && !admin ? 'Hesabım' : label,
    icon,
    to: i === 0 ? SETTINGS_PATH : `${SETTINGS_PATH}?sekme=${key}`,
  }));
}

/** Adresteki bölüm (?sekme=... veya eski /ayarlar#yedekleme bağlantıları); belirtilmemişse ilk bölüm */
export function activeSettingsKey(user: SessionUser | null | undefined, loc: { search: string; hash: string }): SettingsKey {
  const wanted = new URLSearchParams(loc.search).get('sekme') || loc.hash.slice(1);
  const list = settingsSections(user);
  return (list.find((s) => s.key === wanted) ?? list[0]).key;
}
