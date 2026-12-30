import type { ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import type { Book, BookCondition, BookStatus, LoanDisplayStatus } from '../types';
import { fmtNumber } from '../services/format';

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-3 pb-5 mb-6 border-b border-line">
      <div className="min-w-0 flex-1">
        <h1 className="page-title">{title}</h1>
        {description && <p className="text-muted mt-1 text-13.5">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2 md:shrink-0 md:max-w-[60%] md:justify-end">{actions}</div>}
    </div>
  );
}

export type DisplayStatus = 'AVAILABLE' | 'LOANED' | 'DAMAGED' | 'LOST';

/** Ekranda gösterilen kitap durumu: fiziksel durum (hasarlı/kayıp) önceliklidir */
export function displayStatus(status: BookStatus, condition: BookCondition = 'GOOD'): DisplayStatus {
  if (condition === 'LOST') return 'LOST';
  if (condition === 'DAMAGED') return 'DAMAGED';
  return status === 'LOANED' ? 'LOANED' : 'AVAILABLE';
}

export const STATUS_LABEL: Record<DisplayStatus, string> = {
  AVAILABLE: 'Kütüphanede',
  LOANED: 'Ödünç Verildi',
  DAMAGED: 'Hasarlı',
  LOST: 'Kayıp',
};

export const CONDITION_LABEL: Record<BookCondition, string> = { GOOD: 'Sağlam', DAMAGED: 'Hasarlı', LOST: 'Kayıp' };

// Renkler yalnızca durum etiketlerinde kullanılır (her iki temada okunur)
const STATUS_STYLE: Record<DisplayStatus, [string, string]> = {
  AVAILABLE: ['text-success bg-success-soft border-success/30', 'bg-success'],
  LOANED: ['text-info bg-info-soft border-info/30', 'bg-info'],
  DAMAGED: ['text-orange bg-orange-soft border-orange/30', 'bg-orange'],
  LOST: ['text-danger bg-danger-soft border-danger/30', 'bg-danger'],
};

