import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Eye, LayoutGrid, List, Pencil, Plus, RefreshCw, Search, Trash2 } from 'lucide-react';
import { api } from '../services/api';
import { fmtNumber } from '../services/format';
import type { ShelfCard, ShelfCounts } from '../types';
import { EmptyRow, Notice, PageHeader, SHELF_NONE_LABEL, Spinner } from '../components/ui';
import { ShelfDeleteDialog, ShelfFormModal } from '../components/ShelfDialogs';
import { normalizeSearchText } from '../services/text';
import { useAuth } from '../components/AuthProvider';
import { can } from '../utils/permissions';
import { TableWrap } from '../components/TableWrap';

/** Son seçilen görünüm (kart / liste) bu bilgisayarda hatırlanır */
const VIEW_KEY = 'kys_raf_gorunum';
type View = 'card' | 'list';
type Sort = 'number_asc' | 'number_desc' | 'total_desc' | 'total_asc' | 'loaned_desc';

const collator = new Intl.Collator('tr-TR', { sensitivity: 'base', numeric: true });

const SORTERS: Record<Sort, (a: ShelfCard, b: ShelfCard) => number> = {
  number_asc: (a, b) => collator.compare(a.number, b.number),
  number_desc: (a, b) => collator.compare(b.number, a.number),
  total_desc: (a, b) => b.total - a.total || collator.compare(a.number, b.number),
  total_asc: (a, b) => a.total - b.total || collator.compare(a.number, b.number),
  loaned_desc: (a, b) => b.loaned - a.loaned || collator.compare(a.number, b.number),
};

