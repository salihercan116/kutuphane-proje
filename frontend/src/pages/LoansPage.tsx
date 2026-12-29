import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowDownToLine, CalendarPlus, Eye, FilterX, Loader2, Pencil, RefreshCw, Search } from 'lucide-react';
import { api, qs } from '../services/api';
import { playSound } from '../services/sound';
import { fmtDate, fmtDateTime, fmtNumber, toInputDate, todayInput } from '../services/format';
import type { Loan, LoanExtension, Paged } from '../types';
import { ConfirmDialog, InfoGrid, Modal } from '../components/Modal';
import { EmptyRow, LoanStatusBadge, Notice, PageHeader, Pagination, ShelfText, Spinner } from '../components/ui';
import { useToast } from '../components/Toast';
import { useAuth } from '../components/AuthProvider';
import { can } from '../utils/permissions';
import { TableWrap } from '../components/TableWrap';

type Summary = { active: number; overdue: number; returned: number; all: number };
const FILTERS = [
  { value: 'all', label: 'Tüm İşlemler', key: 'all' },
  { value: 'active', label: 'Aktif Ödünç İşlemleri', key: 'active' },
  { value: 'overdue', label: 'İade Süresi Geçenler', key: 'overdue' },
  { value: 'returned', label: 'İade Edilenler', key: 'returned' },
] as const;

