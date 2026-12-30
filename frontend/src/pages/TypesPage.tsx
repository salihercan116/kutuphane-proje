import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Eye, Loader2, Pencil, Plus, Save, Trash2 } from 'lucide-react';
import { api, qs } from '../services/api';
import { fmtNumber } from '../services/format';
import { playSound } from '../services/sound';
import type { BookType, BookTypeList } from '../types';
import { TYPE_NONE } from '../components/TypeSelect';
import { ConfirmDialog, Modal } from '../components/Modal';
import { EmptyRow, Field, Notice, PageHeader, Spinner, TYPE_NONE_LABEL } from '../components/ui';
import { useToast } from '../components/Toast';
import { TableWrap } from '../components/TableWrap';

/** TÜRLER — kitap türlerinin listesi (Roman, Hikâye, Şiir …) */
export default function TypesPage() {
  const [data, setData] = useState<BookTypeList | null>(null);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<BookType | null>(null);
  const [del, setDel] = useState<BookType | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const toast = useToast();

  const load = useCallback(async () => {
    setError('');
    try {
      setData(await api.get<BookTypeList>('/api/types'));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      const r = await api.post<{ message: string }>('/api/types', { name });
      playSound('success');
      toast.success(r.message);
      setName('');
      await load();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
      nameRef.current?.focus();
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      toast.success((await api.del<{ message: string }>(`/api/types/${del!.id}`)).message);
      load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setDel(null);
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHeader title="Türler" description="Kitap eklerken seçilen türleri buradan yönetin (ör. Roman, Hikâye, Şiir, Tarih)." />

      {error && <Notice kind="error">{error}</Notice>}
      {!data && !error && <Spinner />}

      {data && (
        <>
          <div className="flex flex-wrap items-end justify-between gap-3 mb-4">
            <form onSubmit={add} className="w-full max-w-md">
              <label className="label" htmlFor="yeni-tur">
                Yeni tür ekle
              </label>
              <div className="flex gap-2">
                <input ref={nameRef} id="yeni-tur" className="input min-w-0" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="off" placeholder="Ör. Roman" />
                <button type="submit" className="btn-primary shrink-0" disabled={busy || !name.trim()}>
                  <Plus size={16} /> Ekle
                </button>
              </div>
            </form>
            {data.none > 0 && (
              <Link className="text-13.5 underline" to={`/kitaplar${qs({ tur: TYPE_NONE })}`}>
                {TYPE_NONE_LABEL}: {fmtNumber(data.none)} kitap
              </Link>
            )}
          </div>

          <TableWrap>
            <table className="table">
              <thead>
                <tr>
                  <th>Tür</th>
                  <th className="text-right">Kitap Sayısı</th>
                  <th className="text-right">İşlemler</th>
                </tr>
              </thead>
              <tbody>
                {data.items.length === 0 && <EmptyRow colSpan={3} text="Henüz tür yok. Yukarıdaki alandan ekleyin." />}
                {data.items.map((t) => (
                  <tr key={t.id}>
                    <td className="font-medium">{t.name}</td>
                    <td className="text-right tabular-nums">{fmtNumber(t.bookCount)}</td>
                    <td>
                      <div className="flex justify-end gap-1.5">
                        <Link className="btn-secondary btn-sm" to={`/kitaplar${qs({ tur: t.id })}`} title="Bu türdeki kitapları listele">
                          <Eye size={15} /> <span className="hidden xl:inline">Kitaplar</span>
                        </Link>
                        <button className="btn-secondary btn-sm" onClick={() => setEdit(t)} title="Düzenle">
                          <Pencil size={15} /> <span className="hidden xl:inline">Düzenle</span>
                        </button>
                        <button
                          className="btn-danger btn-sm"
                          onClick={() => setDel(t)}
                          disabled={t.bookCount > 0}
                          title={t.bookCount ? 'Kitaplarda kullanılan tür silinemez' : 'Sil'}
                        >
                          <Trash2 size={15} /> <span className="hidden xl:inline">Sil</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </>
      )}

      {edit && (
        <TypeEditModal
          type={edit}
          onClose={() => setEdit(null)}
          onSaved={() => {
            setEdit(null);
            load();
          }}
        />
      )}
      <ConfirmDialog
        open={!!del}
        title="Türü Sil"
        danger
        busy={busy}
        confirmText="Türü Sil"
        onClose={() => setDel(null)}
        onConfirm={remove}
        message={
          <p>
            <b>{del?.name}</b> türü silinecek. Bu türde kitap bulunmuyor. Devam etmek istiyor musunuz?
          </p>
        }
      />
    </div>
  );
}

function TypeEditModal({ type, onClose, onSaved }: { type: BookType; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(type.name);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const save = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!name.trim()) return setError('Tür adı zorunludur.');
    setBusy(true);
    setError('');
    try {
      toast.success((await api.put<{ message: string }>(`/api/types/${type.id}`, { name })).message);
      onSaved();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title="Türü Düzenle"
      onClose={onClose}
      closeDisabled={busy}
      footer={
        <>
          <button className="btn-secondary" onClick={onClose} disabled={busy}>
            Vazgeç
          </button>
          <button className="btn-primary" onClick={() => save()} disabled={busy}>
            {busy ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} Kaydet
          </button>
        </>
      }
    >
      <form onSubmit={save} noValidate>
        <Field label="Tür Adı" htmlFor="tur-ad" error={error} hint={type.bookCount ? `Ad, bu türdeki ${fmtNumber(type.bookCount)} kitapta da değişir.` : undefined}>
          <input id="tur-ad" className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoFocus autoComplete="off" aria-invalid={!!error} />
        </Field>
      </form>
    </Modal>
  );
}
