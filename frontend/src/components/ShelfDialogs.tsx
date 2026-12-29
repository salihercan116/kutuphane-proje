import { useState } from 'react';
import { Loader2, Save } from 'lucide-react';
import { api } from '../services/api';
import { playSound } from '../services/sound';
import { Modal, ConfirmDialog } from './Modal';
import { Field, Notice } from './ui';
import { normalizeShelfInput } from './ShelfInput';
import { useToast } from './Toast';

type ShelfRef = { id: number; number: string; description: string | null; total?: number };

/** Yeni raf oluşturma veya raf numarası/açıklaması düzenleme penceresi */
export function ShelfFormModal({ shelf, onClose, onSaved }: { shelf: ShelfRef | null; onClose: () => void; onSaved: (number: string) => void }) {
  const editing = !!shelf;
  const [number, setNumber] = useState(shelf?.number ?? '');
  const [description, setDescription] = useState(shelf?.description ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const save = async () => {
    setError('');
    const n = number.trim();
    if (!n) {
      setError('Raf numarası zorunludur.');
      return;
    }
    setBusy(true);
    try {
      const body = { number: n, description: description.trim() || null };
      const r = editing
        ? await api.patch<{ message: string; shelf: { number: string } }>(`/api/shelves/${shelf!.id}`, body)
        : await api.post<{ message: string; shelf: { number: string } }>('/api/shelves', body);
      playSound('success');
      toast.success(r.message);
      onSaved(r.shelf.number);
    } catch (e) {
      setError((e as Error).message);
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const renaming = editing && number.trim() && number.trim() !== shelf!.number;

  return (
    <Modal
      open
      title={editing ? 'Rafı Düzenle' : 'Yeni Raf Oluştur'}
      onClose={onClose}
      closeDisabled={busy}
      footer={
        <>
          <button className="btn-secondary" onClick={onClose} disabled={busy}>
            Vazgeç
          </button>
          <button className="btn-primary" onClick={save} disabled={busy}>
            {busy ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} {editing ? 'Kaydet' : 'Rafı Oluştur'}
          </button>
        </>
      }
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <Field label="Raf Numarası" htmlFor="shelf-no" hint="Harf ve rakam kullanılabilir (ör. 1, A1, B-05, RAF-12). Raf numaraları benzersizdir.">
          <input
            id="shelf-no"
            className="input font-mono"
            value={number}
            onChange={(e) => setNumber(normalizeShelfInput(e.target.value))}
            maxLength={30}
            autoComplete="off"
            spellCheck={false}
            autoFocus
          />
        </Field>
        <Field label="Raf Açıklaması" htmlFor="shelf-desc" optional>
          <input id="shelf-desc" className="input" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={200} placeholder="Ör. Hikâye kitapları, 1. kat giriş" />
        </Field>
        {renaming && (shelf!.total ?? 0) > 0 && (
          <Notice kind="info">
            Raf numarası değiştiğinde bu rafa kayıtlı <b>{shelf!.total}</b> kitabın raf numarası da <b className="font-mono">{number.trim()}</b> olarak güncellenir.
            Tamamlanmış sayımların geçmiş bilgileri değişmez.
          </Notice>
        )}
        {error && <Notice kind="error">{error}</Notice>}
        <button type="submit" className="hidden" aria-hidden tabIndex={-1} />
      </form>
    </Modal>
  );
}

/** Raf silme onayı (içinde kitap bulunan raf sunucu tarafından da reddedilir) */
export function ShelfDeleteDialog({ shelf, onClose, onDeleted }: { shelf: ShelfRef; onClose: () => void; onDeleted: () => void }) {
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const hasBooks = (shelf.total ?? 0) > 0;
  const run = async () => {
    setBusy(true);
    try {
      const r = await api.del<{ message: string }>(`/api/shelves/${shelf.id}`);
      playSound('success');
      toast.success(r.message);
      onDeleted();
    } catch (e) {
      toast.error((e as Error).message);
      onClose();
    } finally {
      setBusy(false);
    }
  };
  return (
    <ConfirmDialog
      open
      title="Rafı Sil"
      danger
      busy={busy}
      confirmText="Rafı Sil"
      onClose={onClose}
      onConfirm={run}
      message={
        hasBooks ? (
          <p>
            <b className="font-mono">{shelf.number}</b> numaralı rafta <b>{shelf.total}</b> kitap bulunuyor. İçinde kitap bulunan raf silinemez; önce kitapları başka
            rafa taşıyın.
          </p>
        ) : (
          <p>
            <b className="font-mono">{shelf.number}</b> numaralı raf silinecek. Rafta kitap bulunmuyor. Devam etmek istiyor musunuz?
          </p>
        )
      }
    />
  );
}
