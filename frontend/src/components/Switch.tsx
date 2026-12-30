import type { ReactNode } from 'react';

/** Aç/kapat anahtarı; yanındaki yazıya tıklamak da anahtarı çevirir */
export function Switch({ checked, onChange, label, disabled, children }: { checked: boolean; disabled?: boolean; onChange: (v: boolean) => void; label: string; children: ReactNode }) {
  return (
    <label className="flex items-center gap-3 cursor-pointer select-none w-fit">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors ${checked ? 'bg-primary border-primary' : 'bg-subtle border-line'}`}
      >
        <span className={`inline-block h-4 w-4 rounded-full transition-transform ${checked ? 'translate-x-6 bg-on-primary' : 'translate-x-1 bg-muted'}`} />
      </button>
      <span className="text-13.5 font-medium flex items-center gap-1.5">{children}</span>
    </label>
  );
}
