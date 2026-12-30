import { useCallback, useEffect, useState } from 'react';
import { Loader2, Plus, X } from 'lucide-react';
import { api } from '../services/api';
import type { BookType, BookTypeList } from '../types';
import { can } from '../utils/permissions';
import { useAuth } from './AuthProvider';
import { useToast } from './Toast';
import { Field } from './ui';

export const TYPE_NONE = '__NONE__';
export const TYPE_REQUIRED = 'Tür seçimi zorunludur.';
export const SHELF_REQUIRED = 'Raf numarası zorunludur.';

/** Kitap türlerini getirir (kitap formları ve liste filtreleri için) */
export function useTypes() {
  const [data, setData] = useState<BookTypeList | null>(null);
  const reload = useCallback(async () => {
    try {
      setData(await api.get<BookTypeList>('/api/types'));
    } catch {
      /* liste yüklenemezse form zorunlu alan uyarısı verir */
    }
  }, []);
  useEffect(() => {
    reload();
  }, [reload]);
  return { types: data?.items ?? [], noType: data?.none ?? 0, loaded: !!data, reload };
}

/** Kitap formlarındaki zorunlu tür seçimi. Yetkili kullanıcı listede olmayan türü formdan çıkmadan ekleyebilir. */
export function TypeSelect({
  id,
  value,
  onChange,
  types,
  loaded,
  onTypeAdded,
  error,
}: {
  id: string;
  /** Tür numarası (metin); boş = seçilmedi */
  value: string;
  onChange: (v: string) => void;
  types: Pick<BookType, 'id' | 'name'>[];
  loaded: boolean;
  onTypeAdded: () => Promise<void>;
  error?: string;
}) {
  const { user } = useAuth();
  const canAdd = can(user, 'kitap_duzenleme');
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const add = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      const r = await api.post<{ type: BookType; message: string }>('/api/types', { name });
      await onTypeAdded();
      onChange(String(r.type.id));
      toast.success(r.message);
      setName('');
      setAdding(false);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const hint = loaded && !types.length ? (canAdd ? 'Henüz tür yok. "Yeni Tür" ile ekleyin.' : 'Henüz tür yok. Türleri yönetici veya Kitap Düzenleme yetkisi olan personel ekler.') : undefined;
  return (
    <Field label="Tür" htmlFor={id} error={error} hint={hint}>
      <div className="flex gap-2">
        <select id={id} className="input min-w-0" value={value} onChange={(e) => onChange(e.target.value)} required aria-invalid={!!error} aria-describedby={error ? `${id}-hata` : undefined}>
          <option value="">Tür seçin</option>
          {types.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        {canAdd && !adding && (
          <button type="button" className="btn-secondary shrink-0" onClick={() => setAdding(true)}>
            <Plus size={16} /> Yeni Tür
          </button>
        )}
      </div>
      {adding && (
        <div className="flex gap-2 mt-2">
          <input
            className="input min-w-0"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              // Enter kitabı kaydetmez, yazılan türü ekler
              if (e.key === 'Enter') {
                e.preventDefault();
                add();
              }
            }}
            maxLength={60}
            autoFocus
            autoComplete="off"
            aria-label="Yeni tür adı"
            placeholder="Ör. Roman"
          />
          <button type="button" className="btn-primary shrink-0" onClick={add} disabled={busy || !name.trim()}>
            {busy ? <Loader2 size={16} className="animate-spin" /> : <Plus size={16} />} Ekle
          </button>
          <button type="button" className="btn-secondary shrink-0" onClick={() => setAdding(false)} aria-label="Yeni tür eklemekten vazgeç" title="Vazgeç">
            <X size={16} />
          </button>
        </div>
      )}
    </Field>
  );
}
