import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChevronDown, Eye, FileDown, FileSpreadsheet, FilterX, History, Library, ListChecks, Pencil, Printer, RefreshCw, SlidersHorizontal, Trash2, X } from 'lucide-react';
import { api, ApiError, download, qs } from '../services/api';
import { fmtDate, fmtDateTime, fmtNumber } from '../services/format';
import type { Book, BookCondition, BookDetail, BookType, ConditionLog, Loan, Paged } from '../types';
import { BarcodeInput } from '../components/BarcodeInput';
import { BookImportPanel } from '../components/BookImportPanel';
import { SHELF_REQUIRED, TYPE_NONE, TYPE_REQUIRED, TypeSelect, useTypes } from '../components/TypeSelect';
import { ConfirmDialog, InfoGrid, Modal } from '../components/Modal';
import { PageTabs } from '../components/PageTabs';
import { ShelfInput, useShelves } from '../components/ShelfInput';
import {
  BookStatusBadge,
  CONDITION_LABEL,
  EmptyRow,
  Field,
  LoanStatusBadge,
  Notice,
  PageHeader,
  Pagination,
  SHELF_NONE,
  ShelfText,
  Spinner,
  TypeText,
} from '../components/ui';
import { useToast } from '../components/Toast';
import { useAuth } from '../components/AuthProvider';
import { can, canSeeLoans, isAdmin } from '../utils/permissions';
import { LoanList } from './LoansPage';
import { TableWrap } from '../components/TableWrap';

type Summary = { all: number; available: number; loaned: number; damaged: number; lost: number };
type HistoryData = { book: Book; loans: Omit<Loan, 'book' | 'displayStatus'>[]; conditionLogs: ConditionLog[] };

const COLS = 9;

/** Kitabın silinmesini engelleyen durum; sunucu da aynı kuralı uygular */
const deleteBlock = (b: Book) => (b.status === 'LOANED' ? 'Ödünç Verildi' : b.condition !== 'GOOD' ? CONDITION_LABEL[b.condition] : null);

/**
 * KİTAPLARI GÖRÜNTÜLE — iki bölüm: tüm kitaplar ve ödünç verilen kitaplar (?sekme=odunc).
 * Ödünç kayıtları öğrenci bilgisi içerdiğinden ikinci bölüm yalnızca yetkili kullanıcıya görünür.
 */
export default function BooksPage() {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const loansAllowed = canSeeLoans(user);
  const showLoans = loansAllowed && searchParams.get('sekme') === 'odunc';
  const tabs = (
    <PageTabs
      label="Kitap listesi seçimi"
      tabs={[
        { to: '/kitaplar', label: 'Tüm Kitaplar', icon: Library, active: !showLoans },
        ...(loansAllowed ? [{ to: '/kitaplar?sekme=odunc', label: 'Ödünç Verilen Kitaplar', icon: ListChecks, active: showLoans }] : []),
      ]}
    />
  );
  return showLoans ? <LoanList tabs={tabs} /> : <BookList tabs={tabs} />;
}

