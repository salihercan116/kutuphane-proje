import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

interface ModalProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: 'sm' | 'confirm' | 'md' | 'lg' | 'xl';
  /** İşlem sürerken X ve Escape ile kapatmayı engeller */
  closeDisabled?: boolean;
}

const widths = { sm: 'max-w-md', confirm: 'max-w-[calc(540px*var(--genislik))]', md: 'max-w-xl', lg: 'max-w-3xl', xl: 'max-w-5xl' };

export function Modal({ open, title, onClose, children, footer, width = 'md', closeDisabled }: ModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef({ onClose, closeDisabled });
  closeRef.current = { onClose, closeDisabled };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !closeRef.current.closeDisabled) closeRef.current.onClose();
    };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    // Odak pencereye alınır: arkadaki alanlara (ör. barkod alanı) yazılmaz.
    // İçerideki bir öğe autoFocus ile odak aldıysa ona dokunulmaz.
    if (dialogRef.current && !dialogRef.current.contains(document.activeElement)) dialogRef.current.focus();
    // Odak tuzağı: pencere açıkken odak arka plandaki bir alana geçerse pencereye geri alınır
    // (iç içe açılan pencereler birbirini etkilemez).
    const onFocusIn = (e: FocusEvent) => {
      const t = e.target as Node | null;
      if (!dialogRef.current || !t || (t instanceof Element && t.closest('[role="dialog"]'))) return;
      dialogRef.current.focus();
    };
    document.addEventListener('focusin', onFocusIn);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center overlay p-3 sm:p-6 overflow-y-auto">
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`w-full ${widths[width]} bg-card text-ink rounded border border-line shadow-pop my-auto outline-none`}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-line">
          <h2 className="text-16 font-semibold">{title}</h2>
          <button onClick={onClose} disabled={closeDisabled} className="text-muted hover:text-ink p-1 disabled:opacity-40" aria-label="Kapat">
            <X size={18} />
          </button>
        </div>
        <div className="px-5 py-4 max-h-[70vh] overflow-y-auto">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 px-5 py-3 border-t border-line bg-subtle/60">{footer}</div>}
      </div>
    </div>
  );
}

interface ConfirmProps {
  open: boolean;
  title: string;
  message: ReactNode;
  /** Onaylanacak bir şey yoksa onay düğmesi kapalıdır */
  disabled?: boolean;
  confirmText: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

export function ConfirmDialog({ open, title, message, confirmText, danger, busy, disabled, onConfirm, onClose }: ConfirmProps) {
  return (
    <Modal
      open={open}
      title={title}
      onClose={onClose}
      width="sm"
      footer={
        <>
          <button className="btn-secondary" onClick={onClose} disabled={busy}>
            Vazgeç
          </button>
          <button className={danger ? 'btn-danger-solid' : 'btn-primary'} onClick={onConfirm} disabled={busy || disabled} autoFocus>
            {busy ? 'İşleniyor...' : confirmText}
          </button>
        </>
      }
    >
      <div className="text-13.5 leading-relaxed">{message}</div>
    </Modal>
  );
}

/** Etiket - değer satırı (detay görünümleri için) */
export function InfoGrid({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-1 sm:grid-cols-[calc(180px*var(--genislik))_1fr] border border-line rounded overflow-hidden">
      {rows.map(([k, v], i) => (
        <div key={k} className={`contents`}>
          <dt className={`px-3 py-2 bg-subtle text-13 font-semibold ${i ? 'border-t border-line' : ''}`}>{k}</dt>
          <dd className={`px-3 py-2 text-13.5 break-words ${i ? 'sm:border-t border-line' : ''}`}>{v}</dd>
        </div>
      ))}
    </dl>
  );
}
