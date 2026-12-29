/** Varsayılan uygulama logosu (frontend/public/logo.png). Yönetici Ayarlar'dan farklı bir logo yükleyebilir. */
export const DEFAULT_LOGO = '/logo.png';

/**
 * Uygulama logosu. Yüklenmiş özel logo yoksa varsayılan logo gösterilir.
 * Koyu temada logo beyaz, yuvarlak bir zemin üzerinde gösterilir (index.css: .app-logo).
 */
export function AppLogo({ src, className = '', alt = '' }: { src?: string | null; className?: string; alt?: string }) {
  const custom = !!src;
  return (
    <span className={`app-logo ${custom ? 'app-logo-custom' : ''} ${className}`}>
      <img src={src || DEFAULT_LOGO} alt={alt} className="w-full h-full object-contain" draggable={false} />
    </span>
  );
}
