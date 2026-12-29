import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ClipboardCheck, Eye, Loader2, Play, RefreshCw } from 'lucide-react';
import { api, ApiError } from '../services/api';
import { fmtDateTime, fmtNumber } from '../services/format';
import type { InventoryDetail, InventoryHistoryRow } from '../types';
import { useShelves } from '../components/ShelfInput';
import { EmptyRow, Notice, PageHeader, Spinner } from '../components/ui';
import { useToast } from '../components/Toast';
import { TableWrap } from '../components/TableWrap';

export const COUNT_STATUS_LABEL: Record<string, string> = { ACTIVE: 'Devam Ediyor', PAUSED: 'Duraklatıldı', COMPLETED: 'Tamamlandı' };

export default function InventoryPage() {
  const [data, setData] = useState<{ items: InventoryHistoryRow[]; active: InventoryHistoryRow | null } | null>(null);
  const [error, setError] = useState('');
  const [scope, setScope] = useState<'ALL' | 'SHELF'>('SHELF');
  const [shelf, setShelf] = useState('');
  const [busy, setBusy] = useState(false);
  const { shelves, loaded } = useShelves();
  const navigate = useNavigate();
  const toast = useToast();

  const load = useCallback(async () => {
    setError('');
    try {
      setData(await api.get('/api/inventory'));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const start = async () => {
    if (scope === 'SHELF' && !shelf) {
      toast.warning('Lütfen sayılacak rafı seçin.');
      return;
    }
    setBusy(true);
    try {
      const r = await api.post<InventoryDetail & { message: string }>('/api/inventory', { scope, shelfNumber: scope === 'SHELF' ? shelf : null });
      toast.success(r.message);
      navigate(`/kitap-sayimi/${r.count.id}`);
    } catch (e) {
      toast.error((e as Error).message);
      if (e instanceof ApiError && e.status === 409) load();
    } finally {
      setBusy(false);
    }
  };

  const active = data?.active;

  return (
    <div>
      <PageHeader
        title="Kitap Sayımı"
        description="Raftaki kitapları barkod okuyucu ile okutarak kütüphane envanterini kontrol edin. Okutulan her kitap anında kaydedilir."
        actions={
          <button className="btn-secondary" onClick={load}>
            <RefreshCw size={16} /> Yenile
          </button>
        }
      />

      {error && <Notice kind="error">{error}</Notice>}
      {!data && !error && <Spinner />}

      {data && active && (
        <section className="border-2 border-ink rounded p-5 mb-8 flex flex-col md:flex-row md:items-center gap-4">
          <div className="flex-1">
            <div className="text-13 font-semibold uppercase tracking-wide text-muted">Devam eden sayım</div>
            <h2 className="text-18 font-semibold mt-1">
              {active.scopeLabel} — {COUNT_STATUS_LABEL[active.status]}
            </h2>
            <p className="text-13.5 text-muted mt-1">
              Başlangıç: {fmtDateTime(active.startedAt)} · Beklenen: {fmtNumber(active.expectedCount)} · Sayılan: {fmtNumber(active.counted)} · Henüz
              sayılmayan: {fmtNumber(active.missing)}
            </p>
          </div>
          <Link to={`/kitap-sayimi/${active.id}`} className="btn-primary min-h-12 px-6 text-15">
            <Play size={18} /> {active.status === 'PAUSED' ? 'Sayıma Devam Et' : 'Sayım Ekranını Aç'}
          </Link>
        </section>
      )}

      {data && !active && (
        <section className="border border-line rounded p-5 mb-8 space-y-4 max-w-3xl">
          <h2 className="section-title">Yeni sayım başlat</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className={`flex gap-3 items-start border rounded p-4 cursor-pointer ${scope === 'SHELF' ? 'border-ink' : 'border-line'}`}>
              <input type="radio" name="scope" className="mt-1 accent-primary" checked={scope === 'SHELF'} onChange={() => setScope('SHELF')} />
              <span>
                <b className="block">Belirli Bir Rafı Say</b>
                <span className="text-13 text-muted">Yalnızca seçilen rafa kayıtlı kitaplar beklenir. Başka raftan okutulan kitaplar "Yanlış Rafta" olarak gösterilir.</span>
              </span>
            </label>
            <label className={`flex gap-3 items-start border rounded p-4 cursor-pointer ${scope === 'ALL' ? 'border-ink' : 'border-line'}`}>
              <input type="radio" name="scope" className="mt-1 accent-primary" checked={scope === 'ALL'} onChange={() => setScope('ALL')} />
              <span>
                <b className="block">Tüm Kütüphaneyi Say</b>
                <span className="text-13 text-muted">Kayıtlı bütün kitaplar beklenir. Okutma sırasında o an sayılan rafı seçebilirsiniz.</span>
              </span>
            </label>
          </div>
          {scope === 'SHELF' && (
            <div className="max-w-xs">
              <label className="label" htmlFor="count-shelf">Sayılacak raf</label>
              <select id="count-shelf" className="input" value={shelf} onChange={(e) => setShelf(e.target.value)}>
                <option value="">Raf seçin</option>
                {shelves.map((s) => (
                  <option key={s.shelf} value={s.shelf}>
                    {s.shelf} ({fmtNumber(s.count)} kitap)
                  </option>
                ))}
              </select>
              {loaded && shelves.length === 0 && (
                <p className="text-12 text-muted mt-1">Henüz raf numarası girilmiş kitap yok. Raf numaralarını Kitapları Görüntüle ekranından girebilirsiniz.</p>
              )}
            </div>
          )}
          <p className="text-13 text-muted">
            Sayım başladığı andaki kitap listesi esas alınır. Ödünç verilmiş kitaplar bulunamayan kitap olarak sayılmaz. Sayım sonunda bulunamayan kitaplar
            otomatik olarak kayıp yapılmaz.
          </p>
          <button className="btn-primary min-h-11 px-6" onClick={start} disabled={busy}>
            {busy ? <Loader2 size={18} className="animate-spin" /> : <ClipboardCheck size={18} />} Sayımı Başlat
          </button>
        </section>
      )}

      {data && (
        <>
          <h2 className="section-title mb-3">Sayım geçmişi</h2>
          <TableWrap>
            <table className="table">
              <thead>
                <tr>
                  <th>Sayım Tarihi</th>
                  <th>Sayım Türü</th>
                  <th>Raf</th>
                  <th className="text-right">Toplam Kitap</th>
                  <th className="text-right">Sayılan</th>
                  <th className="text-right">Bulunamayan</th>
                  <th>Durum</th>
                  <th>İşlemi Yapan</th>
                  <th className="text-right">Detay</th>
                </tr>
              </thead>
              <tbody>
                {data.items.length === 0 && <EmptyRow colSpan={9} text="Henüz sayım yapılmadı." />}
                {data.items.map((c) => (
                  <tr key={c.id}>
                    <td className="whitespace-nowrap">{fmtDateTime(c.startedAt)}</td>
                    <td>{c.scope === 'SHELF' ? 'Raf Sayımı' : 'Tüm Kütüphane'}</td>
                    <td className="font-mono">{c.shelfNumber || '—'}</td>
                    <td className="text-right tabular-nums">{fmtNumber(c.expectedCount)}</td>
                    <td className="text-right tabular-nums">{fmtNumber(c.counted)}</td>
                    <td className="text-right tabular-nums">
                      {c.status === 'COMPLETED' ? fmtNumber(c.missing) : <span className="text-muted">—</span>}
                    </td>
                    <td className="whitespace-nowrap">{COUNT_STATUS_LABEL[c.status]}</td>
                    <td>{c.completedBy && c.completedBy !== c.username ? `${c.username} / ${c.completedBy}` : c.username}</td>
                    <td className="text-right">
                      <Link to={`/kitap-sayimi/${c.id}`} className="btn-secondary btn-sm">
                        <Eye size={15} /> Detay
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </>
      )}
    </div>
  );
}
