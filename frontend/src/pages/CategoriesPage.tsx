import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Eye, Loader2, Pencil, Plus, RefreshCw, Save, Search, Trash2, X } from 'lucide-react';
import { api, qs } from '../services/api';
import { fmtNumber } from '../services/format';
import { playSound } from '../services/sound';
import { normalizeSearchText } from '../services/text';
import type { Category, CategoryList } from '../types';
import { CATEGORY_NONE, CATEGORY_NONE_LABEL } from '../components/CategorySelect';
import { ConfirmDialog, Modal } from '../components/Modal';
import { EmptyRow, Field, Notice, PageHeader, Spinner } from '../components/ui';
import { useToast } from '../components/Toast';
import { TableWrap } from '../components/TableWrap';

/** KATEGORİ YÖNETİMİ — kategoriler ve her kategorinin türleri (Edebiyat → Roman, Hikâye, Şiir) */
export default function CategoriesPage() {
  const [data, setData] = useState<CategoryList | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [form, setForm] = useState<Category | 'new' | null>(null);
  const [del, setDel] = useState<Category | null>(null);

  const load = useCallback(async () => {
    setError('');
    try {
      setData(await api.get<CategoryList>('/api/categories'));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const items = useMemo(() => {
    const tokens = normalizeSearchText(q).split(' ').filter(Boolean);
    return (data?.items ?? []).filter((c) => {
      const hay = normalizeSearchText([c.name, ...c.types.map((t) => t.name)].join(' '));
      return tokens.every((t) => hay.includes(t));
    });
  }, [data, q]);

  const done = () => {
    setForm(null);
    setDel(null);
    load();
  };

  return (
    <div>
      <PageHeader
        title="Kategori Yönetimi"
        description="Kitap kategorilerini ve her kategorinin türlerini tanımlayın (ör. Edebiyat → Roman, Hikâye, Şiir)."
        actions={
          <>
            <button className="btn-secondary" onClick={load}>
              <RefreshCw size={16} /> Yenile
            </button>
            <button className="btn-primary" onClick={() => setForm('new')}>
              <Plus size={16} /> Yeni Kategori
            </button>
          </>
        }
      />

      {error && <Notice kind="error">{error}</Notice>}
      {!data && !error && <Spinner />}

      {data && (
        <>
          <div className="flex flex-wrap items-end justify-between gap-3 mb-4">
            <div className="w-full max-w-sm">
              <label className="label" htmlFor="kategori-ara">
                Kategori veya tür ara
              </label>
              <div className="relative">
                <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted pointer-events-none" />
                <input id="kategori-ara" className="input input-icon" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
              </div>
            </div>
            <Link className="text-13.5 underline" to={`/kitaplar${qs({ kategori: CATEGORY_NONE })}`}>
              {CATEGORY_NONE_LABEL}: {fmtNumber(data.none)} kitap
            </Link>
          </div>

          <TableWrap>
            <table className="table">
              <thead>
                <tr>
                  <th>Kategori</th>
                  <th>Türler</th>
                  <th className="text-right">Kitap Sayısı</th>
                  <th className="text-right">İşlemler</th>
                </tr>
              </thead>
              <tbody>
                {items.length === 0 && (
                  <EmptyRow colSpan={4} text={data.items.length ? 'Aramanıza uygun kategori bulunamadı.' : 'Henüz kategori yok. "Yeni Kategori" ile ekleyin.'} />
                )}
                {items.map((c) => (
                  <tr key={c.id}>
                    <td className="font-medium">{c.name}</td>
                    <td>
                      {c.types.length ? (
                        <div className="flex flex-wrap gap-1.5">
                          {c.types.map((t) => (
                            <span key={t.id} className="border border-line rounded px-2 py-0.5 text-13 bg-subtle">
                              {t.name} <span className="text-muted tabular-nums">({fmtNumber(t.bookCount)})</span>
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-muted italic">Tür eklenmemiş</span>
                      )}
                    </td>
                    <td className="text-right tabular-nums">{fmtNumber(c.bookCount)}</td>
                    <td>
                      <div className="flex justify-end gap-1.5">
                        <Link className="btn-secondary btn-sm" to={`/kitaplar${qs({ kategori: c.id })}`} title="Bu kategorideki kitapları listele">
                          <Eye size={15} /> <span className="hidden xl:inline">Kitaplar</span>
                        </Link>
                        <button className="btn-secondary btn-sm" onClick={() => setForm(c)} title="Düzenle">
                          <Pencil size={15} /> <span className="hidden xl:inline">Düzenle</span>
                        </button>
                        <button
                          className="btn-danger btn-sm"
                          onClick={() => setDel(c)}
                          disabled={c.bookCount > 0}
                          title={c.bookCount ? 'Kitaplarda kullanılan kategori silinemez' : 'Sil'}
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

      {form && <CategoryFormModal category={form === 'new' ? null : form} onClose={() => setForm(null)} onSaved={done} />}
      {del && <CategoryDeleteDialog category={del} onClose={() => setDel(null)} onDeleted={done} />}
    </div>
  );
}

type TypeRow = { id?: number; name: string; bookCount: number };

/** Kategori ekleme/düzenleme penceresi: kategori adı ve tür listesi birlikte kaydedilir */
function CategoryFormModal({ category, onClose, onSaved }: { category: Category | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(category?.name ?? '');
  const [types, setTypes] = useState<TypeRow[]>(category?.types ?? []);
  const [newType, setNewType] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  /** "Roman, Hikâye, Şiir" gibi virgülle yazılan türler ayrı ayrı eklenir; listede olanlar yinelenmez */
  const withNewTypes = (): TypeRow[] => {
    const out = [...types];
    for (const part of newType.split(/[,;]/)) {
      const n = part.trim().replace(/\s+/g, ' ');
      if (n && !out.some((t) => normalizeSearchText(t.name) === normalizeSearchText(n))) out.push({ name: n, bookCount: 0 });
    }
    return out;
  };
  const addTypes = () => {
    setTypes(withNewTypes());
    setNewType('');
  };

  const save = async () => {
    setError('');
    if (!name.trim()) {
      setError('Kategori adı zorunludur.');
      return;
    }
    // Alana yazılıp "Ekle"ye basılmadan bırakılan tür de kaydedilir
    const list = withNewTypes();
    if (list.some((t) => !t.name.trim())) {
      setError('Tür adı boş bırakılamaz. Kullanmadığınız türü listeden çıkarın.');
      return;
    }
    setBusy(true);
    try {
      const body = { name, types: list.map(({ id, name: n }) => ({ id, name: n })) };
      const r = category
        ? await api.put<{ message: string }>(`/api/categories/${category.id}`, body)
        : await api.post<{ message: string }>('/api/categories', body);
      playSound('success');
      toast.success(r.message);
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title={category ? 'Kategoriyi Düzenle' : 'Yeni Kategori'}
      onClose={onClose}
      closeDisabled={busy}
      footer={
        <>
          <button className="btn-secondary" onClick={onClose} disabled={busy}>
            Vazgeç
          </button>
          <button className="btn-primary" onClick={save} disabled={busy}>
            {busy ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} Kaydet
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
        <Field label="Kategori Adı" htmlFor="kategori-ad">
          <input id="kategori-ad" className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoFocus autoComplete="off" placeholder="Ör. Edebiyat" />
        </Field>
        <Field label="Tür" htmlFor="kategori-tur" optional hint="Birden fazla türü virgülle ayırarak ekleyebilirsiniz. Kitaplarda kullanılan tür silinemez, adı değiştirilebilir.">
          <div className="flex gap-2">
            <input
              id="kategori-tur"
              className="input"
              value={newType}
              onChange={(e) => setNewType(e.target.value)}
              onKeyDown={(e) => {
                // Enter kategoriyi kaydetmez, yazılan türü listeye ekler
                if (e.key === 'Enter' && newType.trim()) {
                  e.preventDefault();
                  addTypes();
                }
              }}
              maxLength={300}
              autoComplete="off"
              placeholder="Ör. Roman, Hikâye, Şiir"
            />
            <button type="button" className="btn-secondary shrink-0" onClick={addTypes} disabled={!newType.trim()}>
              <Plus size={16} /> Ekle
            </button>
          </div>
        </Field>
        {types.length > 0 && (
          <ul className="space-y-2" aria-label="Türler">
            {types.map((t, i) => (
              <li key={t.id ?? `yeni-${i}`} className="flex items-center gap-2">
                <input
                  className="input"
                  value={t.name}
                  aria-label={`${i + 1}. tür`}
                  maxLength={60}
                  onChange={(e) => setTypes((l) => l.map((x, k) => (k === i ? { ...x, name: e.target.value } : x)))}
                />
                <button
                  type="button"
                  className="btn-secondary shrink-0"
                  onClick={() => setTypes((l) => l.filter((_, k) => k !== i))}
                  disabled={t.bookCount > 0}
                  title={t.bookCount ? `${fmtNumber(t.bookCount)} kitapta kullanılıyor; silinemez` : 'Türü çıkar'}
                  aria-label={`${t.name} türünü çıkar`}
                >
                  <X size={16} />
                </button>
              </li>
            ))}
          </ul>
        )}
        {error && <Notice kind="error">{error}</Notice>}
        <button type="submit" className="hidden" aria-hidden tabIndex={-1} />
      </form>
    </Modal>
  );
}

function CategoryDeleteDialog({ category, onClose, onDeleted }: { category: Category; onClose: () => void; onDeleted: () => void }) {
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const run = async () => {
    setBusy(true);
    try {
      const r = await api.del<{ message: string }>(`/api/categories/${category.id}`);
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
      title="Kategoriyi Sil"
      danger
      busy={busy}
      confirmText="Kategoriyi Sil"
      onClose={onClose}
      onConfirm={run}
      message={
        <p>
          <b>{category.name}</b> kategorisi{category.types.length ? ` ve ${category.types.length} türü` : ''} silinecek. Bu kategoride kitap bulunmuyor. Devam etmek
          istiyor musunuz?
        </p>
      }
    />
  );
}
