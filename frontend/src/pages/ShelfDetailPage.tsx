import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRightLeft, BookPlus, ClipboardCheck, Download, Eye, Loader2, Pencil, Play, Printer, Search, Trash2 } from 'lucide-react';
import { api, ApiError, download, qs } from '../services/api';
import { playSound } from '../services/sound';
import { fmtNumber } from '../services/format';
import { normalizeSearchText } from '../services/text';
import type { Book, InventoryDetail, ShelfDetail } from '../types';
import { BookStatusBadge, EmptyRow, Notice, PageHeader, SHELF_NONE, SHELF_NONE_LABEL, ShelfText, Spinner } from '../components/ui';
import { InfoGrid, Modal } from '../components/Modal';
import { ShelfInput, normalizeShelfInput, useShelves } from '../components/ShelfInput';
import { ShelfDeleteDialog, ShelfFormModal } from '../components/ShelfDialogs';
import { useToast } from '../components/Toast';
import { useAuth } from '../components/AuthProvider';
import { can, isAdmin } from '../utils/permissions';
import { ShelfBar, ShelfStats } from './ShelvesPage';
import { TableWrap } from '../components/TableWrap';

export default function ShelfDetailPage() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const canAdd = can(user, 'kitap_ekleme');
  const canEdit = can(user, 'kitap_duzenleme');
  const [data, setData] = useState<ShelfDetail | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [moveOpen, setMoveOpen] = useState(false);
  const [edit, setEdit] = useState(false);
  const [del, setDel] = useState(false);
  const [busy, setBusy] = useState('');
  const navigate = useNavigate();
  const toast = useToast();

  const load = useCallback(async () => {
    setError('');
    try {
      const d = await api.get<ShelfDetail>(`/api/shelves/${encodeURIComponent(id)}`);
      setData(d);
      // Artık bu rafta olmayan kitaplar seçimden çıkarılır
      setSelected((sel) => new Set([...sel].filter((x) => d.books.some((b) => b.id === x))));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  const books = useMemo(() => {
    if (!data) return [];
    const tokens = normalizeSearchText(q).split(' ').filter(Boolean);
    if (!tokens.length) return data.books;
    return data.books.filter((b) => {
      const hay = normalizeSearchText(`${b.name} ${b.author} ${b.barcode}`);
      return tokens.every((t) => hay.includes(t));
    });
  }, [data, q]);

  const shelfNumber = data?.shelf?.number ?? null;
  const shelfParam = shelfNumber ?? SHELF_NONE;
  const allVisibleSelected = books.length > 0 && books.every((b) => selected.has(b.id));

  const toggleAll = () => {
    setSelected((sel) => {
      const next = new Set(sel);
      if (allVisibleSelected) books.forEach((b) => next.delete(b.id));
      else books.forEach((b) => next.add(b.id));
      return next;
    });
  };

  const toggle = (bookId: number) =>
    setSelected((sel) => {
      const next = new Set(sel);
      if (next.has(bookId)) next.delete(bookId);
      else next.add(bookId);
      return next;
    });

  const startCount = async () => {
    if (!shelfNumber) return;
    if (data?.openCount) {
      navigate(`/kitap-sayimi/${data.openCount.id}`);
      return;
    }
    setBusy('count');
    try {
      const r = await api.post<InventoryDetail & { message: string }>('/api/inventory', { scope: 'SHELF', shelfNumber });
      toast.success(r.message);
      navigate(`/kitap-sayimi/${r.count.id}`);
    } catch (e) {
      toast.error((e as Error).message);
      if (e instanceof ApiError && e.status === 409) load();
    } finally {
      setBusy('');
    }
  };

  const excel = async () => {
    setBusy('excel');
    try {
      toast.success(`${await download(`/api/reports${qs({ type: 'inventory', shelf: shelfParam })}`)} indirildi.`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  if (error)
    return (
      <div>
        <BackLink />
        <Notice kind="error">{error}</Notice>
      </div>
    );
  if (!data) return <Spinner />;

  const title = data.shelf ? `Raf ${data.shelf.number}` : `${SHELF_NONE_LABEL} Kitaplar`;
  const selectedBooks = data.books.filter((b) => selected.has(b.id));

  return (
    <div>
      <BackLink />
      <PageHeader
        title={title}
        description={data.shelf ? data.shelf.description || 'Bu rafa kayıtlı kitaplar' : canEdit ? 'Raf numarası girilmemiş kitaplar. Kitapları seçip bir rafa taşıyabilirsiniz.' : 'Raf numarası girilmemiş kitaplar.'}
        actions={
          canEdit &&
          data.shelf && (
            <>
              <button className="btn-secondary" onClick={() => setEdit(true)}>
                <Pencil size={16} /> Düzenle
              </button>
              <button
                className="btn-danger"
                onClick={() => setDel(true)}
                disabled={data.counts.total > 0}
                title={data.counts.total > 0 ? 'İçinde kitap bulunan raf silinemez' : 'Rafı sil'}
              >
                <Trash2 size={16} /> Rafı Sil
              </button>
            </>
          )
        }
      />

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,calc(560px*var(--genislik)))_minmax(calc(220px*var(--genislik)),1fr)] gap-4 mb-5">
        <ShelfStats counts={data.counts} />
        <div className="border border-line rounded p-3 flex flex-col justify-center">
          <ShelfBar counts={data.counts} />
        </div>
      </div>

      {canEdit && data.openCount && (
        <div className="mb-4">
          <Notice kind="info">
            Bu rafı kapsayan devam eden bir kitap sayımı var ({data.openCount.scope === 'ALL' ? 'Tüm Kütüphane' : `Raf ${data.openCount.shelfNumber}`}).{' '}
            <Link to={`/kitap-sayimi/${data.openCount.id}`} className="underline font-medium">
              Sayım ekranını aç
            </Link>
          </Notice>
        </div>
      )}

      <div className="flex flex-wrap gap-2 mb-5">
        {canAdd && (
          <button className="btn-primary" onClick={() => navigate(shelfNumber ? `/kitap-gir${qs({ raf: shelfNumber })}` : '/kitap-gir')}>
            <BookPlus size={16} /> {shelfNumber ? 'Bu Rafa Kitap Ekle' : 'Kitap Ekle'}
          </button>
        )}
        {canEdit && shelfNumber && (
          <button className="btn-secondary" onClick={startCount} disabled={busy === 'count' || (!data.openCount && data.counts.total === 0)} title={data.counts.total === 0 ? 'Rafta sayılacak kitap yok' : undefined}>
            {busy === 'count' ? <Loader2 size={16} className="animate-spin" /> : data.openCount ? <Play size={16} /> : <ClipboardCheck size={16} />}{' '}
            {data.openCount ? 'Sayıma Devam Et' : 'Raf Sayımı Başlat'}
          </button>
        )}
        {isAdmin(user) && (
          <button className="btn-secondary" onClick={excel} disabled={busy === 'excel'}>
            {busy === 'excel' ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />} Excel Olarak İndir
          </button>
        )}
        <button className="btn-secondary" onClick={() => window.open(`/yazdir${qs({ kind: 'shelf', shelf: shelfParam })}`, '_blank', 'noopener')}>
          <Printer size={16} /> Raf Listesini Yazdır
        </button>
        {canEdit && (
          <button className="btn-secondary" onClick={() => setMoveOpen(true)} disabled={!selected.size}>
            <ArrowRightLeft size={16} /> Kitapları Başka Rafa Taşı{selected.size ? ` (${selected.size})` : ''}
          </button>
        )}
      </div>

      <div className="mb-3 flex flex-wrap items-end gap-3">
        <div className="w-full max-w-md">
          <label className="label" htmlFor="raf-kitap-ara">Raftaki kitaplarda ara</label>
          <div className="relative">
            <Search size={17} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input id="raf-kitap-ara" className="input input-icon" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Kitap adı, yazar veya barkod" autoComplete="off" />
          </div>
        </div>
        <span className="text-13 text-muted pb-2.5">
          {fmtNumber(books.length)} kitap{selected.size ? ` · ${fmtNumber(selected.size)} seçili` : ''}
        </span>
      </div>

      <TableWrap>
        <table className="table">
          <thead>
            <tr>
              {canEdit && (
                <th className="w-10">
                  <input type="checkbox" className="checkbox" checked={allVisibleSelected} onChange={toggleAll} aria-label="Listelenen tüm kitapları seç" disabled={!books.length} />
                </th>
              )}
              <th>Kitap Adı</th>
              <th>Yazar</th>
              <th>Barkod</th>
              <th>Durum</th>
              <th className="text-right">İşlemler</th>
            </tr>
          </thead>
          <tbody>
            {books.length === 0 && <EmptyRow colSpan={6} text={data.books.length ? 'Aramaya uyan kitap bulunamadı.' : 'Bu rafta kayıtlı kitap bulunmuyor.'} />}
            {books.map((b) => (
              <tr key={b.id}>
                {canEdit && (
                  <td>
                    <input type="checkbox" className="checkbox" checked={selected.has(b.id)} onChange={() => toggle(b.id)} aria-label={`${b.name} kitabını seç`} />
                  </td>
                )}
                <td className="font-medium">{b.name}</td>
                <td>{b.author}</td>
                <td className="font-mono">{b.barcode}</td>
                <td>
                  <BookStatusBadge status={b.status} condition={b.condition} />
                </td>
                <td>
                  <div className="flex justify-end gap-1.5">
                    <Link to={`/kitaplar${qs({ ara: b.barcode })}`} className="btn-secondary btn-sm" title="Kitapları Görüntüle ekranında aç">
                      <Eye size={15} />
                    </Link>
                    {canEdit && (
                      <button
                        className="btn-secondary btn-sm"
                        title="Bu kitabı başka rafa taşı"
                        onClick={() => {
                          setSelected(new Set([b.id]));
                          setMoveOpen(true);
                        }}
                      >
                        <ArrowRightLeft size={15} /> Taşı
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
      {data.archivedCount > 0 && (
        <p className="text-12 text-muted mt-2">Geri Dönüşüm Kutusunda bu rafa kayıtlı {fmtNumber(data.archivedCount)} kitap daha bulunuyor (listede gösterilmez).</p>
      )}

      {moveOpen && (
        <MoveBooksModal
          books={selectedBooks}
          from={shelfNumber}
          onClose={() => setMoveOpen(false)}
          onMoved={() => {
            setMoveOpen(false);
            setSelected(new Set());
            load();
          }}
        />
      )}
      {edit && data.shelf && (
        <ShelfFormModal
          shelf={{ ...data.shelf, total: data.counts.total + data.archivedCount }}
          onClose={() => setEdit(false)}
          onSaved={() => {
            setEdit(false);
            load();
          }}
        />
      )}
      {del && data.shelf && (
        <ShelfDeleteDialog
          shelf={{ ...data.shelf, total: data.counts.total }}
          onClose={() => setDel(false)}
          onDeleted={() => navigate('/raf-yonetimi')}
        />
      )}
    </div>
  );
}

function BackLink() {
  return (
    <Link to="/raf-yonetimi" className="inline-flex items-center gap-1.5 text-13 text-muted hover:text-ink mb-3">
      <ArrowLeft size={15} /> Raf Yönetimi
    </Link>
  );
}

/** Seçilen kitapları başka rafa taşıma onayı */
function MoveBooksModal({ books, from, onClose, onMoved }: { books: Book[]; from: string | null; onClose: () => void; onMoved: () => void }) {
  const [target, setTarget] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { shelves } = useShelves();
  const toast = useToast();
  const loaned = books.filter((b) => b.status === 'LOANED').length;
  const t = normalizeShelfInput(target).trim();
  const isNew = !!t && !shelves.some((s) => s.shelf === t);

  const move = async () => {
    setError('');
    if (!t) return setError('Lütfen kitapların taşınacağı rafı seçin veya yazın.');
    if (t === from) return setError('Kitaplar zaten bu rafta. Lütfen farklı bir raf seçin.');
    setBusy(true);
    try {
      const r = await api.post<{ message: string }>('/api/books/bulk-shelf', { ids: books.map((b) => b.id), shelfNumber: t });
      playSound('success');
      toast.success(r.message);
      onMoved();
    } catch (e) {
      setError((e as Error).message);
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title="Kitapları Başka Rafa Taşı"
      width="lg"
      onClose={onClose}
      closeDisabled={busy}
      footer={
        <>
          <button className="btn-secondary" onClick={onClose} disabled={busy}>
            Vazgeç
          </button>
          <button className="btn-primary" onClick={move} disabled={busy || !books.length}>
            {busy ? <Loader2 size={16} className="animate-spin" /> : <ArrowRightLeft size={16} />} Kitapları Taşı
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="max-w-xs">
          <label className="label" htmlFor="tasi-raf">Yeni Raf</label>
          <ShelfInput id="tasi-raf" value={target} onChange={setTarget} shelves={shelves.filter((s) => s.shelf !== from)} autoFocus placeholder="Raf seçin veya yazın" />
          {isNew && <p className="text-12 text-muted mt-1">"{t}" henüz kayıtlı değil; taşıma sırasında yeni raf olarak oluşturulur.</p>}
        </div>
        <InfoGrid
          rows={[
            ['Mevcut Raf', <ShelfText shelf={from} />],
            ['Yeni Raf', t ? <span className="font-mono font-semibold">{t}</span> : '—'],
            ['Taşınacak Kitap Sayısı', `${books.length} kitap`],
          ]}
        />
        <ul className="border border-line rounded divide-y divide-line max-h-48 overflow-y-auto text-13">
          {books.map((b) => (
            <li key={b.id} className="px-3 py-1.5 flex flex-wrap gap-x-2">
              <span className="font-medium break-words min-w-0">{b.name}</span>
              <span className="font-mono text-muted">{b.barcode}</span>
            </li>
          ))}
        </ul>
        {loaned > 0 && (
          <Notice kind="info">Seçilen kitaplardan {loaned} tanesi şu anda öğrencide. İade alınırken yeni raf numarası gösterilir.</Notice>
        )}
        {error && <Notice kind="error">{error}</Notice>}
      </div>
    </Modal>
  );
}
