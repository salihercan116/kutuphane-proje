import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, FileSpreadsheet, Flag, Pause, Play, RefreshCw, Search } from 'lucide-react';
import { api, ApiError, download, qs } from '../services/api';
import { fmtDateTime, fmtNumber } from '../services/format';
import type { InventoryDetail, InventoryItem, InventoryResult, InventoryStats, Paged, ScanResult } from '../types';
import { BarcodeInput, type BarcodeInputHandle } from '../components/BarcodeInput';
import { ConfirmDialog } from '../components/Modal';
import { ShelfInput, useShelves } from '../components/ShelfInput';
import { EmptyRow, Notice, PageHeader, Pagination, ShelfText, Spinner, StatusPill } from '../components/ui';
import { useToast } from '../components/Toast';
import { playSound } from '../services/sound';
import { COUNT_STATUS_LABEL } from './InventoryPage';

type Feedback =
  | { kind: 'ok'; data: ScanResult }
  | { kind: 'unknown'; barcode: string; message: string }
  | { kind: 'error'; message: string };

const RESULT_LABEL: Record<InventoryResult, string> = {
  FOUND: 'Yerinde Bulundu',
  MISPLACED: 'Yanlış Rafta',
  MISSING: 'Bulunamadı',
  LOANED: 'Ödünç Verilmiş',
  DAMAGED: 'Hasarlı',
  LOST: 'Önceden Kayıp',
};

function ResultBadge({ item, completed }: { item: InventoryItem; completed: boolean }) {
  switch (item.category) {
    case 'FOUND':
      return <StatusPill status="AVAILABLE" label={RESULT_LABEL.FOUND} />;
    case 'MISPLACED':
      return <StatusPill status="DAMAGED" label="Yanlış Rafta" />;
    case 'LOANED':
      return <StatusPill status="LOANED" label="Ödünç Verilmiş" />;
    case 'DAMAGED':
      return <StatusPill status="DAMAGED" label="Hasarlı" />;
    case 'LOST':
      return <StatusPill status="LOST" label="Önceden Kayıp" />;
    default:
      return completed ? (
        <StatusPill status="LOST" label={item.markedLostAt ? 'Bulunamadı · Kayıp işaretlendi' : 'Bulunamadı'} />
      ) : (
        <span className="text-[13px] text-muted">Henüz sayılmadı</span>
      );
  }
}

