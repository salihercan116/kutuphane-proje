/** Giriş sayfasının adresi; oturum yokken açılan her adres buraya yönlenir (bkz. App.tsx) */
export const LOGIN_PATH = '/giris';

/** Kişiye değil bilgisayara ait tercihler: tema, raf görünümü, daha önce gösterilmiş yedekleme uyarısı */
const DEVICE_KEYS = new Set(['kys-tema', 'kys_raf_gorunum', 'kys_yedek_hatasi_goruldu']);

/** Diğer sekmelere çıkış yapıldığını bildiren anahtar */
const LOGOUT_KEY = 'kys-cikis';

/**
 * Çıkışta tarayıcıda kullanıcıdan kalan her şeyi temizler. Oturum belirteci burada değildir:
 * HttpOnly çerezdedir, sunucu hem çerezi hem veritabanındaki oturum kaydını siler.
 */
export function clearSessionData(): void {
  try {
    sessionStorage.clear();
    for (const key of Object.keys(localStorage)) if (!DEVICE_KEYS.has(key)) localStorage.removeItem(key);
    // Değerin yazılması açık olan diğer sekmelerde "storage" olayını tetikler
    localStorage.setItem(LOGOUT_KEY, String(Date.now()));
    localStorage.removeItem(LOGOUT_KEY);
  } catch {
    /* tarayıcı deposu kullanılamıyor */
  }
}

/** Başka bir sekmede çıkış yapılınca çağrılır; dönen işlev dinlemeyi bırakır */
export function onLogoutElsewhere(fn: () => void): () => void {
  const handler = (e: StorageEvent) => {
    if (e.key === LOGOUT_KEY && e.newValue) fn();
  };
  window.addEventListener('storage', handler);
  return () => window.removeEventListener('storage', handler);
}
