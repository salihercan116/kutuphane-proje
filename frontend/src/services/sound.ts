/**
 * BİLDİRİM SESLERİ
 * Ses dosyaları uygulamayla birlikte gelir (/sesler); internet gerekmez.
 * Ses çalınamazsa (tarayıcı otomatik oynatma kısıtlaması, ses aygıtı yok vb.) işlem etkilenmez.
 */
export type SoundKind = 'success' | 'error';

const FILES: Record<SoundKind, string> = { success: '/sesler/basari.wav', error: '/sesler/hata.wav' };

let enabled = true;
let volume = 40;
const lastPlayed: Record<SoundKind, number> = { success: 0, error: 0 };
const cache: Partial<Record<SoundKind, HTMLAudioElement>> = {};

export function configureSound(opts: { enabled: boolean; volume: number }) {
  enabled = opts.enabled;
  volume = Math.max(0, Math.min(100, Math.round(opts.volume)));
}

export function soundSettings() {
  return { enabled, volume };
}

function audioFor(kind: SoundKind): HTMLAudioElement | null {
  try {
    if (!cache[kind]) {
      const a = new Audio(FILES[kind]);
      a.preload = 'auto';
      cache[kind] = a;
    }
    return cache[kind]!;
  } catch {
    return null;
  }
}

/** Uygulama açılırken ses dosyalarını önceden yükler (ilk okutmada gecikme olmaz) */
export function preloadSounds() {
  audioFor('success');
  audioFor('error');
}

/**
 * Bildirim sesi çalar. Çok kısa aralıklarla (ör. aynı hata için iki bildirim) tekrar çalınmaz.
 * test=true: Ayarlar ekranındaki deneme düğmeleri (sesler kapalı olsa bile seçilen seviyede çalar).
 */
export function playSound(kind: SoundKind, opts: { test?: boolean; volume?: number } = {}) {
  if (!enabled && !opts.test) return;
  const vol = opts.volume ?? volume;
  if (vol <= 0) return;
  const now = Date.now();
  if (!opts.test && now - lastPlayed[kind] < 250) return;
  lastPlayed[kind] = now;
  try {
    const base = audioFor(kind);
    if (!base) return;
    // Arka arkaya okutmalarda sesler üst üste binebilsin diye kopya çalınır
    const a = base.cloneNode(true) as HTMLAudioElement;
    a.volume = vol / 100;
    const p = a.play();
    if (p && typeof p.catch === 'function') p.catch(() => undefined);
  } catch {
    /* ses çalınamazsa işlem etkilenmez */
  }
}