/** Rafta bulunan (kütüphanedeki) kitapların rafa kayıtlı tüm kitaplara oranı */
export function ShelfBar({ counts }: { counts: ShelfCounts }) {
  const pct = counts.total ? Math.round((counts.available / counts.total) * 100) : 0;
  return (
    <div>
      <div className="flex justify-between text-12 text-muted mb-1">
        <span>Rafta bulunan</span>
        <span className="tabular-nums">
          {fmtNumber(counts.available)} / {fmtNumber(counts.total)}
        </span>
      </div>
      <div
        className="h-2 rounded-full bg-subtle border border-line overflow-hidden"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={counts.total}
        aria-valuenow={counts.available}
        aria-label="Rafta bulunan kitaplar"
      >
        <div className="h-full bg-ink" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export function ShelfStats({ counts, compact }: { counts: ShelfCounts; compact?: boolean }) {
  const cells: [string, number, string][] = [
    ['Toplam', counts.total, ''],
    ['Kütüphanede', counts.available, 'text-success'],
    ['Ödünç', counts.loaned, 'text-info'],
    ['Hasarlı', counts.damaged, 'text-orange'],
    ['Kayıp', counts.lost, 'text-danger'],
  ];
  return (
    <dl className={`grid grid-cols-[repeat(auto-fit,minmax(calc(78px*var(--genislik)),1fr))] gap-1 text-center ${compact ? '' : 'border border-line rounded py-2'}`}>
      {cells.map(([k, v, cls]) => (
        <div key={k} className="min-w-0">
          <dt className="text-11 text-muted">{k}</dt>
          <dd className={`text-15 font-semibold tabular-nums ${v ? cls : ''}`}>{fmtNumber(v)}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function ShelvesPage() {
  const { user } = useAuth();
  const canManage = can(user, 'kitap_duzenleme');
  const [data, setData] = useState<{ items: ShelfCard[]; none: ShelfCounts } | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<Sort>('number_asc');
  const [view, setView] = useState<View>(() => (localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'card'));
  const [form, setForm] = useState<ShelfCard | 'new' | null>(null);
  const [del, setDel] = useState<ShelfCard | null>(null);

  const load = useCallback(async () => {
    setError('');
    try {
      setData(await api.get('/api/shelves'));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const changeView = (v: View) => {
    setView(v);
    localStorage.setItem(VIEW_KEY, v);
  };

  const items = useMemo(() => {
    if (!data) return [];
    const tokens = normalizeSearchText(q).split(' ').filter(Boolean);
    const list = data.items.filter((s) => {
      const hay = normalizeSearchText(`${s.number} ${s.description ?? ''}`);
      return tokens.every((t) => hay.includes(t));
    });
    return [...list].sort(SORTERS[sort]);
  }, [data, q, sort]);

  const totalBooks = data ? data.items.reduce((s, x) => s + x.total, 0) + data.none.total : 0;

  return (
    <div>
      <PageHeader
        title="Raf Yönetimi"
        description={
          canManage
            ? 'Rafları ve raflardaki kitap durumlarını görün; raf oluşturun, düzenleyin ve kitapları raflar arasında taşıyın.'
            : 'Rafları ve raflardaki kitap durumlarını görün.'
        }
        actions={
          <>
            <button className="btn-secondary" onClick={load}>
              <RefreshCw size={16} /> Yenile
            </button>
            {canManage && (
              <button className="btn-primary" onClick={() => setForm('new')}>
                <Plus size={16} /> Yeni Raf Oluştur
              </button>
            )}
          </>
        }
      />

      {error && <Notice kind="error">{error}</Notice>}
      {!data && !error && <Spinner />}

      {data && (
        <>
          <div className="filters">
            <div>
              <label className="label" htmlFor="raf-ara">Rafları Ara</label>
              <div className="relative">
                <Search size={17} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                <input id="raf-ara" className="input input-icon" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Raf numarası veya açıklama" autoComplete="off" />
              </div>
            </div>
            <div>
              <label className="label" htmlFor="raf-sirala">Rafları Sırala</label>
              <select id="raf-sirala" className="input" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
                <option value="number_asc">Raf numarası (A → Z)</option>
                <option value="number_desc">Raf numarası (Z → A)</option>
                <option value="total_desc">Kitap sayısı (çoktan aza)</option>
                <option value="total_asc">Kitap sayısı (azdan çoğa)</option>
                <option value="loaned_desc">Ödünçteki kitap (çoktan aza)</option>
              </select>
            </div>
            <div className="col-span-full flex flex-wrap items-center justify-between gap-3">
              <span className="text-13 text-muted">
                {fmtNumber(data.items.length)} raf · {fmtNumber(totalBooks)} kitap
              </span>
              <div className="inline-flex border border-line rounded overflow-hidden" role="group" aria-label="Görünüm">
                <button
                  className={`h-9 px-3 inline-flex items-center gap-1.5 text-13 ${view === 'card' ? 'bg-primary text-on-primary' : 'bg-card text-ink hover:bg-subtle'}`}
                  onClick={() => changeView('card')}
                  aria-pressed={view === 'card'}
                >
                  <LayoutGrid size={15} /> Kart
                </button>
                <button
                  className={`h-9 px-3 inline-flex items-center gap-1.5 text-13 border-l border-line ${view === 'list' ? 'bg-primary text-on-primary' : 'bg-card text-ink hover:bg-subtle'}`}
                  onClick={() => changeView('list')}
                  aria-pressed={view === 'list'}
                >
                  <List size={15} /> Liste
                </button>
              </div>
            </div>
          </div>

          {view === 'card' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-4">
              {items.map((s) => (
                <article key={s.id} className="border border-line rounded bg-card p-4 flex flex-col gap-3 min-w-0" aria-label={`Raf ${s.number}`}>
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <div className="min-w-0">
                      <div className="text-11 uppercase tracking-wide text-muted">Raf No</div>
                      <div className="text-20 font-semibold font-mono break-all leading-tight">{s.number}</div>
                      {s.description && <div className="text-13 text-muted mt-0.5 break-words">{s.description}</div>}
                    </div>
                  </div>
                  <ShelfStats counts={s} />
                  <ShelfBar counts={s} />
                  <div className="flex flex-wrap gap-1.5 mt-auto">
                    <Link to={`/raf-yonetimi/${s.id}`} className="btn-primary btn-sm">
                      <Eye size={15} /> Detay
                    </Link>
                    {canManage && (
                      <>
                        <button className="btn-secondary btn-sm" onClick={() => setForm(s)} title="Raf numarasını ve açıklamasını düzenle">
                          <Pencil size={15} /> Düzenle
                        </button>
                        <button
                          className="btn-danger btn-sm"
                          onClick={() => setDel(s)}
                          disabled={s.total > 0}
                          title={s.total > 0 ? 'İçinde kitap bulunan raf silinemez' : 'Rafı sil'}
                        >
                          <Trash2 size={15} /> Sil
                        </button>
                      </>
                    )}
                  </div>
                </article>
              ))}
              <NoShelfCard counts={data.none} />
              {items.length === 0 && (
                <p className="text-muted text-14 sm:col-span-2 py-6">{data.items.length ? 'Aramaya uyan raf bulunamadı.' : 'Henüz raf oluşturulmadı.'}</p>
              )}
            </div>
          ) : (
            <TableWrap>
              <table className="table">
                <thead>
                  <tr>
                    <th>Raf No</th>
                    <th>Açıklama</th>
                    <th className="text-right">Toplam</th>
                    <th className="text-right">Kütüphanede</th>
                    <th className="text-right">Ödünç</th>
                    <th className="text-right">Hasarlı</th>
                    <th className="text-right">Kayıp</th>
                    <th className="min-w-[calc(160px*var(--genislik))]">Rafta Bulunan</th>
                    <th className="text-right">İşlemler</th>
                  </tr>
                </thead>
                <tbody>
                  {items.length === 0 && <EmptyRow colSpan={9} text={data.items.length ? 'Aramaya uyan raf bulunamadı.' : 'Henüz raf oluşturulmadı.'} />}
                  {items.map((s) => (
                    <tr key={s.id}>
                      <td className="font-mono font-semibold whitespace-nowrap">{s.number}</td>
                      <td className="text-muted">{s.description || '—'}</td>
                      <td className="text-right tabular-nums">{fmtNumber(s.total)}</td>
                      <td className="text-right tabular-nums">{fmtNumber(s.available)}</td>
                      <td className="text-right tabular-nums">{fmtNumber(s.loaned)}</td>
                      <td className="text-right tabular-nums">{fmtNumber(s.damaged)}</td>
                      <td className="text-right tabular-nums">{fmtNumber(s.lost)}</td>
                      <td>
                        <ShelfBar counts={s} />
                      </td>
                      <td>
                        <div className="flex justify-end gap-1.5">
                          <Link to={`/raf-yonetimi/${s.id}`} className="btn-secondary btn-sm" title="Detay">
                            <Eye size={15} />
                          </Link>
                          {canManage && (
                            <>
                              <button className="btn-secondary btn-sm" onClick={() => setForm(s)} title="Düzenle">
                                <Pencil size={15} />
                              </button>
                              <button className="btn-danger btn-sm" onClick={() => setDel(s)} disabled={s.total > 0} title={s.total > 0 ? 'İçinde kitap bulunan raf silinemez' : 'Rafı sil'}>
                                <Trash2 size={15} />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  <tr>
                    <td className="italic text-muted whitespace-nowrap">{SHELF_NONE_LABEL}</td>
                    <td className="text-muted">Raf numarası girilmemiş kitaplar</td>
                    <td className="text-right tabular-nums">{fmtNumber(data.none.total)}</td>
                    <td className="text-right tabular-nums">{fmtNumber(data.none.available)}</td>
                    <td className="text-right tabular-nums">{fmtNumber(data.none.loaned)}</td>
                    <td className="text-right tabular-nums">{fmtNumber(data.none.damaged)}</td>
                    <td className="text-right tabular-nums">{fmtNumber(data.none.lost)}</td>
                    <td>
                      <ShelfBar counts={data.none} />
                    </td>
                    <td>
                      <div className="flex justify-end">
                        <Link to="/raf-yonetimi/none" className="btn-secondary btn-sm" title="Raf Belirtilmemiş kitaplar">
                          <Eye size={15} />
                        </Link>
                      </div>
                    </td>
                  </tr>
                </tbody>
              </table>
            </TableWrap>
          )}
        </>
      )}

      {form && (
        <ShelfFormModal
          shelf={form === 'new' ? null : form}
          onClose={() => setForm(null)}
          onSaved={() => {
            setForm(null);
            load();
          }}
        />
      )}
      {del && (
        <ShelfDeleteDialog
          shelf={del}
          onClose={() => setDel(null)}
          onDeleted={() => {
            setDel(null);
            load();
          }}
        />
      )}
    </div>
  );
}

function NoShelfCard({ counts }: { counts: ShelfCounts }) {
  return (
    <article className="border border-dashed border-line rounded bg-card p-4 flex flex-col gap-3 min-w-0" aria-label={SHELF_NONE_LABEL}>
      <div>
        <div className="text-11 uppercase tracking-wide text-muted">Özel liste</div>
        <div className="text-18 font-semibold italic">{SHELF_NONE_LABEL}</div>
        <div className="text-13 text-muted mt-0.5">Raf numarası girilmemiş kitaplar</div>
      </div>
      <ShelfStats counts={counts} />
      <ShelfBar counts={counts} />
      <div className="mt-auto">
        <Link to="/raf-yonetimi/none" className="btn-secondary btn-sm">
          <Eye size={15} /> Listeyi Gör
        </Link>
      </div>
    </article>
  );
}
