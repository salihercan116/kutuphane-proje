/**
 * Kitap durumu iki ayrı alandan oluşur:
 *  - status    : ödünç durumu (AVAILABLE / LOANED) – yalnızca ödünç ve iade işlemleri değiştirir
 *  - condition : fiziksel durum (GOOD / DAMAGED / LOST) – görevli kitap ekranından değiştirir
 * Ekranda ve raporlarda gösterilen "Kitap Durumu" bu iki alandan türetilir.
 */
export type DisplayStatus = 'AVAILABLE' | 'LOANED' | 'DAMAGED' | 'LOST';

export const CONDITION_LABEL: Record<string, string> = { GOOD: 'Sağlam', DAMAGED: 'Hasarlı', LOST: 'Kayıp' };
export const DISPLAY_STATUS_LABEL: Record<DisplayStatus, string> = {
  AVAILABLE: 'Kütüphanede',
  LOANED: 'Ödünç Verildi',
  DAMAGED: 'Hasarlı',
  LOST: 'Kayıp',
};

export function displayStatus(b: { status: string; condition: string }): DisplayStatus {
  if (b.condition === 'LOST') return 'LOST';
  if (b.condition === 'DAMAGED') return 'DAMAGED';
  return b.status === 'LOANED' ? 'LOANED' : 'AVAILABLE';
}

/** Rapor metni: ödünçteki bir kitap hasarlı/kayıp işaretlendiyse iki durum birlikte yazılır */
export function statusText(b: { status: string; condition: string }): string {
  const d = displayStatus(b);
  const base = DISPLAY_STATUS_LABEL[d];
  return (d === 'DAMAGED' || d === 'LOST') && b.status === 'LOANED' ? `${base} (Ödünç Verildi)` : base;
}

/** Liste/rapor filtreleri için Prisma koşulu */
export function statusWhere(s: DisplayStatus) {
  switch (s) {
    case 'AVAILABLE':
      return { status: 'AVAILABLE', condition: 'GOOD' };
    case 'LOANED':
      return { status: 'LOANED' };
    case 'DAMAGED':
      return { condition: 'DAMAGED' };
    case 'LOST':
      return { condition: 'LOST' };
  }
}