function BookList({ tabs }: { tabs: ReactNode }) {
  const { user } = useAuth();
  const canAdd = can(user, 'kitap_ekleme');
  const canEdit = can(user, 'kitap_duzenleme');
  // Kitap silme yetki olarak verilemez; sunucu da yalnızca yöneticiden kabul eder
  const canDelete = isAdmin(user);
  // Başka ekranlardan gelen bağlantılar: ?ara=barkod/ad, ?durum=..., ?raf=..., ?tur=...
  const [searchParams] = useSearchParams();
  const initialQ = (searchParams.get('ara') || '').slice(0, 200);
  const [q, setQ] = useState(initialQ);
  const [debouncedQ, setDebouncedQ] = useState(initialQ.trim());
  const [field, setField] = useState('all');
  const initialStatus = searchParams.get('durum');
  const [status, setStatus] = useState(
    initialStatus && ['AVAILABLE', 'LOANED', 'DAMAGED', 'LOST'].includes(initialStatus) ? initialStatus : 'all',
  );
  const [shelf, setShelf] = useState((searchParams.get('raf') || '').slice(0, 40));
  const [bookType, setBookType] = useState((searchParams.get('tur') || '').slice(0, 20));
  const [author, setAuthor] = useState('');
  const [debouncedAuthor, setDebouncedAuthor] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [sort, setSort] = useState('name_asc');
  const [moreOpen, setMoreOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [data, setData] = useState<Paged<Book, Summary> | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [view, setView] = useState<BookDetail | null>(null);
  const [edit, setEdit] = useState<Book | null>(null);
  const [del, setDel] = useState<Book | null>(null);
  const [history, setHistory] = useState<HistoryData | null>(null);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState('');

  // Seçilen kitaplarla toplu işlemler
  const [selected, setSelected] = useState<Map<number, Book>>(new Map());
  const [bulkShelf, setBulkShelf] = useState('');
  const [bulkType, setBulkType] = useState('');
  const [bulkConfirm, setBulkConfirm] = useState<'shelf' | 'type' | 'condition' | 'delete' | null>(null);
  const [bulkCondition, setBulkCondition] = useState<BookCondition | ''>('');
  const [bulkNote, setBulkNote] = useState('');

  const toast = useToast();
  const { shelves, noShelf, reload: reloadShelves } = useShelves();
  const { types, noType, loaded: typesLoaded, reload: reloadTypes } = useTypes();

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => {
    const t = setTimeout(() => setDebouncedAuthor(author.trim()), 300);
    return () => clearTimeout(t);
  }, [author]);

  const dateError = from && to && from > to ? 'Kayıt tarihi aralığında başlangıç tarihi bitiş tarihinden sonra olamaz.' : '';

  /** Liste, yazdırma ve PDF aynı filtreleri kullanır */
  const filterParams = useMemo(
    () => ({ q: debouncedQ, field, status, shelf, bookType, author: debouncedAuthor, from: dateError ? '' : from, to: dateError ? '' : to, sort }),
    [debouncedQ, field, status, shelf, bookType, debouncedAuthor, from, to, sort, dateError],
  );

  useEffect(() => setPage(1), [filterParams, pageSize]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await api.get<Paged<Book, Summary>>(`/api/books${qs({ ...filterParams, page, pageSize })}`));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [filterParams, page, pageSize]);

  const clearFilters = () => {
    setQ('');
    setDebouncedQ('');
    setField('all');
    setStatus('all');
    setShelf('');
    setBookType('');
    setAuthor('');
    setDebouncedAuthor('');
    setFrom('');
    setTo('');
    setSort('name_asc');
  };

  const printList = () => {
    window.open(`/yazdir${qs({ kind: 'filtered', ...filterParams })}`, '_blank', 'noopener');
  };

  const downloadPdf = async () => {
    setExporting('pdf');
    try {
      toast.success(`${await download(`/api/print/books.pdf${qs({ kind: 'filtered', ...filterParams, orientation: 'portrait' })}`)} indirildi.`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setExporting('');
    }
  };

  useEffect(() => {
    load();
  }, [load]);

  const refreshAll = () => {
    load();
    reloadShelves();
    reloadTypes();
  };

  const openView = async (id: number) => {
    try {
      setView(await api.get<BookDetail>(`/api/books/${id}`));
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const openHistory = async (id: number) => {
    try {
      setHistory(await api.get<HistoryData>(`/api/books/${id}/history`));
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  /** Barkod okutulunca kitabı bul ve detayını aç */
  const onScan = async (code: string) => {
    try {
      const b = await api.get<BookDetail>(`/api/books/barcode/${encodeURIComponent(code)}`);
      openView(b.id);
    } catch (e) {
      // Bulunamadı / Geri Dönüşüm Kutusunda: sunucunun açıklaması gösterilir (hata sesiyle)
      if (e instanceof ApiError && e.status === 404) toast.error(e.message);
      else toast.error((e as Error).message);
    }
  };

  const doDelete = async () => {
    if (!del) return;
    setBusy(true);
    try {
      const r = await api.del<{ result: string; message: string }>(`/api/books/${del.id}`);
      toast.success(r.message);
      setSelected((m) => {
        const n = new Map(m);
        n.delete(del.id);
        return n;
      });
      setDel(null);
      refreshAll();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const exportFile = async (kind: 'meb' | 'inventory') => {
    setExporting(kind);
    try {
      const url =
        kind === 'meb'
          ? '/api/books/export'
          : `/api/reports${qs({ type: 'inventory', status: status === 'all' ? '' : status, shelf })}`;
      toast.success(`${await download(url)} indirildi.`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setExporting('');
    }
  };

  // ---- Seçim ----
  const pageItems = data?.items ?? [];
  const allOnPageSelected = pageItems.length > 0 && pageItems.every((b) => selected.has(b.id));
  const togglePage = () =>
    setSelected((m) => {
      const n = new Map(m);
      if (allOnPageSelected) pageItems.forEach((b) => n.delete(b.id));
      else pageItems.forEach((b) => n.set(b.id, b));
      return n;
    });
  const toggleOne = (b: Book) =>
    setSelected((m) => {
      const n = new Map(m);
      if (n.has(b.id)) n.delete(b.id);
      else n.set(b.id, b);
      return n;
    });

  const blocked = [...selected.values()].filter(deleteBlock);
  const bulkTypeName = types.find((t) => String(t.id) === bulkType)?.name ?? '';
  const doBulk = async () => {
    setBusy(true);
    try {
      const ids = [...selected.keys()];
      const body =
        bulkConfirm === 'type'
          ? { typeId: Number(bulkType) }
          : bulkConfirm === 'condition'
            ? { condition: bulkCondition, note: bulkNote.trim() || null }
            : bulkConfirm === 'shelf'
              ? { shelfNumber: bulkShelf.trim() }
              : {};
      const r = await api.post<{ message: string }>(`/api/books/bulk-${bulkConfirm}`, { ids, ...body });
      toast.success(r.message);
      setBulkConfirm(null);
      setSelected(new Map());
      setBulkShelf('');
      setBulkType('');
      setBulkCondition('');
      refreshAll();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const filtered = !!(debouncedQ || status !== 'all' || shelf || bookType || debouncedAuthor || from || to);
  const anyFilter = filtered || field !== 'all' || sort !== 'name_asc' || q || author;
  /** "Diğer Filtreler" altında kalan etkin alan sayısı */
  const moreCount = [field !== 'all', author.trim(), from, to].filter(Boolean).length;
  const shelfOptions = useMemo(() => shelves, [shelves]);

  return (
    <div>
      <PageHeader
        title="Kitapları Görüntüle"
        description={`Sisteme kayıtlı kitapları arayın, rafa göre süzün${canEdit ? ', düzenleyin' : ''} ve geçmişini görüntüleyin.`}
        actions={
          <>
            <button className="btn-secondary" onClick={refreshAll}>
              <RefreshCw size={16} /> Yenile
            </button>
            <button className="btn-secondary" onClick={printList} title="Ekrandaki arama ve filtrelere uyan kitapların yazdırılabilir listesi">
              <Printer size={16} /> Yazdır
            </button>
            <button className="btn-secondary" onClick={downloadPdf} disabled={!!exporting} title="Ekrandaki arama ve filtrelere uyan kitapların PDF listesi">
              <FileDown size={16} /> {exporting === 'pdf' ? 'Hazırlanıyor...' : 'PDF İndir'}
            </button>
            {isAdmin(user) && (
              <button className="btn-secondary" onClick={() => exportFile('inventory')} disabled={!!exporting} title="Raf numarası ve kitap durumu içeren envanter (seçili raf ve durum filtresi uygulanır)">
                <FileSpreadsheet size={16} /> {exporting === 'inventory' ? 'Hazırlanıyor...' : 'Ayrıntılı Envanter (Raflı)'}
              </button>
            )}
            <button className="btn-primary" onClick={() => exportFile('meb')} disabled={!!exporting}>
              <FileSpreadsheet size={16} /> {exporting === 'meb' ? 'Hazırlanıyor...' : 'MEB Excel Listesi'}
            </button>
          </>
        }
      />

      {tabs}

      {canAdd && <BookImportPanel onImported={refreshAll} />}

      {/* Özet ve filtreler */}
      <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1 mb-4 text-13.5">
        <span>
          Toplam Kitap: <b className="text-16">{data ? fmtNumber(data.summary.all) : '—'}</b>
        </span>
        <span>
          Kütüphanede: <b>{data ? fmtNumber(data.summary.available) : '—'}</b>
        </span>
        <span>
          Ödünç Verildi: <b>{data ? fmtNumber(data.summary.loaned) : '—'}</b>
        </span>
        <span>
          Hasarlı: <b>{data ? fmtNumber(data.summary.damaged) : '—'}</b>
        </span>
        <span>
          Kayıp: <b>{data ? fmtNumber(data.summary.lost) : '—'}</b>
        </span>
      </div>

      <div className="filtre-satiri mb-3">
        <div className="filtre-genis">
          <label className="label" htmlFor="search">Ara</label>
          <BarcodeInput id="search" value={q} onChange={setQ} onScan={onScan} large={false} placeholder="Yazın veya barkod okutun" />
        </div>
        <div>
          <label className="label" htmlFor="type-filter">Tür</label>
          <select id="type-filter" className="input" value={bookType} onChange={(e) => setBookType(e.target.value)}>
            <option value="">Tümü</option>
            {types.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({fmtNumber(t.bookCount)})
              </option>
            ))}
            <option value={TYPE_NONE}>
              Belirtilmemiş ({fmtNumber(noType)})
            </option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor="shelf-filter">Raf</label>
          <select id="shelf-filter" className="input" value={shelf} onChange={(e) => setShelf(e.target.value)}>
            <option value="">Tümü</option>
            {shelfOptions.map((s) => (
              <option key={s.shelf} value={s.shelf}>
                {s.shelf} ({fmtNumber(s.count)})
              </option>
            ))}
            <option value={SHELF_NONE}>
              Belirtilmemiş ({fmtNumber(noShelf)})
            </option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor="status">Kitap Durumu</label>
          <select id="status" className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="all">Tümü</option>
            <option value="AVAILABLE">Kütüphanede</option>
            <option value="LOANED">Ödünç Verildi</option>
            <option value="DAMAGED">Hasarlı</option>
            <option value="LOST">Kayıp</option>
          </select>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 mb-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <button className="btn-secondary" onClick={() => setMoreOpen((v) => !v)} aria-expanded={moreOpen} aria-controls="diger-filtreler">
            <SlidersHorizontal size={16} /> Diğer Filtreler{moreCount > 0 && ` (${moreCount})`}
            <ChevronDown size={16} className={`text-muted transition-transform ${moreOpen ? 'rotate-180' : ''}`} />
          </button>
          {anyFilter && (
            <button className="btn-secondary" onClick={clearFilters}>
              <FilterX size={16} /> Filtreleri Temizle
            </button>
          )}
          <span className="text-13.5" aria-live="polite">
            {loading && data ? (
              <span className="text-muted">Aranıyor...</span>
            ) : (
              <>
                Bulunan: <b>{data ? fmtNumber(data.total) : '—'}</b> kitap
              </>
            )}
          </span>
        </div>
        <div className="flex items-center gap-2 max-w-full">
          <label className="text-13 font-semibold shrink-0" htmlFor="sort">Sıralama</label>
          <select id="sort" className="input w-56 min-w-0" value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="name_asc">Kitap adı (A → Z)</option>
            <option value="name_desc">Kitap adı (Z → A)</option>
            <option value="author_asc">Yazar adı (A → Z)</option>
            <option value="author_desc">Yazar adı (Z → A)</option>
            <option value="barcode_asc">Barkod</option>
            <option value="shelf_asc">Raf numarası (A → Z)</option>
            <option value="shelf_desc">Raf numarası (Z → A)</option>
            <option value="newest">Son eklenen</option>
            <option value="oldest">İlk eklenen</option>
          </select>
        </div>
      </div>
      {/* Daha seyrek kullanılan alanlar; kapalıyken de uygulanır, sayısı düğmede görünür */}
      <div id="diger-filtreler" hidden={!moreOpen} className="mb-3 p-4 border border-line rounded bg-subtle">
        <div className="filtre-satiri">
          <div>
            <label className="label" htmlFor="field">Arama Alanı</label>
            <select id="field" className="input" value={field} onChange={(e) => setField(e.target.value)}>
              <option value="all">Tüm alanlar</option>
              <option value="name">Kitap adı</option>
              <option value="author">Yazar adı</option>
              <option value="barcode">Barkod kodu</option>
              <option value="type">Tür</option>
              <option value="shelf">Raf numarası</option>
              <option value="status">Kitap durumu</option>
            </select>
          </div>
          <div>
            <label className="label" htmlFor="author-filter">Yazar</label>
            <input
              id="author-filter"
              className="input"
              value={author}
              onChange={(e) => setAuthor(e.target.value)}
              placeholder="Yazar adı"
              autoComplete="off"
            />
          </div>
          <div>
            <label className="label" htmlFor="from">Kayıt (başlangıç)</label>
            <input id="from" type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} max={to || undefined} />
          </div>
          <div>
            <label className="label" htmlFor="to">Kayıt (bitiş)</label>
            <input id="to" type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} min={from || undefined} />
          </div>
        </div>
      </div>
      {dateError && (
        <div className="mb-3">
          <Notice kind="warning">{dateError}</Notice>
        </div>
      )}

      {/* Seçilen kitaplarla toplu işlemler */}
      {selected.size > 0 && (
        <div className="mb-4 p-3 border border-line rounded bg-subtle">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
            <div className="text-13.5 font-semibold">{fmtNumber(selected.size)} kitap seçildi</div>
            <div className="flex flex-wrap gap-2">
              <button className="btn-secondary" onClick={() => setSelected(new Map())}>
                <X size={16} /> Seçimi Temizle
              </button>
              {canDelete && (
                <button className="btn-danger" onClick={() => setBulkConfirm('delete')}>
                  <Trash2 size={16} /> Seçilenleri Sil
                </button>
              )}
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            <div>
              <label className="label" htmlFor="bulk-type">Yeni tür</label>
              <div className="flex gap-2">
                <select id="bulk-type" className="input min-w-0" value={bulkType} onChange={(e) => setBulkType(e.target.value)}>
                  <option value="">Tür seçin</option>
                  {types.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
                <button className="btn-primary shrink-0" onClick={() => setBulkConfirm('type')} disabled={!bulkType}>
                  Güncelle
                </button>
              </div>
            </div>
            <div>
              <label className="label" htmlFor="bulk-shelf">Yeni raf numarası</label>
              <div className="flex gap-2">
                <ShelfInput id="bulk-shelf" value={bulkShelf} onChange={setBulkShelf} shelves={shelves} />
                <button className="btn-primary shrink-0" onClick={() => setBulkConfirm('shelf')} disabled={!bulkShelf.trim()}>
                  Güncelle
                </button>
              </div>
            </div>
            <div>
              <label className="label" htmlFor="bulk-condition">Yeni kitap durumu</label>
              <div className="flex gap-2">
                <select
                  id="bulk-condition"
                  className="input min-w-0"
                  value={bulkCondition}
                  onChange={(e) => setBulkCondition(e.target.value as BookCondition | '')}
                >
                  <option value="">Durum seçin</option>
                  <option value="DAMAGED">Hasarlı</option>
                  <option value="LOST">Kayıp</option>
                  <option value="GOOD">Sağlam</option>
                </select>
                <button
                  className="btn-primary shrink-0"
                  onClick={() => {
                    setBulkNote('');
                    setBulkConfirm('condition');
                  }}
                  disabled={!bulkCondition}
                >
                  Güncelle
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {error && <Notice kind="error">{error}</Notice>}

      <TableWrap>
        <table className="table">
          <thead>
            <tr>
              {canEdit && (
                <th className="w-10">
                  <input
                    type="checkbox"
                    className="checkbox align-middle"
                    checked={allOnPageSelected}
                    onChange={togglePage}
                    disabled={!pageItems.length}
                    aria-label="Bu sayfadaki tüm kitapları seç"
                    title="Bu sayfadaki tüm kitapları seç"
                  />
                </th>
              )}
              <th className="w-16">Sıra No</th>
              <th>Kitap Adı</th>
              <th>Yazar Adı</th>
              <th>Tür</th>
              <th>Barkod Kodu</th>
              <th>Raf Numarası</th>
              <th>Kitap Durumu</th>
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
            {data?.items.length === 0 && <EmptyRow colSpan={COLS} text={filtered ? 'Aramanıza uygun kitap bulunamadı.' : 'Henüz kitap kaydı bulunmuyor.'} />}
            {data?.items.map((b) => {
              const locked = !!deleteBlock(b);
              return (
                <tr key={b.id} className={selected.has(b.id) ? 'bg-subtle' : ''}>
                  {canEdit && (
                    <td>
                      <input
                        type="checkbox"
                        className="checkbox align-middle"
                        checked={selected.has(b.id)}
                        onChange={() => toggleOne(b)}
                        aria-label={`${b.name} kitabını seç`}
                      />
                    </td>
                  )}
                  <td className="tabular-nums text-muted">{b.rowNo}</td>
                  <td className="font-medium">{b.name}</td>
                  <td>{b.author}</td>
                  <td>
                    <TypeText type={b.type} />
                  </td>
                  <td className="font-mono">{b.barcode}</td>
                  <td className="whitespace-nowrap">
                    <ShelfText shelf={b.shelfNumber} />
                  </td>
                  <td>
                    <BookStatusBadge status={b.status} condition={b.condition} />
                  </td>
                  <td>
                    <div className="flex justify-end gap-1.5">
                      <button className="btn-secondary btn-sm" onClick={() => openView(b.id)} title="Görüntüle">
                        <Eye size={15} /> <span className="hidden 2xl:inline">Görüntüle</span>
                      </button>
                      {canEdit && (
                        <button className="btn-secondary btn-sm" onClick={() => setEdit(b)} title="Düzenle">
                          <Pencil size={15} /> <span className="hidden 2xl:inline">Düzenle</span>
                        </button>
                      )}
                      <button className="btn-secondary btn-sm" onClick={() => openHistory(b.id)} title="Kitap Geçmişi">
                        <History size={15} /> <span className="hidden 2xl:inline">Kitap Geçmişi</span>
                      </button>
                      {canDelete && (
                        <button
                          className="btn-danger btn-sm"
                          onClick={() => setDel(b)}
                          disabled={locked}
                          title={
                            b.status === 'LOANED'
                              ? 'Ödünç verilmiş kitap silinemez'
                              : b.condition !== 'GOOD'
                                ? `${CONDITION_LABEL[b.condition]} olarak işaretlenmiş kitap silinemez`
                                : 'Sil'
                          }
                        >
                          <Trash2 size={15} /> <span className="hidden 2xl:inline">Sil</span>
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableWrap>
      {data && (
        <Pagination page={data.page} totalPages={data.totalPages} total={data.total} pageSize={pageSize} onPage={setPage} onPageSize={setPageSize} />
      )}

      {/* Görüntüle */}
      <Modal open={!!view} title="Kitap Bilgileri" onClose={() => setView(null)} width="lg" footer={<button className="btn-secondary" onClick={() => setView(null)}>Kapat</button>}>
        {view && (
          <div className="space-y-5">
            <InfoGrid
              rows={[
                ['Kitap Adı', view.name],
                ['Yazar Adı', view.author],
                ['Kitap Barkod Kodu', <span className="font-mono">{view.barcode}</span>],
                ['Tür', <TypeText type={view.type} />],
                ['Raf Numarası', <ShelfText shelf={view.shelfNumber} />],
                ['Kitap Durumu', <BookStatusBadge status={view.status} condition={view.condition} />],
                ['Kayıt Tarihi', fmtDateTime(view.createdAt)],
                ['Son Güncelleme', fmtDateTime(view.updatedAt)],
              ]}
            />
            {view.activeLoan && (
              <div>
                <h3 className="section-title mb-2">Kitabın bulunduğu öğrenci</h3>
                <InfoGrid
                  rows={[
                    ['Öğrenci', `${view.activeLoan.studentFirstName} ${view.activeLoan.studentLastName}`],
                    ['Okul Numarası', view.activeLoan.studentSchoolNumber],
                    ['Verilme Tarihi', fmtDate(view.activeLoan.loanDate)],
                    ['Planlanan İade', fmtDate(view.activeLoan.dueDate)],
                    ['Durum', <LoanStatusBadge status={view.activeLoan.isOverdue ? 'OVERDUE' : 'ACTIVE'} days={view.activeLoan.overdueDays} />],
                  ]}
                />
              </div>
            )}
            {canEdit && !view.isArchived && (
              <ConditionEditor
                book={view}
                onChanged={async () => {
                  await openView(view.id);
                  load();
                }}
              />
            )}
            <ConditionHistory logs={view.conditionLogs ?? []} />
          </div>
        )}
      </Modal>

      {edit && (
        <EditBookModal
          book={edit}
          shelves={shelves}
          types={types}
          typesLoaded={typesLoaded}
          onTypeAdded={reloadTypes}
          onClose={() => setEdit(null)}
          onSaved={() => {
            setEdit(null);
            refreshAll();
          }}
        />
      )}

      <ConfirmDialog
        open={!!del}
        title="Kitabı Sil"
        danger
        busy={busy}
        confirmText="Geri Dönüşüm Kutusuna Taşı"
        onClose={() => setDel(null)}
        onConfirm={doDelete}
        message={
          del && (
            <>
              <p>
                <b>{del.name}</b> ({del.author}) — <span className="font-mono">{del.barcode}</span> · Raf: <ShelfText shelf={del.shelfNumber} />
              </p>
              <p className="mt-2">Bu kitabı silmek istediğinize emin misiniz?</p>
              <p className="mt-2 text-muted">
                Kitap Geri Dönüşüm Kutusuna taşınır; envanterde görünmez, ödünç verilemez ve sayıma dahil edilmez. Barkod, raf numarası, fiziksel
                durum ve geçmiş işlemler korunur. Gerekirse Geri Dönüşüm Kutusu ekranından geri yükleyebilirsiniz.
              </p>
            </>
          )
        }
      />

      <ConfirmDialog
        open={bulkConfirm === 'type' || bulkConfirm === 'shelf'}
        title={bulkConfirm === 'type' ? 'Toplu Tür Güncelleme' : 'Toplu Raf Güncelleme'}
        busy={busy}
        confirmText={bulkConfirm === 'type' ? 'Türü Güncelle' : 'Rafı Güncelle'}
        onClose={() => setBulkConfirm(null)}
        onConfirm={doBulk}
        message={
          <>
            <p>
              Seçilen <b>{fmtNumber(selected.size)}</b> kitabın {bulkConfirm === 'type' ? 'türü' : 'raf numarası'}{' '}
              {bulkConfirm === 'type' ? <b>{bulkTypeName}</b> : <b className="font-mono">{bulkShelf.trim()}</b>} olarak güncellenecek.
            </p>
            <p className="mt-2 text-muted">Kitapların diğer bilgileri ve ödünç durumları değişmez.</p>
          </>
        }
      />

      <ConfirmDialog
        open={bulkConfirm === 'condition'}
        title="Toplu Durum Güncelleme"
        busy={busy}
        confirmText="Durumu Güncelle"
        onClose={() => setBulkConfirm(null)}
        onConfirm={doBulk}
        message={
          <>
            <p>
              Seçilen <b>{fmtNumber(selected.size)}</b> kitabın durumu <b>{bulkCondition && CONDITION_LABEL[bulkCondition]}</b> olarak güncellenecek.
            </p>
            <div className="mt-3">
              <label className="label" htmlFor="bulk-note">
                Açıklama <span className="text-muted font-normal">(isteğe bağlı)</span>
              </label>
              <input id="bulk-note" className="input" value={bulkNote} onChange={(e) => setBulkNote(e.target.value)} maxLength={500} autoComplete="off" />
            </div>
            <p className="mt-3 text-muted">
              {bulkCondition === 'GOOD' ? 'Sağlam kitaplar yeniden ödünç verilebilir.' : 'Hasarlı ve kayıp kitaplar ödünç verilemez ve silinemez.'} Ödünçteki
              kitapların ödünç kaydı açık kalır.
            </p>
          </>
        }
      />

      <ConfirmDialog
        open={bulkConfirm === 'delete'}
        title="Seçilen Kitapları Sil"
        danger
        busy={busy}
        confirmText={blocked.length === selected.size ? 'Silinecek Kitap Yok' : 'Geri Dönüşüm Kutusuna Taşı'}
        disabled={blocked.length === selected.size}
        onClose={() => setBulkConfirm(null)}
        onConfirm={doBulk}
        message={
          <>
            {blocked.length < selected.size && (
              <p>
                <b>{fmtNumber(selected.size - blocked.length)}</b> kitap Geri Dönüşüm Kutusuna taşınacak. Emin misiniz?
              </p>
            )}
            {blocked.length > 0 && (
              <div className="mt-3">
                <Notice kind="warning">
                  <b>{fmtNumber(blocked.length)}</b> kitap silinmeyecek; ödünçteki, hasarlı ve kayıp kitaplar silinemez:
                  <ul className="mt-1 list-disc pl-5">
                    {blocked.slice(0, 5).map((b) => (
                      <li key={b.id}>
                        {b.name} ({deleteBlock(b)})
                      </li>
                    ))}
                    {blocked.length > 5 && <li>ve {fmtNumber(blocked.length - 5)} kitap daha</li>}
                  </ul>
                </Notice>
              </div>
            )}
            {blocked.length < selected.size && (
              <p className="mt-3 text-muted">Silinen kitapları Geri Dönüşüm Kutusu ekranından geri yükleyebilirsiniz.</p>
            )}
          </>
        }
      />

      <Modal open={!!history} title="Kitap Geçmişi" onClose={() => setHistory(null)} width="xl" footer={<button className="btn-secondary" onClick={() => setHistory(null)}>Kapat</button>}>
        {history && (
          <div className="space-y-4">
            <div className="text-13.5 flex flex-wrap items-center gap-x-2 gap-y-1">
              <b>{history.book.name}</b> — {history.book.author} · <span className="font-mono">{history.book.barcode}</span> · Raf:{' '}
              <ShelfText shelf={history.book.shelfNumber} />
              <BookStatusBadge status={history.book.status} condition={history.book.condition} />
            </div>
            <div>
              <h3 className="section-title mb-2">Ödünç geçmişi</h3>
              <TableWrap>
                <table className="table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Öğrenci</th>
                      <th>Okul No</th>
                      <th>Verilme</th>
                      <th>Planlanan İade</th>
                      <th>İade Tarihi</th>
                      <th>Durum</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.loans.length === 0 && <EmptyRow colSpan={7} text="Bu kitap henüz ödünç verilmedi." />}
                    {history.loans.map((l, i) => {
                      const st = l.status === 'RETURNED' ? 'RETURNED' : l.overdueDays > 0 ? 'OVERDUE' : 'ACTIVE';
                      return (
                        <tr key={l.id}>
                          <td className="text-muted">{history.loans.length - i}</td>
                          <td>
                            {l.studentFirstName} {l.studentLastName}
                          </td>
                          <td>{l.studentSchoolNumber}</td>
                          <td className="whitespace-nowrap">{fmtDate(l.loanDate)}</td>
                          <td className="whitespace-nowrap">{fmtDate(l.dueDate)}</td>
                          <td className="whitespace-nowrap">{fmtDate(l.returnDate)}</td>
                          <td>
                            <LoanStatusBadge status={st} days={st === 'OVERDUE' ? l.overdueDays : undefined} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </TableWrap>
            </div>
            <ConditionHistory logs={history.conditionLogs} />
          </div>
        )}
      </Modal>
    </div>
  );
}

/** Fiziksel durum değiştirme (Sağlam / Hasarlı / Kayıp). Ödünç durumu buradan değiştirilemez. */
function ConditionEditor({ book, onChanged }: { book: BookDetail; onChanged: () => void }) {
  const [condition, setCondition] = useState<BookCondition>(book.condition);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  useEffect(() => {
    setCondition(book.condition);
    setNote('');
  }, [book.id, book.condition]);

  const goodLabel = book.condition === 'DAMAGED' ? 'Sağlam (onarıldı)' : book.condition === 'LOST' ? 'Sağlam (bulundu)' : 'Sağlam';

  const save = async () => {
    setBusy(true);
    try {
      const r = await api.post<{ message: string }>(`/api/books/${book.id}/condition`, { condition, note: note.trim() || null });
      toast.success(r.message);
      onChanged();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="border border-line rounded p-4 space-y-3">
      <h3 className="section-title">Fiziksel Durum</h3>
      <p className="text-13 text-muted">
        Hasarlı ve kayıp kitaplar ödünç verilemez ve silinemez. Ödünç durumu yalnızca Kitap Ödünç İşlemleri ekranından değişir; kitap ödünçteyse
        durumunun değiştirilmesi ödünç kaydını kapatmaz.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-[calc(200px*var(--genislik))_1fr] gap-3">
        <div>
          <label className="label" htmlFor="cond">Durum</label>
          <select id="cond" className="input" value={condition} onChange={(e) => setCondition(e.target.value as BookCondition)}>
            <option value="GOOD">{goodLabel}</option>
            <option value="DAMAGED">Hasarlı</option>
            <option value="LOST">Kayıp</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor="cond-note">
            Açıklama <span className="text-muted font-normal">(isteğe bağlı)</span>
          </label>
          <input id="cond-note" className="input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="Ör. Kapağı yırtık, cilde gönderildi" />
        </div>
      </div>
      <div className="flex justify-end">
        <button className="btn-primary" onClick={save} disabled={busy || condition === book.condition}>
          {busy ? 'Kaydediliyor...' : 'Durumu Güncelle'}
        </button>
      </div>
    </div>
  );
}

function ConditionHistory({ logs }: { logs: ConditionLog[] }) {
  return (
    <div>
      <h3 className="section-title mb-2">Durum geçmişi</h3>
      <TableWrap>
        <table className="table">
          <thead>
            <tr>
              <th>Tarih</th>
              <th>Önceki Durum</th>
              <th>Yeni Durum</th>
              <th>Açıklama</th>
              <th>İşlemi Yapan</th>
            </tr>
          </thead>
          <tbody>
            {logs.length === 0 && <EmptyRow colSpan={5} text="Durum değişikliği kaydı bulunmuyor." />}
            {logs.map((l) => (
              <tr key={l.id}>
                <td className="whitespace-nowrap">{fmtDateTime(l.createdAt)}</td>
                <td>{CONDITION_LABEL[l.fromCondition]}</td>
                <td className="font-medium">{CONDITION_LABEL[l.toCondition]}</td>
                <td className="break-words">
                  {l.note || <span className="text-muted">—</span>}
                  {l.source === 'INVENTORY' && <span className="text-muted"> (Kitap sayımı)</span>}
                </td>
                <td>{l.username || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
    </div>
  );
}

function EditBookModal({
  book,
  shelves,
  types,
  typesLoaded,
  onTypeAdded,
  onClose,
  onSaved,
}: {
  book: Book;
  shelves: { shelf: string; count: number }[];
  types: BookType[];
  typesLoaded: boolean;
  onTypeAdded: () => Promise<void>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(book.name);
  const [type, setType] = useState(String(book.type?.id ?? ''));
  const [checked, setChecked] = useState(false);
  const [author, setAuthor] = useState(book.author);
  const [barcode, setBarcode] = useState(book.barcode);
  const [shelf, setShelf] = useState(book.shelfNumber ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const typeError = checked && !type ? TYPE_REQUIRED : undefined;
  const shelfError = checked && !shelf.trim() ? SHELF_REQUIRED : undefined;

  const save = async (e?: FormEvent) => {
    e?.preventDefault();
    setError('');
    setChecked(true);
    if (!name.trim() || !author.trim() || !barcode.trim()) {
      setError('Kitap adı, yazar adı ve barkod kodu zorunludur.');
      return;
    }
    if (!type || !shelf.trim()) {
      document.getElementById(type ? 'e-shelf' : 'e-type')?.focus();
      return;
    }
    setBusy(true);
    try {
      const r = await api.put<{ message: string }>(`/api/books/${book.id}`, {
        name,
        author,
        barcode: barcode.trim(),
        shelfNumber: shelf.trim(),
        typeId: Number(type),
      });
      toast.success(r.message);
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title="Kitabı Düzenle"
      onClose={onClose}
      footer={
        <>
          <button className="btn-secondary" onClick={onClose}>
            Vazgeç
          </button>
          <button className="btn-primary" onClick={() => save()} disabled={busy}>
            {busy ? 'Kaydediliyor...' : 'Değişiklikleri Kaydet'}
          </button>
        </>
      }
    >
      <form onSubmit={save} className="space-y-4" noValidate>
        <Field label="Kitap Adı" htmlFor="e-name">
          <input id="e-name" className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </Field>
        <Field label="Yazar Adı" htmlFor="e-author">
          <input id="e-author" className="input" value={author} onChange={(e) => setAuthor(e.target.value)} />
        </Field>
        <TypeSelect
          id="e-type"
          value={type}
          onChange={setType}
          // Liste yüklenemediyse kitabın kayıtlı türü seçenek olarak kalır
          types={types.length || !book.type ? types : [book.type]}
          loaded={typesLoaded}
          onTypeAdded={onTypeAdded}
          error={typeError}
        />
        <Field label="Kitap Barkod Kodu" htmlFor="e-barcode">
          <input id="e-barcode" className="input font-mono" value={barcode} onChange={(e) => setBarcode(e.target.value)} />
        </Field>
        <Field label="Raf Numarası" htmlFor="e-shelf" error={shelfError}>
          <ShelfInput id="e-shelf" value={shelf} onChange={setShelf} shelves={shelves} invalid={!!shelfError} required />
        </Field>
        {error && <Notice kind="error">{error}</Notice>}
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}
