import { Link } from 'react-router-dom';
import type { LucideIcon } from 'lucide-react';

export interface PageTab {
  to: string;
  label: string;
  icon: LucideIcon;
  active: boolean;
}

/**
 * Aynı sayfa içindeki bölümler arasında geçiş. Seçili bölüm adreste tutulur (?sekme=...);
 * böylece başka ekranlardan doğrudan ilgili bölüme bağlantı verilebilir.
 * Kullanıcının açabildiği tek bölüm varsa geçiş çubuğu gösterilmez.
 */
export function PageTabs({ label, tabs }: { label: string; tabs: PageTab[] }) {
  if (tabs.length < 2) return null;
  return (
    <nav
      aria-label={label}
      className="inline-flex flex-wrap gap-1 p-1 mb-6 border border-line rounded-md bg-subtle"
    >
      {tabs.map(({ to, label: text, icon: Icon, active }) => (
        <Link
          key={to}
          to={to}
          aria-current={active ? 'page' : undefined}
          className={`inline-flex items-center gap-2 min-h-10 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-ink px-4 text-13.5 ${
            active ? 'bg-primary text-on-primary font-medium' : 'text-ink hover:bg-card'
          }`}
        >
          <Icon size={17} strokeWidth={1.9} className="shrink-0" /> {text}
        </Link>
      ))}
    </nav>
  );
}