export function StatusPill({ status, label }: { status: DisplayStatus; label?: string }) {
  const [cls, dot] = STATUS_STYLE[status];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-12.5 font-medium whitespace-nowrap ${cls}`}>
      <span className={`shrink-0 w-1.5 h-1.5 rounded-full ${dot}`} /> {label ?? STATUS_LABEL[status]}
    </span>
  );
}

export function BookStatusBadge({ status, condition = 'GOOD' }: { status: BookStatus; condition?: BookCondition }) {
  const d = displayStatus(status, condition);
  return (
    <span className="inline-flex flex-wrap gap-1">
      <StatusPill status={d} />
      {(d === 'DAMAGED' || d === 'LOST') && status === 'LOANED' && <StatusPill status="LOANED" />}
    </span>
  );
}

export const SHELF_NONE = '__NONE__';
export const SHELF_NONE_LABEL = 'Raf Belirtilmemiş';

/** Raf numarası; boşsa "Raf Belirtilmemiş" */
export function ShelfText({ shelf, className = '' }: { shelf: string | null | undefined; className?: string }) {
  return shelf ? (
    <span className={`font-mono font-semibold ${className}`}>{shelf}</span>
  ) : (
    <span className={`text-muted italic ${className}`}>{SHELF_NONE_LABEL}</span>
  );
}

export const TYPE_NONE_LABEL = 'Tür Belirtilmemiş';

/** Kitap türü; boşsa "Tür Belirtilmemiş" */
export function TypeText({ type }: { type: Book['type'] }) {
  return type ? <span>{type.name}</span> : <span className="text-muted italic">{TYPE_NONE_LABEL}</span>;
}

export function LoanStatusBadge({ status, days }: { status: LoanDisplayStatus; days?: number }) {
  if (status === 'RETURNED')
    return (
      <span className="inline-flex items-center gap-1.5 text-13 font-medium text-success">
        <span className="shrink-0 w-2 h-2 rounded-full bg-success" /> İade Edildi
      </span>
    );
  if (status === 'OVERDUE')
    return (
      <span className="inline-flex items-center gap-1.5 text-13 font-semibold text-danger whitespace-nowrap">
        <span className="shrink-0 w-2 h-2 rounded-full bg-danger" /> İade Süresi Geçti{days ? ` (${days} gün)` : ''}
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1.5 text-13 font-medium text-ink">
      <span className="shrink-0 w-2 h-2 rounded-full bg-ink" /> Öğrencide
    </span>
  );
}

export function Pagination({
  page,
  totalPages,
  total,
  pageSize,
  onPage,
  onPageSize,
}: {
  page: number;
  totalPages: number;
  total: number;
  pageSize: number;
  onPage: (p: number) => void;
  onPageSize: (s: number) => void;
}) {
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mt-4 text-13 text-muted">
      <div className="flex items-center gap-2">
        <span>Sayfa başına</span>
        <select className="input h-8 w-20 py-0" value={pageSize} onChange={(e) => onPageSize(Number(e.target.value))} aria-label="Sayfa başına kayıt">
          {[25, 50, 100].map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
        <span>
          {fmtNumber(from)}–{fmtNumber(to)} / {fmtNumber(total)} kayıt
        </span>
      </div>
      <div className="flex items-center gap-2">
        <button className="btn-secondary btn-sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          <ChevronLeft size={15} /> Önceki
        </button>
        <span className="text-ink font-medium px-1">
          {page} / {totalPages}
        </span>
        <button className="btn-secondary btn-sm" disabled={page >= totalPages} onClick={() => onPage(page + 1)}>
          Sonraki <ChevronRight size={15} />
        </button>
      </div>
    </div>
  );
}

export function Spinner({ label = 'Yükleniyor...' }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 text-muted text-13.5 py-6 justify-center">
      <Loader2 size={18} className="animate-spin" /> {label}
    </div>
  );
}

export function EmptyRow({ colSpan, text }: { colSpan: number; text: string }) {
  return (
    <tr>
      <td colSpan={colSpan} className="text-center text-muted py-10">
        {text}
      </td>
    </tr>
  );
}

export function Field({
  label,
  htmlFor,
  children,
  hint,
  optional,
  error,
}: {
  label: string;
  htmlFor?: string;
  children: ReactNode;
  hint?: string;
  optional?: boolean;
  /** Alanın altında gösterilen uyarı */
  error?: string;
}) {
  return (
    <div>
      <label className="label" htmlFor={htmlFor}>
        {label} {optional ? <span className="text-muted font-normal">(isteğe bağlı)</span> : <span className="text-danger">*</span>}
      </label>
      {children}
      {error && (
        <p id={htmlFor && `${htmlFor}-hata`} role="alert" className="text-13 font-medium text-danger mt-1">
          {error}
        </p>
      )}
      {hint && <p className="text-12 text-muted mt-1">{hint}</p>}
    </div>
  );
}

/** Sade etiket-değer listesi */
export function InfoGridInline({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="border border-line rounded divide-y divide-line">
      {rows.map(([k, v]) => (
        <div key={k} className="flex gap-4 px-3 py-2 text-13.5">
          <dt className="w-36 shrink-0 text-muted">{k}</dt>
          <dd className="font-medium break-words min-w-0">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Notice({ kind, children }: { kind: 'success' | 'error' | 'warning' | 'info'; children: ReactNode }) {
  const cls = {
    success: 'border-success/40 bg-success-soft text-success',
    error: 'border-danger/40 bg-danger-soft text-danger',
    warning: 'border-warn/50 bg-warn-soft text-warn',
    info: 'border-line bg-subtle text-ink',
  }[kind];
  return <div className={`border rounded px-4 py-3 text-13.5 ${cls}`}>{children}</div>;
}
