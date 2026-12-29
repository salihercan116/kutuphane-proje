import { useCallback, useEffect, useMemo, useState } from 'react';
import { FileSpreadsheet, FilterX, ListTree, RefreshCw, Search } from 'lucide-react';
import { api, download, qs } from '../services/api';
import { fmtDate, fmtDateTime, fmtNumber, fmtTime } from '../services/format';
import type { ActivityRow, Paged } from '../types';
import { Modal } from '../components/Modal';
import { EmptyRow, Notice, PageHeader, Pagination, Spinner } from '../components/ui';
import { useToast } from '../components/Toast';

type Filters = { actions: { value: string; label: string }[]; users: string[] };

const COLS = 7;

/**
 * İŞLEM GEÇMİŞİ
 * Kayıtlar yalnızca görüntülenir ve Excel'e aktarılır; düzenleme veya silme yapılamaz.
 */
export default function ActivityPage() {
  const [action, setAction] = useState('');
  const [user, setUser] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [q, setQ] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [data, setData] = useState<Paged<ActivityRow> | null>(null);
  const [filters, setFilters] = useState<Filters | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [detail, setDetail] = useState<ActivityRow | null>(null);
  const [exporting, setExporting] = useState(false);
  const toast = useToast();

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    api.get<Filters>('/api/activity/filters').then(setFilters).catch(() => undefined);
  }, []);

  const dateError = from && to && from > to ? 'Başlangıç tarihi bitiş tarihinden sonra olamaz.' : '';
  const params = useMemo(
    () => ({ action, user, from: dateError ? '' : from, to: dateError ? '' : to, q: debouncedQ }),
    [action, user, from, to, debouncedQ, dateError],
  );

  useEffect(() => setPage(1), [params, pageSize]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await api.get<Paged<ActivityRow>>(`/api/activity${qs({ ...params, page, pageSize })}`));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [params, page, pageSize]);

  useEffect(() => {
    load();
  }, [load]);

  const clear = () => {
    setAction('');
    setUser('');
    setFrom('');
    setTo('');
    setQ('');
    setDebouncedQ('');
  };
  const anyFilter = !!(action || user || from || to || q);

  const exportExcel = async () => {
    setExporting(true);
    try {
      toast.success(`${await download(`/api/activity/export${qs(params)}`)} indirildi.`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="İşlem Geçmişi"
        description="Sistemde yapılan işlemlerin kaydı. Kayıtlar değiştirilemez ve silinemez."
        actions={
          <>
            <button className="btn-secondary" onClick={load}>
              <RefreshCw size={16} /> Yenile
            </button>
            <button className="btn-primary" onClick={exportExcel} disabled={exporting}>
              <FileSpreadsheet size={16} /> {exporting ? 'Hazırlanıyor...' : "Excel'e Aktar"}
            </button>
          </>
        }
      />

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-[minmax(240px,1fr)_220px_170px_160px_160px] gap-3 mb-3">
        <div>
          <label className="label" htmlFor="aq">Ara (kitap adı veya barkod)</label>
          <div className="relative">
            <Search size={17} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input id="aq" className="input pl-10" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Kitap adı veya barkod" autoComplete="off" />
          </div>
        </div>
        <div>
          <label className="label" htmlFor="atype">İşlem Türü</label>
          <select id="atype" className="input" value={action} onChange={(e) => setAction(e.target.value)}>
            <option value="">Tüm işlemler</option>
            {filters?.actions.map((a) => (
              <option key={a.value} value={a.value}>
                {a.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="auser">Kullanıcı</label>
          <select id="auser" className="input" value={user} onChange={(e) => setUser(e.target.value)}>
            <option value="">Tüm kullanıcılar</option>
            {filters?.users.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="afrom">Başlangıç Tarihi</label>
          <input id="afrom" type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} max={to || undefined} />
        </div>
        <div>
          <label className="label" htmlFor="ato">Bitiş Tarihi</label>
          <input id="ato" type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} min={from || undefined} />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-4 mb-4">
        <button className="btn-secondary" onClick={clear} disabled={!anyFilter}>
          <FilterX size={16} /> Filtreleri Temizle
        </button>
        <span className="text-[14px]">
          Bulunan: <b>{data ? fmtNumber(data.total) : '—'}</b> kayıt
        </span>
      </div>
      {dateError && (
        <div className="mb-3">
          <Notice kind="warning">{dateError}</Notice>
        </div>
      )}
      {error && <Notice kind="error">{error}</Notice>}

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th className="w-16">Sıra No</th>
              <th>İşlem Türü</th>
              <th>Açıklama</th>
              <th>Kullanıcı</th>
              <th>Tarih</th>
              <th>Saat</th>
              <th className="text-right">Detaylar</th>
            </tr>
          </thead>
          <tbody>
            {!data && loading && (
              <tr>
                <td colSpan={COLS}>
                  <Spinner />
                </td>
              </tr>
            )}
            {data?.items.length === 0 && <EmptyRow colSpan={COLS} text={anyFilter ? 'Filtrelere uygun kayıt bulunamadı.' : 'Henüz işlem kaydı bulunmuyor.'} />}
            {data?.items.map((r) => (
              <tr key={r.id}>
                <td className="tabular-nums text-muted">{r.rowNo}</td>
                <td className="whitespace-nowrap font-medium">{r.actionLabel}</td>
                <td className="min-w-[260px]">{r.description}</td>
                <td className="whitespace-nowrap">{r.username || <span className="text-muted">Sistem</span>}</td>
                <td className="whitespace-nowrap tabular-nums">{fmtDate(r.createdAt)}</td>
                <td className="whitespace-nowrap tabular-nums">{fmtTime(r.createdAt)}</td>
                <td className="text-right">
                  <button
                    className="btn-secondary btn-sm"
                    onClick={() => setDetail(r)}
                    disabled={!r.details.length && !r.barcode}
                    title={r.details.length || r.barcode ? 'Önceki ve sonraki değerler' : 'Bu işlem için ayrıntı bulunmuyor'}
                  >
                    <ListTree size={15} /> Detaylar
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data && <Pagination page={data.page} totalPages={data.totalPages} total={data.total} pageSize={pageSize} onPage={setPage} onPageSize={setPageSize} />}

      <Modal open={!!detail} title="İşlem Ayrıntıları" onClose={() => setDetail(null)} width="lg" footer={<button className="btn-secondary" onClick={() => setDetail(null)}>Kapat</button>}>
        {detail && (
          <div className="space-y-4 text-[14px]">
            <dl className="grid grid-cols-[140px_1fr] gap-y-1.5">
              <dt className="text-muted">İşlem Türü</dt>
              <dd className="font-medium">{detail.actionLabel}</dd>
              <dt className="text-muted">Açıklama</dt>
              <dd>{detail.description}</dd>
              <dt className="text-muted">Kullanıcı</dt>
              <dd>{detail.username || 'Sistem'}</dd>
              <dt className="text-muted">Tarih ve Saat</dt>
              <dd>{fmtDateTime(detail.createdAt)}</dd>
              {detail.bookName && (
                <>
                  <dt className="text-muted">Kitap</dt>
                  <dd>
                    {detail.bookName} {detail.barcode && <span className="font-mono text-muted">({detail.barcode})</span>}
                  </dd>
                </>
              )}
            </dl>
            {detail.details.length > 0 && (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Alan</th>
                      <th>Önceki Değer</th>
                      <th>Sonraki Değer</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.details.map((d, i) => (
                      <tr key={i}>
                        <td className="font-medium">{d.field}</td>
                        <td className="break-words">{d.before}</td>
                        <td className="break-words">{d.after}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
