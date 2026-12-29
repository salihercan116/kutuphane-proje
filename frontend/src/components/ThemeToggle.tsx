import { Moon, Sun } from 'lucide-react';
import { useTheme } from './ThemeProvider';

/**
 * Oval tema anahtarı. Top açık temada solda (güneş), koyu temada sağda (ay) durur.
 * role="switch" + aria-checked ile ekran okuyucu ve klavye (Enter / Boşluk) desteği vardır.
 */
export function ThemeToggle({ className = '' }: { className?: string }) {
  const { theme, toggleTheme } = useTheme();
  const dark = theme === 'dark';
  const label = dark ? 'Açık temaya geç' : 'Koyu temaya geç';

  return (
    <button
      type="button"
      role="switch"
      aria-checked={dark}
      aria-label={label}
      title={label}
      onClick={toggleTheme}
      className={`relative inline-flex shrink-0 items-center w-[calc(52px*var(--yazi))] h-[calc(28px*var(--yazi))] rounded-full border border-line bg-subtle
        focus:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-page ${className}`}
    >
      {/* Arka plandaki soluk ikonlar */}
      <Sun size={13} aria-hidden className={`absolute left-[calc(7px*var(--yazi))] text-muted transition-opacity duration-200 ${dark ? 'opacity-60' : 'opacity-0'}`} />
      <Moon size={13} aria-hidden className={`absolute right-[calc(7px*var(--yazi))] text-muted transition-opacity duration-200 ${dark ? 'opacity-0' : 'opacity-60'}`} />
      {/* Kayan top */}
      <span
        aria-hidden
        className={`absolute top-[calc(3px*var(--yazi))] left-[calc(3px*var(--yazi))] flex items-center justify-center w-[calc(20px*var(--yazi))] h-[calc(20px*var(--yazi))] rounded-full bg-primary text-on-primary shadow-soft
          transition-transform duration-[250ms] ease-out motion-reduce:transition-none ${dark ? 'translate-x-[calc(24px*var(--yazi))]' : 'translate-x-0'}`}
      >
        {dark ? <Moon size={12} strokeWidth={2.2} /> : <Sun size={12} strokeWidth={2.2} />}
      </span>
    </button>
  );
}