export default function InventoryCountPage() {
  const id = Number(useParams().id);
  const [detail, setDetail] = useState<InventoryDetail | null>(null);
  const [error, setError] = useState('');
  const [barcode, setBarcode] = useState('');
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [physicalShelf, setPhysicalShelf] = useState(() => localStorage.getItem(`kys-sayim-raf-${id}`) || '');
  const [busy, setBusy] = useState('');
  const [confirm, setConfirm] = useState<'' | 'complete' | 'lost'>('');
  const [lostTargets, setLostTargets] = useState<InventoryItem[]>([]);
  const [itemsVersion, setItemsVersion] = useState(0);
  const barcodeRef = useRef<BarcodeInputHandle>(null);
  const queue = useRef(Promise.resolve());
  const { shelves } = useShelves();
  const toast = useToast();

  const load = useCallback(async () => {
    setError('');
    try {
      setDetail(await api.get<InventoryDetail>(`/api/inventory/${id}`));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    localStorage.setItem(`kys-sayim-raf-${id}`, physicalShelf);
  }, [id, physicalShelf]);

  const count = detail?.count;
  const open = count && count.status !== 'COMPLETED';
  const completed = count?.status === 'COMPLETED';

  /** Okutmalar sırayla işlenir (okuyucu çok hızlı okutsa bile sayılar karışmaz) */
  const onScan = (code: string) => {
    setBarcode('');
    barcodeRef.current?.focus();
    queue.current = queue.current.then(async () => {
      try {
        const r = await api.post<ScanResult>(`/api/inventory/${id}/scan`, { barcode: code, shelf: physicalShelf.trim() || null });
        // Geçerli okutma → başarı sesi; aynı kitabın tekrar okutulması → hata sesi
        playSound(r.outcome === 'DUPLICATE' ? 'error' : 'success');
        setFeedback({ kind: 'ok', data: r });
        setDetail((d) => (d ? { ...d, stats: r.stats, recent: r.recent } : d));
        setItemsVersion((v) => v + 1);
      } catch (e) {
        playSound('error');
        if (e instanceof ApiError && e.status === 404) setFeedback({ kind: 'unknown', barcode: code, message: e.message });
        else {
          setFeedback({ kind: 'error', message: (e as Error).message });
          if (e instanceof ApiError && e.status === 409) load();
        }
      }
    });
  };

  const act = async (action: 'pause' | 'resume' | 'complete') => {
    setBusy(action);
    try {
      const r = await api.post<InventoryDetail & { message: string }>(`/api/inventory/${id}/${action}`);
      toast.success(r.message);
      setDetail(r);
      setFeedback(null);
      setConfirm('');
      setItemsVersion((v) => v + 1);
      if (action === 'resume') setTimeout(() => barcodeRef.current?.focus(), 50);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  const markLost = async () => {
    setBusy('lost');
    try {
      const r = await api.post<{ message: string }>(`/api/inventory/${id}/mark-lost`, { itemIds: lostTargets.map((i) => i.id) });
      toast.success(r.message);
      setConfirm('');
      setLostTargets([]);
      setItemsVersion((v) => v + 1);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  const exportExcel = async () => {
    setBusy('excel');
    try {
      toast.success(`${await download(`/api/inventory/${id}/export`)} indirildi.`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  if (error && !detail)
    return (
      <div className="space-y-4">
        <Notice kind="error">{error}</Notice>
        <Link to="/kitap-sayimi" className="btn-secondary">
          <ArrowLeft size={16} /> Sayım listesine dön
        </Link>
      </div>
    );
  if (!detail || !count) return <Spinner />;

  return (
    <div>
      <PageHeader
        title={`Kitap Sayımı — ${count.scopeLabel}`}
        description={`Başlangıç: ${fmtDateTime(count.startedAt)} · Başlatan: ${count.username || '—'} · Durum: ${COUNT_STATUS_LABEL[count.status]}${
          count.completedAt ? ` · Tamamlanma: ${fmtDateTime(count.completedAt)}` : ''
        }`}
        actions={
          <>
            <Link to="/kitap-sayimi" className="btn-secondary">
              <ArrowLeft size={16} /> Sayım Listesi
            </Link>
            <button className="btn-secondary" onClick={exportExcel} disabled={!!busy}>
              <FileSpreadsheet size={16} /> {busy === 'excel' ? 'Hazırlanıyor...' : 'Excel'}
            </button>
            {count.status === 'ACTIVE' && (
              <button className="btn-secondary" onClick={() => act('pause')} disabled={!!busy}>
                <Pause size={16} /> Duraklat
              </button>
            )}
            {open && (
              <button className="btn-primary" onClick={() => setConfirm('complete')} disabled={!!busy}>
                <CheckCircle2 size={16} /> Sayımı Tamamla
              </button>
            )}
          </>
        }
      />

      <StatsPanel stats={detail.stats} completed={!!completed} />

      {count.status === 'PAUSED' && (
        <section className="border-2 border-ink rounded p-5 my-6 flex flex-col md:flex-row md:items-center gap-4">
          <div className="flex-1">
            <h2 className="text-[17px] font-semibold">Sayım duraklatıldı</h2>
            <p className="text-[14px] text-muted mt-1">
              Okutulan kitapların tamamı kaydedildi{count.pausedAt ? ` (${fmtDateTime(count.pausedAt)})` : ''}. Kaldığınız yerden devam edebilirsiniz.
            </p>
          </div>
          <button className="btn-primary h-12 px-6 text-[15px]" onClick={() => act('resume')} disabled={!!busy}>
            <Play size={18} /> Sayıma Devam Et
          </button>
        </section>
      )}

      {count.status === 'ACTIVE' && (
        <section className="grid grid-cols-1 xl:grid-cols-[minmax(0,640px)_1fr] gap-6 my-6">
          <div className="space-y-4">
            {count.scope === 'ALL' ? (
              <div>
                <label className="label" htmlFor="phys-shelf">
                  Şu an sayılan raf <span className="text-muted font-normal">(isteğe bağlı — seçilirse yanlış raftaki kitaplar tespit edilir)</span>
                </label>
                <div className="max-w-xs">
                  <ShelfInput id="phys-shelf" value={physicalShelf} onChange={setPhysicalShelf} shelves={shelves} placeholder="Ör. A1" />
                </div>
              </div>
            ) : (
              <div className="text-[14px]">
                Sayılan raf: <ShelfText shelf={count.shelfNumber} className="text-[16px]" />
              </div>
            )}
            <div>
              <label className="label" htmlFor="scan">Kitap barkodu</label>
              <BarcodeInput
                ref={barcodeRef}
                id="scan"
                value={barcode}
                onChange={setBarcode}
                onScan={onScan}
                autoFocus
                placeholder="Barkodu okutun veya yazıp Enter tuşuna basın"
              />
              <p className="text-[12px] text-muted mt-1">Her okutmadan sonra alan temizlenir ve yeni okutmaya hazır olur. Aynı kitap ikinci kez sayılmaz.</p>
            </div>
            <ScanFeedback feedback={feedback} onConditionFixed={() => setItemsVersion((v) => v + 1)} />
          </div>
          <div>
            <h2 className="section-title mb-2">Son okutulan kitaplar</h2>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Saat</th>
                    <th>Kitap</th>
                    <th>Kayıtlı Raf</th>
                    <th>Sonuç</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.recent.length === 0 && <EmptyRow colSpan={4} text="Henüz kitap okutulmadı." />}
                  {detail.recent.map((i) => (
                    <tr key={i.id}>
                      <td className="whitespace-nowrap text-muted tabular-nums">{i.scannedAt ? new Date(i.scannedAt).toLocaleTimeString('tr-TR') : ''}</td>
                      <td>
                        {i.name}
                        <div className="text-[12px] text-muted font-mono">{i.barcode}</div>
                      </td>
                      <td>
                        <ShelfText shelf={i.currentShelf} />
                      </td>
                      <td>
                        <ResultBadge item={i} completed={false} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {completed && <CompletedSummary count={detail} />}

      <ItemsSection
        countId={id}
        completed={!!completed}
        version={itemsVersion}
        onMarkLost={(items) => {
          setLostTargets(items);
          setConfirm('lost');
        }}
      />

      <ConfirmDialog
        open={confirm === 'complete'}
        title="Sayımı Tamamla"
        busy={busy === 'complete'}
        confirmText="Sayımı Tamamla"
        onClose={() => setConfirm('')}
        onConfirm={() => act('complete')}
        message={
          <>
            <p>
              Sayım tamamlandığında okutulmayan <b>{fmtNumber(detail.stats.pending)}</b> kitap <b>"Bulunamayan"</b> olarak listelenir. Tamamlanan sayıma yeni
              okutma yapılamaz.
            </p>
            <p className="mt-2 text-muted">Bulunamayan kitaplar otomatik olarak kayıp yapılmaz; isterseniz sonuç ekranından seçerek işaretleyebilirsiniz.</p>
          </>
        }
      />
      <ConfirmDialog
        open={confirm === 'lost'}
        title="Kayıp Olarak İşaretle"
        danger
        busy={busy === 'lost'}
        confirmText={`${fmtNumber(lostTargets.length)} Kitabı Kayıp İşaretle`}
        onClose={() => setConfirm('')}
        onConfirm={markLost}
        message={
          <>
            <p>
              Seçilen <b>{fmtNumber(lostTargets.length)}</b> kitabın durumu <b>"Kayıp"</b> olarak değiştirilecek. Kayıp kitaplar ödünç verilemez ve silinemez.
            </p>
            {lostTargets.length <= 5 && (
              <ul className="mt-2 list-disc pl-5 text-[13px]">
                {lostTargets.map((t) => (
                  <li key={t.id}>
                    {t.name} — <span className="font-mono">{t.barcode}</span>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-2 text-muted">Kitap daha sonra bulunursa Kitapları Görüntüle ekranından durumu "Sağlam" yapılabilir.</p>
          </>
        }
      />
    </div>
  );
}

function StatsPanel({ stats, completed }: { stats: InventoryStats; completed: boolean }) {
  const cells: [string, number, string?][] = [
    ['Beklenen Kitap', stats.expected],
    ['Sayılan Kitap', stats.counted],
    [completed ? 'Bulunamayan Kitap' : 'Henüz Sayılmayan', stats.pending, stats.pending ? (completed ? 'text-danger' : '') : ''],
    ['Ödünç Verilen', stats.loaned, 'text-info'],
    ['Hasarlı', stats.damaged, stats.damaged ? 'text-orange' : ''],
    ['Kayıp', stats.lost, stats.lost ? 'text-danger' : ''],
    ['Yanlış Rafta', stats.misplaced, stats.misplaced ? 'text-orange' : ''],
  ];
  return (
    <section>
      <div className="border border-line rounded grid grid-cols-2 md:grid-cols-4 xl:grid-cols-8 gap-px bg-line overflow-hidden">
        {cells.map(([label, value, tone]) => (
          <div key={label} className="bg-card px-4 py-4">
            <div className="text-[13px] text-muted leading-snug">{label}</div>
            <div className={`text-[26px] font-semibold mt-1 tabular-nums ${tone || ''}`}>{fmtNumber(value)}</div>
          </div>
        ))}
        <div className="bg-card px-4 py-4">
          <div className="text-[13px] text-muted leading-snug">Tamamlanma</div>
          <div className="text-[26px] font-semibold mt-1 tabular-nums">%{stats.completion.toLocaleString('tr-TR')}</div>
        </div>
      </div>
      <div className="mt-3 h-3 rounded-full bg-subtle border border-line overflow-hidden" role="progressbar" aria-valuenow={stats.completion} aria-valuemin={0} aria-valuemax={100} aria-label="Sayım ilerlemesi">
        <div className="h-full bg-primary transition-all" style={{ width: `${Math.min(100, stats.completion)}%` }} />
      </div>
    </section>
  );
}

function ScanFeedback({ feedback, onConditionFixed }: { feedback: Feedback | null; onConditionFixed: () => void }) {
  const [fixing, setFixing] = useState(false);
  const [fixed, setFixed] = useState<number | null>(null);
  const toast = useToast();
  if (!feedback) return null;
  if (feedback.kind === 'unknown')
    return (
      <Notice kind="error">
        <div className="font-semibold">Sistemde kayıtlı olmayan barkod</div>
        <div>
          <span className="font-mono">{feedback.barcode}</span> — {feedback.message} Kitap sayıma eklenmedi.
        </div>
      </Notice>
    );
  if (feedback.kind === 'error') return <Notice kind="warning">{feedback.message}</Notice>;

  const r = feedback.data;
  const tone = r.outcome === 'DUPLICATE' ? 'warning' : r.misplaced ? 'warning' : 'success';
  const head = r.outcome === 'DUPLICATE' ? 'Bu kitap zaten sayıldı' : r.misplaced ? 'Sayıldı — kitap yanlış rafta' : 'Sayıldı';

  const markFound = async () => {
    setFixing(true);
    try {
      const res = await api.post<{ message: string }>(`/api/books/${r.book.id}/condition`, { condition: 'GOOD', note: 'Kitap sayımında bulundu' });
      toast.success(res.message);
      setFixed(r.book.id);
      onConditionFixed();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setFixing(false);
    }
  };

  return (
    <Notice kind={tone}>
      <div className="font-semibold mb-1">{head}</div>
      <div className="text-ink">
        <div className="text-[16px] font-semibold">{r.book.name}</div>
        <div>{r.book.author}</div>
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
          <span>
            Barkod: <span className="font-mono">{r.book.barcode}</span>
          </span>
          <span>
            Kayıtlı raf: <ShelfText shelf={r.book.shelfNumber} />
          </span>
          {r.physicalShelf && (
            <span>
              Sayılan raf: <span className="font-mono font-semibold">{r.physicalShelf}</span>
            </span>
          )}
        </div>
      </div>
      {r.misplaced && (
        <div className="mt-2 text-[15px] font-semibold text-ink">
          Doğru raf: <span className="font-mono text-[18px]">{r.book.shelfNumber}</span>
        </div>
      )}
      {r.warnings.length > 0 && (
        <ul className="mt-2 list-disc pl-5 text-[13px]">
          {r.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      {r.book.condition === 'LOST' && fixed !== r.book.id && (
        <button className="btn-secondary btn-sm mt-2" onClick={markFound} disabled={fixing}>
          Kitap bulundu — durumunu "Sağlam" yap
        </button>
      )}
    </Notice>
  );
}

function CompletedSummary({ count }: { count: InventoryDetail }) {
  const c = count.count;
  const cells: [string, number, string][] = [
    ['Yerinde Bulunan', c.foundCount, 'text-success'],
    ['Bulunamayan', c.missingCount, c.missingCount ? 'text-danger' : ''],
    ['Yanlış Rafta Bulunan', c.misplacedCount, c.misplacedCount ? 'text-orange' : ''],
    ['Ödünç Verilmiş', c.loanedCount, 'text-info'],
    ['Hasarlı', c.damagedCount, c.damagedCount ? 'text-orange' : ''],
    ['Önceden Kayıp Olarak İşaretlenmiş', c.lostCount, c.lostCount ? 'text-danger' : ''],
  ];
  return (
    <section className="my-6">
      <h2 className="section-title mb-3">Sayım sonucu</h2>
      <div className="border border-line rounded grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-px bg-line overflow-hidden">
        {cells.map(([label, value, tone]) => (
          <div key={label} className="bg-card px-4 py-4">
            <div className="text-[13px] text-muted leading-snug min-h-[34px]">{label}</div>
            <div className={`text-[26px] font-semibold mt-1 tabular-nums ${tone}`}>{fmtNumber(value)}</div>
          </div>
        ))}
      </div>
      {c.missingCount > 0 && (
        <p className="text-[13px] text-muted mt-2">
          Bulunamayan kitaplar otomatik olarak kayıp yapılmadı. Aşağıdaki "Bulunamayan" listesinden seçerek kayıp olarak işaretleyebilirsiniz.
        </p>
      )}
    </section>
  );
}

const OPEN_TABS: [string, string][] = [
  ['all', 'Tümü'],
  ['scanned', 'Sayılan'],
  ['pending', 'Henüz Sayılmayan'],
  ['misplaced', 'Yanlış Rafta'],
  ['loaned', 'Ödünç Verilen'],
  ['damaged', 'Hasarlı'],
  ['lost', 'Kayıp'],
];
const DONE_TABS: [string, string][] = [
  ['missing', 'Bulunamayan'],
  ['found', 'Yerinde Bulunan'],
  ['misplaced', 'Yanlış Rafta'],
  ['loaned', 'Ödünç Verilmiş'],
  ['damaged', 'Hasarlı'],
  ['lost', 'Önceden Kayıp'],
  ['all', 'Tümü'],
];

function ItemsSection({
  countId,
  completed,
  version,
  onMarkLost,
}: {
  countId: number;
  completed: boolean;
  version: number;
  onMarkLost: (items: InventoryItem[]) => void;
}) {
  const tabs = completed ? DONE_TABS : OPEN_TABS;
  const [category, setCategory] = useState(tabs[0][0]);
  const [q, setQ] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [data, setData] = useState<Omit<Paged<InventoryItem>, 'summary'> | null>(null);
  const [selected, setSelected] = useState<Map<number, InventoryItem>>(new Map());

  useEffect(() => {
    setCategory((completed ? DONE_TABS : OPEN_TABS)[0][0]);
  }, [completed]);
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => setPage(1), [category, debouncedQ, pageSize]);
  useEffect(() => setSelected(new Map()), [category, version]);

  useEffect(() => {
    let cancelled = false;
    api
      .get<Omit<Paged<InventoryItem>, 'summary'>>(`/api/inventory/${countId}/items${qs({ category, q: debouncedQ, page, pageSize })}`)
      .then((d) => !cancelled && setData(d))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [countId, category, debouncedQ, page, pageSize, version]);

  const canMark = completed && category === 'missing';
  const markable = (data?.items ?? []).filter((i) => !i.markedLostAt && i.bookExists && i.currentCondition !== 'LOST');
  const allSelected = markable.length > 0 && markable.every((i) => selected.has(i.id));
  const toggleAll = () =>
    setSelected((m) => {
      const n = new Map(m);
      if (allSelected) markable.forEach((i) => n.delete(i.id));
      else markable.forEach((i) => n.set(i.id, i));
      return n;
    });
  const toggle = (i: InventoryItem) =>
    setSelected((m) => {
      const n = new Map(m);
      if (n.has(i.id)) n.delete(i.id);
      else n.set(i.id, i);
      return n;
    });

  const cols = canMark ? 9 : 8;

  return (
    <section className="mt-8">
      <h2 className="section-title mb-3">Sayım listesi</h2>
      <div className="flex flex-wrap gap-1.5 mb-3" role="tablist">
        {tabs.map(([key, label]) => (
          <button key={key} role="tab" aria-selected={category === key} className={`btn-sm ${category === key ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setCategory(key)}>
            {label}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-end gap-3 mb-3">
        <div className="relative w-full max-w-sm">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted pointer-events-none" />
          <input className="input pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Kitap adı, yazar, barkod veya raf ara" aria-label="Sayım listesinde ara" />
        </div>
        {canMark && selected.size > 0 && (
          <button className="btn-danger" onClick={() => onMarkLost([...selected.values()])}>
            <Flag size={16} /> Seçilen {fmtNumber(selected.size)} Kitabı Kayıp Olarak İşaretle
          </button>
        )}
        {data && <span className="text-[13px] text-muted">{fmtNumber(data.total)} kitap</span>}
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              {canMark && (
                <th className="w-10">
                  <input type="checkbox" className="checkbox align-middle" checked={allSelected} onChange={toggleAll} disabled={!markable.length} aria-label="Bu sayfadakileri seç" />
                </th>
              )}
              <th className="w-14">Sıra</th>
              <th>Kitap Adı</th>
              <th>Yazar Adı</th>
              <th>Barkod</th>
              <th>Kayıtlı Raf</th>
              <th>Okutulduğu Raf</th>
              <th>Sonuç</th>
              <th>{canMark ? 'İşlem' : 'Okutma Zamanı'}</th>
            </tr>
          </thead>
          <tbody>
            {!data && (
              <tr>
                <td colSpan={cols}>
                  <Spinner />
                </td>
              </tr>
            )}
            {data?.items.length === 0 && <EmptyRow colSpan={cols} text="Bu grupta kitap yok." />}
            {data?.items.map((i) => {
              const canThis = !i.markedLostAt && i.bookExists && i.currentCondition !== 'LOST';
              return (
                <tr key={i.id}>
                  {canMark && (
                    <td>
                      <input type="checkbox" className="checkbox align-middle" checked={selected.has(i.id)} onChange={() => toggle(i)} disabled={!canThis} aria-label={`${i.name} kitabını seç`} />
                    </td>
                  )}
                  <td className="text-muted tabular-nums">{i.rowNo}</td>
                  <td className="font-medium">
                    {i.name}
                    {!i.inScope && <div className="text-[12px] text-muted font-normal">Sayım listesi dışında okutuldu</div>}
                  </td>
                  <td>{i.author}</td>
                  <td className="font-mono">{i.barcode}</td>
                  <td className="whitespace-nowrap">
                    <ShelfText shelf={i.currentShelf} />
                  </td>
                  <td className="whitespace-nowrap font-mono">{i.scannedShelf || <span className="text-muted font-sans">—</span>}</td>
                  <td>
                    <ResultBadge item={i} completed={completed} />
                  </td>
                  <td className="whitespace-nowrap">
                    {canMark ? (
                      canThis ? (
                        <button className="btn-danger btn-sm" onClick={() => onMarkLost([i])}>
                          <Flag size={14} /> Kayıp İşaretle
                        </button>
                      ) : (
                        <span className="text-[13px] text-muted">{i.markedLostAt ? 'İşaretlendi' : i.bookExists ? 'Zaten kayıp' : 'Kitap silinmiş'}</span>
                      )
                    ) : (
                      <span className="text-muted">{i.scannedAt ? fmtDateTime(i.scannedAt) : '—'}</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {data && <Pagination page={data.page} totalPages={data.totalPages} total={data.total} pageSize={pageSize} onPage={setPage} onPageSize={setPageSize} />}
      {!completed && (
        <p className="text-[12px] text-muted mt-3 flex items-center gap-1.5">
          <RefreshCw size={12} /> Liste her okutmadan sonra güncellenir. Sayım sırasında yapılan ödünç ve iade işlemleri dikkate alınır.
        </p>
      )}
    </section>
  );
}
