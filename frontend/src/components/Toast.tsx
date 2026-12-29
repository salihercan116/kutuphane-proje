import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { playSound } from '../services/sound';

type ToastKind = 'success' | 'error' | 'warning' | 'info';
interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
}

interface ToastApi {
  success: (m: string) => void;
  error: (m: string) => void;
  warning: (m: string) => void;
  info: (m: string) => void;
}

const ToastContext = createContext<ToastApi | null>(null);
let seq = 0;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);

  const remove = useCallback((id: number) => setItems((l) => l.filter((t) => t.id !== id)), []);
  const push = useCallback(
    (kind: ToastKind, message: string) => {
      // Her hata bildirimi hata sesiyle birlikte verilir (ses ayarı kapalıysa çalmaz)
      if (kind === 'error') playSound('error');
      const id = ++seq;
      setItems((l) => [...l.slice(-3), { id, kind, message }]);
      setTimeout(() => remove(id), kind === 'error' || kind === 'warning' ? 6000 : 3500);
    },
    [remove],
  );

  const apiValue: ToastApi = {
    success: (m) => push('success', m),
    error: (m) => push('error', m),
    warning: (m) => push('warning', m),
    info: (m) => push('info', m),
  };

  const styles: Record<ToastKind, { cls: string; Icon: typeof Info }> = {
    success: { cls: 'border-success/40 text-success', Icon: CheckCircle2 },
    error: { cls: 'border-danger/40 text-danger', Icon: XCircle },
    warning: { cls: 'border-warn/50 text-warn', Icon: AlertTriangle },
    info: { cls: 'border-line text-ink', Icon: Info },
  };

  return (
    <ToastContext.Provider value={apiValue}>
      {children}
      <div className="fixed z-[100] top-4 right-4 w-[min(calc(100vw-2rem),calc(400px*var(--genislik)))] flex flex-col gap-2" aria-live="polite">
        {items.map((t) => {
          const { cls, Icon } = styles[t.kind];
          return (
            <div key={t.id} role="status" className={`flex items-start gap-3 bg-card border rounded px-4 py-3 shadow-pop ${cls}`}>
              <Icon size={18} className="mt-0.5 shrink-0" />
              <div className="flex-1 text-13.5 text-ink leading-snug">{t.message}</div>
              <button onClick={() => remove(t.id)} className="text-muted hover:text-ink" aria-label="Kapat">
                <X size={16} />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('ToastProvider eksik');
  return ctx;
}