/** Kitapları Görüntüle ekranının "Ödünç Verilen Kitaplar" bölümü. Ana sayfadan ?filtre=overdue gibi açılabilir. */
export function LoanList({ tabs }: { tabs: ReactNode }) {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const initialFilter = searchParams.get('filtre');
  const [q, setQ] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [field, setField] = useState('all');
  const [filter, setFilter] = useState<string>(FILTERS.some((f) => f.value === initialFilter) ? initialFilter! : 'active');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [data, setData] = useState<Paged<Loan, Summary> | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [detail, setDetail] = useState<Loan | null>(null);
  const [edit, setEdit] = useState<Loan | null>(null);
  const [ret, setRet] = useState<Loan | null>(null);
  const [extend, setExtend] = useState<Loan | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => setPage(1), [debouncedQ, field, filter, pageSize]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await api.get<Paged<Loan, Summary>>(`/api/loans${qs({ q: debouncedQ, field, filter, page, pageSize })}`));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [debouncedQ, field, filter, page, pageSize]);

  useEffect(() => {
    load();
  }, [load]);

  const doReturn = async () => {
    if (!ret) return;
    setBusy(true);
    try {
      const r = await api.post<{ message: string }>('/api/loans/return', { loanId: ret.id });
      playSound('success');
      toast.success(r.message);
      setRet(null);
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
        title="Kitapları Görüntüle"
        description="Hangi kitabın hangi öğrencide olduğunu takip edin. Öğrenci adı, soyadı, okul numarası, kitap adı, yazar veya barkod ile arayın."
        actions={
          <button className="btn-secondary" onClick={load}>
            <RefreshCw size={16} /> Yenile
          </button>
        }
      />
      {tabs}

      <div className="flex flex-wrap border-b border-line mb-4">
        {FILTERS.map((f) => {
          const count = data?.summary[f.key];
          const active = filter === f.value;
          return (
            <button
              key={f.value}
              onClick={() => setFilter(f.value)}
              className={`px-4 h-10 -mb-px border-b-2 text-13.5 ${active ? 'border-ink text-ink font-semibold' : 'border-transparent text-muted hover:text-ink'}`}
            >
              {f.label}
              {count !== undefined && (
                <span className={`ml-2 tabular-nums ${f.key === 'overdue' && count ? 'text-danger' : ''}`}>({fmtNumber(count)})</span>
              )}
            </button>
          );
        })}
      </div>

      <div className="filters">
        <div>
          <label className="label" htmlFor="lq">Ara</label>
          <div className="relative">
            <Search size={17} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input
              id="lq"
              className="input input-icon"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Okul numarası, öğrenci adı/soyadı, kitap adı, yazar, barkod veya raf"
              autoComplete="off"
            />
          </div>
        </div>
        <div>
          <label className="label" htmlFor="lfield">Arama Alanı</label>
          <select id="lfield" className="input" value={field} onChange={(e) => setField(e.target.value)}>
            <option value="all">Tüm alanlar</option>
            <option value="firstName">Öğrenci adı</option>
            <option value="lastName">Öğrenci soyadı</option>
            <option value="schoolNumber">Okul numarası</option>
            <option value="bookName">Kitap adı</option>
            <option value="author">Yazar adı</option>
            <option value="barcode">Barkod kodu</option>
            <option value="shelf">Raf numarası</option>
          </select>
        </div>
      </div>
      <div className="mb-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <button
            className="btn-secondary"
            onClick={() => {
              setQ('');
              setDebouncedQ('');
              setField('all');
            }}
            disabled={!q && field === 'all'}
          >
            <FilterX size={16} /> Filtreleri Temizle
          </button>
          {data && (
            <span className="text-13.5">
              Bulunan: <b>{fmtNumber(data.total)}</b> kayıt
            </span>
          )}
        </div>
      </div>

      {error && <Notice kind="error">{error}</Notice>}

      <TableWrap>
        <table className="table">
          <thead>
            <tr>
              <th>Sıra No</th>
              <th>Kitap Adı</th>
              <th>Yazar Adı</th>
              <th>Kitap Barkod Kodu</th>
              <th>Raf</th>
              <th>Öğrenci Adı</th>
              <th>Öğrenci Soyadı</th>
              <th>Okul Numarası</th>
              <th>Verilme Tarihi</th>
              <th>Planlanan İade Tarihi</th>
              <th>Durum</th>
              <th className="text-right">İşlemler</th>
            </tr>
          </thead>
          <tbody>
            {!data && loading && (
              <tr>
                <td colSpan={12}>
                  <Spinner />
                </td>
              </tr>
            )}
            {data?.items.length === 0 && <EmptyRow colSpan={12} text="Kayıt bulunamadı." />}
            {data?.items.map((l) => (
              <tr key={l.id} className={l.displayStatus === 'OVERDUE' ? 'row-error' : ''}>
                <td className="tabular-nums text-muted">{l.rowNo}</td>
                <td className="font-medium">{l.book.name}</td>
                <td>{l.book.author}</td>
                <td className="font-mono">{l.book.barcode}</td>
                <td className="whitespace-nowrap">
                  <ShelfText shelf={l.book.shelfNumber} />
                </td>
                <td>{l.studentFirstName}</td>
                <td>{l.studentLastName}</td>
                <td className="tabular-nums">{l.studentSchoolNumber}</td>
                <td className="whitespace-nowrap">{fmtDate(l.loanDate)}</td>
                <td className="whitespace-nowrap">
                  {fmtDate(l.dueDate)}
                  {l.extensionCount > 0 && <div className="text-12 text-muted">{l.extensionCount} kez uzatıldı</div>}
                </td>
                <td>
                  <LoanStatusBadge status={l.displayStatus} days={l.overdueDays} />
                </td>
                <td>
                  <div className="actions-wrap flex justify-end gap-1.5">
                    <button className="btn-secondary btn-sm" onClick={() => setDetail(l)} title="Detayları Gör">
                      <Eye size={15} />
                    </button>
                    {can(user, 'uye_yonetimi') && (
                      <button className="btn-secondary btn-sm" onClick={() => setEdit(l)} title="Ödünç Bilgilerini Düzenle">
                        <Pencil size={15} />
                      </button>
                    )}
                    {can(user, 'kitap_verme') && l.status === 'ACTIVE' && (
                      <button className="btn-secondary btn-sm" onClick={() => setExtend(l)} title="İade Süresini Uzat">
                        <CalendarPlus size={15} /> <span>Süreyi Uzat</span>
                      </button>
                    )}
                    {can(user, 'kitap_alma') && l.status === 'ACTIVE' && (
                      <button className="btn-primary btn-sm" onClick={() => setRet(l)} title="İade Al">
                        <ArrowDownToLine size={15} /> İade Al
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
      {data && <Pagination page={data.page} totalPages={data.totalPages} total={data.total} pageSize={pageSize} onPage={setPage} onPageSize={setPageSize} />}

      <Modal open={!!detail} title="Ödünç İşlemi Detayı" width="lg" onClose={() => setDetail(null)} footer={<button className="btn-secondary" onClick={() => setDetail(null)}>Kapat</button>}>
        {detail && (
          <div className="space-y-4">
            <InfoGrid
              rows={[
                ['İşlem No', detail.id],
                ['Kitap Adı', detail.book.name],
                ['Yazar Adı', detail.book.author],
                ['Kitap Barkod Kodu', <span className="font-mono">{detail.book.barcode}</span>],
                ['Raf Numarası', <ShelfText shelf={detail.book.shelfNumber} />],
                ['Öğrenci Adı Soyadı', `${detail.studentFirstName} ${detail.studentLastName}`],
                ['Okul Numarası', detail.studentSchoolNumber],
                ['Verilme Tarihi', fmtDateTime(detail.loanDate)],
                ['Planlanan İade Tarihi', fmtDate(detail.dueDate)],
                ...(detail.extensionCount > 0
                  ? ([
                      ['İlk Planlanan İade Tarihi', fmtDate(detail.originalDueDate)],
                      ['Uzatma Sayısı', `${detail.extensionCount} kez`],
                    ] as [string, string][])
                  : []),
                ['İade Tarihi', detail.returnDate ? fmtDateTime(detail.returnDate) : '—'],
                ['Gecikme', detail.overdueDays ? `${detail.overdueDays} gün` : 'Yok'],
                ['Durum', <LoanStatusBadge status={detail.displayStatus} />],
              ]}
            />
            {detail.extensionCount > 0 && <ExtensionHistory loanId={detail.id} />}
          </div>
        )}
      </Modal>

      {extend && (
        <ExtendLoanModal
          loan={extend}
          onClose={() => setExtend(null)}
          onSaved={() => {
            setExtend(null);
            load();
          }}
        />
      )}

      {edit && (
        <EditLoanModal
          loan={edit}
          onClose={() => setEdit(null)}
          onSaved={() => {
            setEdit(null);
            load();
          }}
        />
      )}

      <ConfirmDialog
        open={!!ret}
        title="Kitabı İade Al"
        busy={busy}
        confirmText="Kitabı İade Al"
        onClose={() => setRet(null)}
        onConfirm={doReturn}
        message={
          ret && (
            <>
              <p>
                <b>{ret.book.name}</b> (<span className="font-mono">{ret.book.barcode}</span>) · Raf: <ShelfText shelf={ret.book.shelfNumber} />
              </p>
              <p className="mt-1">
                Öğrenci: {ret.studentFirstName} {ret.studentLastName} — {ret.studentSchoolNumber}
              </p>
              {ret.overdueDays > 0 && <p className="mt-1 text-danger font-medium">{ret.overdueDays} gün gecikme</p>}
            </>
          )
        }
      />
    </div>
  );
}

/** Yerel tarih (YYYY-AA-GG) + gün */
function addDays(input: string, days: number) {
  const [y, m, d] = input.split('-').map(Number);
  const x = new Date(y, m - 1, d + days);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`;
}

const fmtInput = (s: string) => (s ? s.split('-').reverse().join('.') : '—');

/**
 * İADE SÜRESİNİ UZAT
 * Hızlı seçenekler mevcut iade tarihine (süresi geçmişse bugüne) eklenir. Ödünç kaydı kapatılmaz,
 * kitap durumu değişmez; eski tarih uzatma geçmişinde korunur.
 */
function ExtendLoanModal({ loan, onClose, onSaved }: { loan: Loan; onClose: () => void; onSaved: () => void }) {
  const today = todayInput();
  const current = toInputDate(loan.dueDate);
  const base = current < today ? today : current;
  const minCustom = addDays(current, 1) > today ? addDays(current, 1) : today;
  const [mode, setMode] = useState<7 | 15 | 30 | 'custom'>(15);
  const [custom, setCustom] = useState(addDays(base, 7) < minCustom ? minCustom : addDays(base, 7));
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const newDate = mode === 'custom' ? custom : addDays(base, mode);

  const save = async () => {
    setError('');
    if (mode === 'custom') {
      if (!custom) return setError('Lütfen yeni iade tarihini seçin.');
      if (custom < today) return setError('Yeni iade tarihi bugünden önce olamaz.');
      if (custom <= current) return setError(`Yeni iade tarihi, mevcut iade tarihinden (${fmtDate(loan.dueDate)}) sonra olmalıdır.`);
    }
    setBusy(true);
    try {
      const body = mode === 'custom' ? { dueDate: custom, note } : { days: mode, note };
      const r = await api.post<{ message: string }>(`/api/loans/${loan.id}/extend`, body);
      playSound('success');
      toast.success(r.message);
      onSaved();
    } catch (e) {
      setError((e as Error).message);
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const options: { value: 7 | 15 | 30 | 'custom'; label: string }[] = [
    { value: 7, label: '7 Gün Uzat' },
    { value: 15, label: '15 Gün Uzat' },
    { value: 30, label: '30 Gün Uzat' },
    { value: 'custom', label: 'Özel Tarih Belirle' },
  ];

  return (
    <Modal
      open
      title="İade Süresini Uzat"
      width="lg"
      closeDisabled={busy}
      onClose={onClose}
      footer={
        <>
          <button className="btn-secondary" onClick={onClose} disabled={busy}>
            Vazgeç
          </button>
          <button className="btn-primary" onClick={save} disabled={busy}>
            {busy ? <Loader2 size={16} className="animate-spin" /> : <CalendarPlus size={16} />} Süreyi Uzat
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <InfoGrid
          rows={[
            ['Kitap Adı', loan.book.name],
            ['Barkod', <span className="font-mono">{loan.book.barcode}</span>],
            ['Öğrenci Adı Soyadı', `${loan.studentFirstName} ${loan.studentLastName}`],
            ['Okul Numarası', loan.studentSchoolNumber],
            ['Verilme Tarihi', fmtDate(loan.loanDate)],
            [
              'Mevcut İade Tarihi',
              <span>
                {fmtDate(loan.dueDate)}
                {loan.overdueDays > 0 && <span className="text-danger font-medium"> ({loan.overdueDays} gün gecikmiş)</span>}
              </span>,
            ],
            ['Yeni İade Tarihi', <b data-testid="yeni-iade-tarihi">{fmtInput(newDate)}</b>],
          ]}
        />
        <div>
          <div className="label">Uzatma Süresi</div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2" role="radiogroup" aria-label="Uzatma süresi">
            {options.map((o) => (
              <button
                key={String(o.value)}
                type="button"
                role="radio"
                aria-checked={mode === o.value}
                onClick={() => setMode(o.value)}
                className={`btn h-10 px-2 ${mode === o.value ? 'bg-primary border-primary text-on-primary' : 'bg-card border-line text-ink hover:bg-subtle'}`}
              >
                {o.label}
              </button>
            ))}
          </div>
          {mode !== 'custom' && (
            <p className="text-12 text-muted mt-1.5">
              {current < today ? 'İade süresi geçtiği için süre bugünden itibaren eklenir.' : 'Süre mevcut iade tarihine eklenir.'}
            </p>
          )}
        </div>
        {mode === 'custom' && (
          <div className="max-w-xs">
            <label className="label" htmlFor="ext-date">Yeni İade Tarihi</label>
            <input id="ext-date" type="date" className="input" min={minCustom} value={custom} onChange={(e) => setCustom(e.target.value)} />
          </div>
        )}
        <div>
          <label className="label" htmlFor="ext-note">
            Uzatma Açıklaması <span className="text-muted font-normal">(isteğe bağlı)</span>
          </label>
          <textarea id="ext-note" className="input h-20 py-2" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ör. Öğrenci rapor aldı" />
        </div>
        {error && <Notice kind="error">{error}</Notice>}
      </div>
    </Modal>
  );
}

/** Ödünç kaydının süre uzatma geçmişi (detay penceresinde) */
function ExtensionHistory({ loanId }: { loanId: number }) {
  const [items, setItems] = useState<LoanExtension[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api
      .get<{ extensions: LoanExtension[] }>(`/api/loans/${loanId}`)
      .then((r) => setItems(r.extensions))
      .catch((e) => setError((e as Error).message));
  }, [loanId]);
  if (error) return <Notice kind="error">{error}</Notice>;
  if (!items) return <Spinner />;
  return (
    <div>
      <h3 className="section-title mb-2">Süre Uzatma Geçmişi</h3>
      <TableWrap>
        <table className="table">
          <thead>
            <tr>
              <th>Uzatma Tarihi</th>
              <th>Önceki İade Tarihi</th>
              <th>Yeni İade Tarihi</th>
              <th>Süre</th>
              <th>Açıklama</th>
              <th>İşlemi Yapan</th>
            </tr>
          </thead>
          <tbody>
            {items.map((x) => (
              <tr key={x.id}>
                <td className="whitespace-nowrap">{fmtDateTime(x.createdAt)}</td>
                <td className="whitespace-nowrap">{fmtDate(x.previousDueDate)}</td>
                <td className="whitespace-nowrap">{fmtDate(x.newDueDate)}</td>
                <td className="whitespace-nowrap">{x.days ? `${x.days} gün` : 'Özel tarih'}</td>
                <td className="break-words">{x.note || '—'}</td>
                <td>{x.username || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
    </div>
  );
}

function EditLoanModal({ loan, onClose, onSaved }: { loan: Loan; onClose: () => void; onSaved: () => void }) {
  const [firstName, setFirstName] = useState(loan.studentFirstName);
  const [lastName, setLastName] = useState(loan.studentLastName);
  const [schoolNumber, setSchoolNumber] = useState(loan.studentSchoolNumber);
  const [dueDate, setDueDate] = useState(toInputDate(loan.dueDate));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const isActive = loan.status === 'ACTIVE';

  const save = async () => {
    setError('');
    if (!firstName.trim() || !lastName.trim() || !schoolNumber.trim()) {
      setError('Öğrenci adı, soyadı ve okul numarası zorunludur.');
      return;
    }
    setBusy(true);
    try {
      const body: Record<string, string> = { studentFirstName: firstName, studentLastName: lastName, studentSchoolNumber: schoolNumber };
      if (isActive && dueDate && dueDate !== toInputDate(loan.dueDate)) body.dueDate = dueDate;
      const r = await api.patch<{ message: string }>(`/api/loans/${loan.id}`, body);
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
      title="Ödünç Bilgilerini Düzenle"
      onClose={onClose}
      footer={
        <>
          <button className="btn-secondary" onClick={onClose}>
            Vazgeç
          </button>
          <button className="btn-primary" onClick={save} disabled={busy}>
            {busy ? 'Kaydediliyor...' : 'Kaydet'}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="text-13.5 text-muted">
          {loan.book.name} · <span className="font-mono">{loan.book.barcode}</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="label" htmlFor="el-fn">Öğrenci Adı</label>
            <input id="el-fn" className="input" value={firstName} onChange={(e) => setFirstName(e.target.value)} autoFocus />
          </div>
          <div>
            <label className="label" htmlFor="el-ln">Öğrenci Soyadı</label>
            <input id="el-ln" className="input" value={lastName} onChange={(e) => setLastName(e.target.value)} />
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="label" htmlFor="el-sn">Okul Numarası</label>
            <input id="el-sn" className="input" value={schoolNumber} onChange={(e) => setSchoolNumber(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="el-dd">Planlanan İade Tarihi</label>
            <input id="el-dd" type="date" className="input" value={dueDate} onChange={(e) => setDueDate(e.target.value)} disabled={!isActive} />
          </div>
        </div>
        {error && <Notice kind="error">{error}</Notice>}
      </div>
    </Modal>
  );
}
