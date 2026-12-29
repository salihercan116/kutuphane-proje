import { forwardRef, useEffect, useImperativeHandle, useRef, type KeyboardEvent } from 'react';
import { ScanBarcode } from 'lucide-react';

interface Props {
  id?: string;
  value: string;
  onChange: (v: string) => void;
  /** Enter tuşuna basıldığında (barkod okuyucu Enter gönderir) çağrılır */
  onScan: (v: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  disabled?: boolean;
  /**
   * Sayfada hiçbir alan seçili değilken barkod okutulursa
   * karakterleri bu alana yönlendirir.
   */
  globalCapture?: boolean;
  large?: boolean;
}

export interface BarcodeInputHandle {
  focus: () => void;
}

function isEditable(el: EventTarget | null) {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

/**
 * USB HID (klavye modu) barkod okuyucu uyumlu giriş alanı.
 * Okuyucu karakterleri klavye gibi yazar ve sonunda Enter gönderir.
 * Enter yakalanır, form gönderilmez; yalnızca arama (onScan) tetiklenir.
 */
export const BarcodeInput = forwardRef<BarcodeInputHandle, Props>(function BarcodeInput(
  { id, value, onChange, onScan, placeholder, autoFocus, disabled, globalCapture = true, large = true },
  ref,
) {
  const inputRef = useRef<HTMLInputElement>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useImperativeHandle(ref, () => ({
    focus: () => {
      inputRef.current?.focus();
      inputRef.current?.select();
    },
  }));

  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  useEffect(() => {
    if (!globalCapture || disabled) return;
    // Başka bir metin alanına yapılan hızlı (okuyucu) girişini algılamak için tampon
    const burst = { target: null as HTMLInputElement | null, startValue: '', chars: '', last: 0 };
    const SCAN_GAP_MS = 40;

    const handler = (e: globalThis.KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      if (document.querySelector('[role="dialog"]')) return;
      const target = e.target;
      const now = performance.now();

      if (isEditable(target)) {
        if (target === inputRef.current || !(target instanceof HTMLInputElement) || target.type === 'password') return;
        // Başka bir alana okuyucu ile barkod girildiyse barkod alanına taşı
        if (e.key === 'Enter') {
          if (burst.target === target && burst.chars.length >= 4 && now - burst.last < 100) {
            e.preventDefault();
            e.stopPropagation();
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
            setter?.call(target, burst.startValue);
            target.dispatchEvent(new Event('input', { bubbles: true }));
            const code = burst.chars;
            onChangeRef.current(code);
            inputRef.current?.focus();
            onScanRef.current(code);
          }
          burst.target = null;
          burst.chars = '';
          return;
        }
        if (e.key.length === 1) {
          if (burst.target !== target || now - burst.last > SCAN_GAP_MS) {
            burst.target = target;
            burst.startValue = target.value;
            burst.chars = '';
          }
          burst.chars += e.key;
          burst.last = now;
        }
        return;
      }

      if (e.key.length !== 1 || e.key === ' ') return;
      // Odak boştayken okutulan ilk karakter: alanı temizle ve odağı al
      e.preventDefault();
      onChangeRef.current(e.key);
      inputRef.current?.focus();
    };
    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, [globalCapture, disabled]);

  const handleKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      const v = value.trim();
      if (v) onScan(v);
    }
  };

  return (
    <div className="relative">
      <ScanBarcode size={large ? 20 : 17} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted pointer-events-none" />
      <input
        ref={inputRef}
        id={id}
        type="text"
        inputMode="text"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        className={`input input-icon ${large ? 'input-lg' : ''} font-mono`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={handleKey}
        placeholder={placeholder ?? 'Barkodu okutun veya yazıp Enter tuşuna basın'}
        autoFocus={autoFocus}
        disabled={disabled}
        data-barcode-input="true"
      />
    </div>
  );
});
