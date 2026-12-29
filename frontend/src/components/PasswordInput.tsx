import { useLayoutEffect, useRef, useState, type InputHTMLAttributes } from 'react';
import { Eye, EyeOff } from 'lucide-react';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & {
  id: string;
  /** Dış kapsayıcının sınıfı (ör. genişlik sınırı: max-w-sm) */
  wrapperClassName?: string;
};

/**
 * Şifre alanı: sağ uçtaki göz simgesiyle şifre gösterilir / gizlenir.
 * - Varsayılan olarak gizlidir; görünürlük durumu her alan için ayrı tutulur ve hiçbir yere kaydedilmez
 *   (sayfa yeniden açıldığında şifre yine gizli gelir).
 * - Düğme type="button" olduğundan formu göndermez; yazılan değer ve imleç konumu korunur.
 * - Yalnızca görünümü değiştirir; şifrenin gönderilmesi ve doğrulanması mevcut giriş sistemiyle aynıdır.
 */
export function PasswordInput({ id, className = '', wrapperClassName = '', disabled, ...rest }: Props) {
  const [visible, setVisible] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const selection = useRef<{ start: number | null; end: number | null; focused: boolean } | null>(null);

  // Tür değiştiğinde bazı tarayıcılar imleci başa alır; imleç ve seçim geri yüklenir
  useLayoutEffect(() => {
    const sel = selection.current;
    const el = inputRef.current;
    if (!sel || !el) return;
    selection.current = null;
    if (sel.focused) {
      el.focus();
      if (sel.start != null && sel.end != null) el.setSelectionRange(sel.start, sel.end);
    }
  }, [visible]);

  const toggle = () => {
    const el = inputRef.current;
    selection.current = el
      ? { start: el.selectionStart, end: el.selectionEnd, focused: document.activeElement === el }
      : null;
    setVisible((v) => !v);
  };

  const label = visible ? 'Şifreyi Gizle' : 'Şifreyi Göster';

  return (
    <div className={`relative ${wrapperClassName}`}>
      <input
        {...rest}
        id={id}
        ref={inputRef}
        type={visible ? 'text' : 'password'}
        disabled={disabled}
        className={`input password-input pr-11 ${className}`}
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
      />
      <button
        type="button"
        onClick={toggle}
        // Fareyle tıklamada odak şifre alanında kalır (klavye ile Tab + Enter/Boşluk da çalışır)
        onMouseDown={(e) => e.preventDefault()}
        disabled={disabled}
        aria-label={label}
        aria-pressed={visible}
        aria-controls={id}
        title={label}
        data-testid={`${id}-goster`}
        className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r text-muted hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ink disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {visible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
      </button>
    </div>
  );
}
