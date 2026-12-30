import { forwardRef, useCallback, useEffect, useState } from 'react';
import { api } from '../services/api';
import type { ShelfList } from '../types';

/** Kayıtlı rafları getirir (arama, filtre ve öneri listeleri için) */
export function useShelves() {
  const [data, setData] = useState<ShelfList | null>(null);
  const reload = useCallback(async () => {
    try {
      setData(await api.get<ShelfList>('/api/books/shelves'));
    } catch {
      /* öneri listesi olmadan da çalışır */
    }
  }, []);
  useEffect(() => {
    reload();
  }, [reload]);
  return { shelves: data?.shelves ?? [], noShelf: data?.noShelf ?? 0, loaded: !!data, reload };
}

/** Raf numarası yazımı: büyük harf (Türkçe), sadeleştirilmiş */
export const normalizeShelfInput = (v: string) => v.toLocaleUpperCase('tr-TR').replace(/\s{2,}/g, ' ');

interface Props {
  id: string;
  value: string;
  onChange: (v: string) => void;
  shelves: { shelf: string; count: number }[];
  placeholder?: string;
  autoFocus?: boolean;
  large?: boolean;
  /** Zorunlu alan boş bırakıldı */
  invalid?: boolean;
  required?: boolean;
}

/** Raf numarası alanı; kayıtlı raflar öneri olarak listelenir, yeni raf da yazılabilir */
export const ShelfInput = forwardRef<HTMLInputElement, Props>(function ShelfInput(
  { id, value, onChange, shelves, placeholder = 'Ör. 1, A1, B-05, RAF-12', autoFocus, large, invalid, required },
  ref,
) {
  return (
    <>
      <input
        ref={ref}
        id={id}
        className={`input font-mono ${large ? 'input-lg' : ''}`}
        list={`${id}-liste`}
        value={value}
        onChange={(e) => onChange(normalizeShelfInput(e.target.value))}
        maxLength={30}
        autoComplete="off"
        spellCheck={false}
        placeholder={placeholder}
        autoFocus={autoFocus}
        required={required}
        aria-invalid={invalid}
        aria-describedby={invalid ? `${id}-hata` : undefined}
      />
      <datalist id={`${id}-liste`}>
        {shelves.map((s) => (
          <option key={s.shelf} value={s.shelf}>
            {s.count} kitap
          </option>
        ))}
      </datalist>
    </>
  );
});
