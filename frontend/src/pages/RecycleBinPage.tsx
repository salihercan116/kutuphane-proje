import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, RotateCcw, Search, Trash2, X } from 'lucide-react';
import { api, ApiError, qs } from '../services/api';
import { fmtDateTime, fmtNumber } from '../services/format';
import type { Paged, RecycledBook } from '../types';
import { ConfirmDialog, Modal } from '../components/Modal';
import { BookStatusBadge, EmptyRow, Notice, PageHeader, Pagination, ShelfText, Spinner } from '../components/ui';
import { useToast } from '../components/Toast';

type RestoreResult = { restored: number; failed: { id: number; name: string; barcode: string; reason: string }[]; message: string };

const COLS = 8;

/**
 * GERİ DÖNÜŞÜM KUTUSU (yalnızca yönetici)
 * Silinen kitaplar burada tutulur; envanterde görünmez, ödünç verilemez, sayıma dahil edilmez.
 * Otomatik kalıcı silme yapılmaz. Kalıcı silme yalnızca yönetici tarafından, iki onayla ve geçmişi olmayan kitaplar için yapılabilir.
 */
export default function RecycleBinPage() {
  const [q, setQ] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [data, setData] = useState<Paged<RecycledBook> | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<Map<number, RecycledBook>>(new Map());
  const [restoreTargets, setRestoreTargets] = useState<RecycledBook[] | null>(null);
  const [failed, setFailed] = useState<RestoreResult['failed']>([]);
  const [purge, setPurge] = useState<RecycledBook | null>(null);
  const [purgeStep, setPurgeStep] = useState<1 | 2>(1);
  const [purgeAck, setPurgeAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => setPage(1), [debouncedQ, pageSize]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await api.get<Paged<RecycledBook>>(`/api/recycle-bin${qs({ q: debouncedQ, page, pageSize })}`));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [debouncedQ, page, pageSize]);

  useEffect(() => {
    load();
  }, [load]);

  const items = data?.items ?? [];
  const allSelected = items.length > 0 && items.every((b) => selected.has(b.id));
  const togglePage = () =>
    setSelected((m) => {
      const n = new Map(m);
      if (allSelected) items.forEach((b) => n.delete(b.id));
      else items.forEach((b) => n.set(b.id, b));
      return n;
    });
  const toggleOne = (b: RecycledBook) =>
    setSelected((m) => {
      const n = new Map(m);
      if (n.has(b.id)) n.delete(b.id);
      else n.set(b.id, b);
      return n;
    });

  const doRestore = async () => {
    if (!restoreTargets?.length) return;
    setBusy(true);
    try {
      const r = await api.post<RestoreResult>('/api/recycle-bin/restore', { ids: restoreTargets.map((b) => b.id) });
      if (r.failed.length) toast.warning(r.message);
      else toast.success(r.message);
      setFailed(r.failed);
      setSelected((m) => {
        const n = new Map(m);
        restoreTargets.forEach((b) => n.delete(b.id));
        r.failed.forEach((f) => {
          const b = restoreTargets.find((x) => x.id === f.id);
          if (b) n.set(b.id, b);
        });
        return n;
      });
      setRestoreTargets(null);
      load();
    } catch (e) {
      toast.error((e as Error).message);
      if (e instanceof ApiError && e.status === 409) {
        setRestoreTargets(null);
        load();
      }
    } finally {
      setBusy(false);
    }
  };

  const openPurge = (b: RecycledBook) => {
    setPurge(b);
    setPurgeStep(1);
    setPurgeAck(false);
  };

  const doPurge = async () => {
    if (!purge) return;
    setBusy(true);
    try {
      const r = await api.del<{ message: string }>(`/api/recycle-bin/${purge.id}`, { confirm: true });
      toast.success(r.message);
      setSelected((m) => {
        const n = new Map(m);
        n.delete(purge.id);
        return n;
      });
      setPurge(null);
      load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Geri Dönüşüm Kutusu"
        description="Silinen kitaplar burada tutulur. Envanterde görünmez, ödünç verilemez ve sayıma dahil edilmez. Barkod, raf numarası ve fiziksel durum korunur."
        actions={
          <button className="btn-secondary" onClick={load}>
            <RefreshCw size={16} /> Yenile
          </button>
        }
      />

      <div className="mb-4 grid grid-cols-1 md:grid-cols-[minmax(260px,520px)_auto] gap-3 items-end">
        <div>
          <label className="label" htmlFor="rq">Ara</label>
          <div className="relative">
            <Search size={17} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input
              id="rq"
              className="input pl-10"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Kitap adı, yazar, barkod veya raf"
              autoComplete="off"
            />
          </div>
        </div>
        <div className="text-[14px] h-10 flex items-center">
          Kutudaki kitap: <b className="ml-1">{data ? fmtNumber(data.total) : '—'}</b>
        </div>
      </div>

      {selected.size > 0 && (
        <div className="flex flex-wrap items-center gap-3 mb-4 p-3 border border-line rounded bg-subtle">
          <div className="text-[14px] font-semibold mr-2">{fmtNumber(selected.size)} kitap seçildi</div>
          <button className="btn-primary" onClick={() => setRestoreTargets([...selected.values()])}>
            <RotateCcw size={16} /> Seçilenleri Geri Yükle
          </button>
          <button className="btn-secondary" onClick={() => setSelected(new Map())}>
            <X size={16} /> Seçimi Temizle
          </button>
        </div>
      )}

      {failed.length > 0 && (
        <div className="mb-4">
          <Notice kind="warning">
            <div className="font-semibold mb-1">Geri yüklenemeyen kitaplar</div>
            <ul className="list-disc pl-5 space-y-0.5">
              {failed.map((f) => (
                <li key={f.id}>
                  <b>{f.name}</b> (<span className="font-mono">{f.barcode}</span>): {f.reason}
                </li>
              ))}
            </ul>
          </Notice>
        </div>
      )}

      {error && <Notice kind="error">{error}</Notice>}

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th className="w-10">
                <input
                  type="checkbox"
                  className="checkbox align-middle"
                  checked={allSelected}
                  onChange={togglePage}
                  disabled={!items.length}
                  aria-label="Bu sayfadaki tüm kitapları seç"
                />
              </th>
              <th>Kitap Adı</th>
              <th>Yazar</th>
              <th>Barkod</th>
              <th>Raf</th>
              <th>Silinme Tarihi</th>
              <th>Silen Kullanıcı</th>
              <th className="text-right">İşlemler</th>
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
            {data?.items.length === 0 && (
              <EmptyRow colSpan={COLS} text={debouncedQ ? 'Aramanıza uygun kitap bulunamadı.' : 'Geri Dönüşüm Kutusu boş.'} />
            )}
            {items.map((b) => (
              <tr key={b.id} className={selected.has(b.id) ? 'bg-subtle' : ''}>
                <td>
                  <input
                    type="checkbox"
                    className="checkbox align-middle"
                    checked={selected.has(b.id)}
                    onChange={() => toggleOne(b)}
                    aria-label={`${b.name} kitabını seç`}
                  />
                </td>
                <td>
                  <div className="font-medium">{b.name}</div>
                  {b.condition !== 'GOOD' && (
                    <div className="mt-1">
                      <BookStatusBadge status={b.status} condition={b.condition} />
                    </div>
                  )}
                </td>
                <td>{b.author}</td>
                <td className="font-mono whitespace-nowrap">
                  {b.barcode}
                  {b.barcodeConflict && (
                    <div className="text-[12px] text-warn font-sans" title="Bu barkod şu anda aktif bir kitaba kayıtlı">
                      Barkod başka kitapta
                    </div>
                  )}
                </td>
                <td className="whitespace-nowrap">
                  <ShelfText shelf={b.shelfNumber} />
                </td>
                <td className="whitespace-nowrap">{fmtDateTime(b.archivedAt)}</td>
                <td>{b.archivedBy || <span className="text-muted">—</span>}</td>
                <td>
                  <div className="flex justify-end gap-1.5">
                    <button
                      className="btn-secondary btn-sm"
                      onClick={() => setRestoreTargets([b])}
                      disabled={b.barcodeConflict}
                      title={b.barcodeConflict ? 'Bu barkod şu anda başka bir aktif kitaba kayıtlı; geri yüklenemez.' : 'Geri Yükle'}
                    >
                      <RotateCcw size={15} /> Geri Yükle
                    </button>
                    <button
                      className="btn-danger btn-sm"
                      onClick={() => openPurge(b)}
                      disabled={!!b.purgeBlockedReason}
                      title={b.purgeBlockedReason ?? 'Kalıcı Olarak Sil'}
                    >
                      <Trash2 size={15} /> Kalıcı Olarak Sil
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data && <Pagination page={data.page} totalPages={data.totalPages} total={data.total} pageSize={pageSize} onPage={setPage} onPageSize={setPageSize} />}

      <p className="text-[13px] text-muted mt-4">
        Kitaplar Geri Dönüşüm Kutusunda süresiz olarak tutulur; otomatik olarak kalıcı silinmez. Ödünç, sayım veya durum geçmişi olan kitaplar kalıcı
        olarak silinemez.
      </p>

      <ConfirmDialog
        open={!!restoreTargets}
        title="Kitapları Geri Yükle"
        busy={busy}
        confirmText="Geri Yükle"
        onClose={() => setRestoreTargets(null)}
        onConfirm={doRestore}
        message={
          restoreTargets && (
            <>
              {restoreTargets.length === 1 ? (
                <p>
                  <b>{restoreTargets[0].name}</b> (<span className="font-mono">{restoreTargets[0].barcode}</span>) envantere geri yüklenecek.
                </p>
              ) : (
                <p>
                  Seçilen <b>{fmtNumber(restoreTargets.length)}</b> kitap envantere geri yüklenecek.
                </p>
              )}
              <p className="mt-2 text-muted">
                Raf numarası ve fiziksel durum korunur. Barkodu başka bir aktif kitapta kullanılan kitaplar geri yüklenmez.
              </p>
            </>
          )
        }
      />

      {/* Kalıcı silme: iki aşamalı onay */}
      <Modal
        open={!!purge}
        title={purgeStep === 1 ? 'Kalıcı Olarak Sil' : 'Kalıcı Silme – Son Onay'}
        onClose={() => !busy && setPurge(null)}
        closeDisabled={busy}
        width="sm"
        footer={
          <>
            <button className="btn-secondary" onClick={() => setPurge(null)} disabled={busy}>
              Vazgeç
            </button>
            {purgeStep === 1 ? (
              <button className="btn-danger-solid" onClick={() => setPurgeStep(2)} autoFocus>
                Devam Et
              </button>
            ) : (
              <button className="btn-danger-solid" onClick={doPurge} disabled={busy || !purgeAck}>
                {busy ? 'Siliniyor...' : 'Kalıcı Olarak Sil'}
              </button>
            )}
          </>
        }
      >
        {purge && (
          <div className="text-[14px] leading-relaxed space-y-3">
            <p>
              <b>{purge.name}</b> ({purge.author}) — <span className="font-mono">{purge.barcode}</span>
            </p>
            {purgeStep === 1 ? (
              <p>Bu kitap sistemden kalıcı olarak silinecek. Kalıcı silinen kitap geri yüklenemez.</p>
            ) : (
              <>
                <Notice kind="error">Bu işlem geri alınamaz. Kitap kaydı veritabanından tamamen kaldırılır.</Notice>
                <label className="flex items-start gap-2 cursor-pointer">
                  <input type="checkbox" className="checkbox mt-0.5" checked={purgeAck} onChange={(e) => setPurgeAck(e.target.checked)} />
                  <span>Bu kitabın kalıcı olarak silineceğini ve geri yüklenemeyeceğini anlıyorum.</span>
                </label>
              </>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
