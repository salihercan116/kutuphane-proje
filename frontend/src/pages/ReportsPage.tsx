import { useEffect, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import { BarChart3, Download, FileDown, Loader2, Lock, Printer, Save, ShieldAlert } from 'lucide-react';
import { api, download, qs } from '../services/api';
import { fmtDate, fmtDateTime, todayInput, toInputDate } from '../services/format';
import type { PrintKind, ReportType, SchoolYearOptions, SchoolYearReport } from '../types';
import { Notice, PageHeader, SHELF_NONE, SHELF_NONE_LABEL, Spinner } from '../components/ui';
import { periodParams, SchoolYearBody } from '../components/SchoolYearView';
import { useShelves } from '../components/ShelfInput';
import { useToast } from '../components/Toast';
import { TableWrap } from '../components/TableWrap';

export default function ReportsPage() {
  const [types, setTypes] = useState<ReportType[] | null>(null);
  const [busy, setBusy] = useState('');
  const [from, setFrom] = useState(todayInput(-30));
  const [to, setTo] = useState(todayInput());
  // Kitap raporları için durum ve raf filtresi
  const [statusFilter, setStatusFilter] = useState<Record<string, string>>({});
  const [shelfFilter, setShelfFilter] = useState('');
  const { shelves, noShelf } = useShelves();
  const toast = useToast();

  useEffect(() => {
    api
      .get<{ items: ReportType[] }>('/api/reports')
      .then((r) => setTypes(r.items))
      .catch((e) => toast.error(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const get = async (type: string) => {
    if (type === 'range' && (!from || !to)) {
      toast.warning('Lütfen başlangıç ve bitiş tarihini seçin.');
      return;
    }
    setBusy(type);
    try {
      const params: Record<string, string> = { type };
      if (type === 'range') Object.assign(params, { from, to });
      if (type === 'all' || type === 'inventory') params.status = statusFilter[type] || '';
      if (type === 'inventory') params.shelf = shelfFilter;
      const name = await download(`/api/reports${qs(params)}`);
      toast.success(`${name} indirildi.`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  if (!types) return <Spinner />;
  const meb = types.find((t) => t.type === 'meb');
  const others = types.filter((t) => t.type !== 'meb');

  return (
    <div>
      <PageHeader title="Raporlar" description="Raporlar okul adı ve rapor tarihi ile birlikte Excel (.xlsx), PDF veya yazdırılabilir olarak alınır." />

      {meb && (
        <section className="border border-ink rounded p-5 mb-8 flex flex-col md:flex-row md:items-center gap-4">
          <div className="flex-1">
            <h2 className="text-17 font-semibold">{meb.title}</h2>
            <p className="text-muted mt-1 text-13.5">
              Milli Eğitim Müdürlüğü tarafından talep edilen kitap listesi. Sütunlar: Sıra No, Kitap Adı, Yazar Adı, Kitap Barkod Kodu.
              <b className="text-ink"> Öğrenci bilgisi içermez.</b>
            </p>
          </div>
          <button className="btn-primary min-h-12 px-6 text-15" onClick={() => get('meb')} disabled={!!busy}>
            {busy === 'meb' ? <Loader2 size={18} className="animate-spin" /> : <Download size={18} />} Excel Olarak İndir
          </button>
        </section>
      )}

      <SchoolYearSection />

      <PrintSection />

      <h2 className="section-title mb-3">Diğer Raporlar (Excel)</h2>
      <TableWrap>
        <table className="table">
          <thead>
            <tr>
              <th>Rapor</th>
              <th>Açıklama</th>
              <th className="text-right">İndir</th>
            </tr>
          </thead>
          <tbody>
            {others.map((t) => (
              <tr key={t.type}>
                <td className="font-medium whitespace-nowrap">{t.title}</td>
                <td className="text-muted">
                  {t.description}
                  {t.containsStudentData && (
                    <span className="flex items-center gap-1 text-12 text-ink mt-1">
                      <ShieldAlert size={13} /> Öğrenci kişisel bilgileri içerir. Yalnızca yetkili personel tarafından kullanılmalıdır.
                    </span>
                  )}
                  {(t.type === 'all' || t.type === 'inventory') && (
                    <div className="flex flex-wrap items-center gap-2 mt-2">
                      <select
                        className="input h-9 w-auto"
                        value={statusFilter[t.type] || ''}
                        onChange={(e) => setStatusFilter((s) => ({ ...s, [t.type]: e.target.value }))}
                        aria-label="Kitap durumu filtresi"
                      >
                        <option value="">Tüm durumlar</option>
                        <option value="AVAILABLE">Kütüphanede</option>
                        <option value="LOANED">Ödünç Verildi</option>
                        <option value="DAMAGED">Hasarlı</option>
                        <option value="LOST">Kayıp</option>
                      </select>
                      {t.type === 'inventory' && (
                        <select className="input h-9 w-auto" value={shelfFilter} onChange={(e) => setShelfFilter(e.target.value)} aria-label="Raf filtresi">
                          <option value="">Tüm raflar</option>
                          {shelves.map((s) => (
                            <option key={s.shelf} value={s.shelf}>
                              {s.shelf} ({s.count})
                            </option>
                          ))}
                          <option value={SHELF_NONE}>
                            {SHELF_NONE_LABEL} ({noShelf})
                          </option>
                        </select>
                      )}
                    </div>
                  )}
                  {t.type === 'range' && (
                    <div className="flex flex-wrap items-center gap-2 mt-2">
                      <input type="date" className="input h-9 w-auto" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Başlangıç tarihi" />
                      <span>–</span>
                      <input type="date" className="input h-9 w-auto" value={to} onChange={(e) => setTo(e.target.value)} aria-label="Bitiş tarihi" />
                    </div>
                  )}
                </td>
                <td className="text-right">
                  <button className="btn-secondary btn-sm" onClick={() => get(t.type)} disabled={!!busy}>
                    {busy === t.type ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />} Excel
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
    </div>
  );
}

const CUSTOM = 'ozel';

/**
 * EĞİTİM-ÖĞRETİM YILI RAPORLARI (Kütüphane Faaliyet Raporu)
 * Süren yıl güncel kayıtlardan hesaplanır, istenince arşive kaydedilir. Tamamlanan yıllar arşivden aynen gelir.
 */
function SchoolYearSection() {
  const [opts, setOpts] = useState<SchoolYearOptions | null>(null);
  /** Başlangıç yılı veya özel tarih aralığı */
  const [choice, setChoice] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState(todayInput());
  const [report, setReport] = useState<SchoolYearReport | null>(null);
  const [busy, setBusy] = useState<'' | 'show' | 'pdf' | 'xlsx' | 'save'>('');
  const [error, setError] = useState('');
  const toast = useToast();

  const load = () => api.get<SchoolYearOptions>('/api/reports/school-year/options').then((o) => (setOpts(o), o));

  useEffect(() => {
    load()
      .then((o) => {
        setChoice(String(o.current));
        const cur = o.years.find((y) => y.startYear === o.current);
        if (cur) setFrom(toInputDate(cur.from));
      })
      .catch((e) => setError((e as Error).message));
  }, []);

  const custom = choice === CUSTOM;
  const year = opts?.years.find((y) => String(y.startYear) === choice);
  const params = periodParams(custom ? { from, to } : { year: year?.startYear });
  const ready = custom ? !!from && !!to : !!year;

  /** Seçim değişince önceki dönemin raporu ekranda kalmaz */
  const change = (set: (v: string) => void) => (e: { target: { value: string } }) => {
    set(e.target.value);
    setReport(null);
    setError('');
  };

  const run = async (kind: typeof busy, action: () => Promise<void>) => {
    setBusy(kind);
    setError('');
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  };
  const show = () => run('show', async () => setReport(await api.get<SchoolYearReport>(`/api/reports/school-year${qs(params)}`)));
  const file = (kind: 'xlsx' | 'pdf') =>
    run(kind, async () => {
      toast.success(`${await download(`/api/reports/school-year.${kind}${qs(params)}`)} indirildi.`);
    });
  const save = () =>
    run('save', async () => {
      const r = await api.post<{ report: SchoolYearReport; message: string }>('/api/reports/school-year/save');
      setReport(r.report);
      toast.success(r.message);
      await load();
    });
  const icon = (kind: typeof busy, Icon: LucideIcon) => (busy === kind ? <Loader2 size={16} className="animate-spin" /> : <Icon size={16} />);

  return (
    <section className="border border-line rounded p-5 mb-8">
      <div className="mb-4">
        <h2 className="text-17 font-semibold">Eğitim-Öğretim Yılı Raporları</h2>
        <p className="text-muted mt-1 text-13.5">
          Yılın ödünç, iade, kitap, tür ve okuyucu özeti. Biten yılların raporu arşivde değişmeden saklanır. Otomatik e-posta yedekleme açıksa
          rapor her yıl haziran ayında e-postayla da gönderilir.
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div className="max-w-full">
          <label className="label" htmlFor="sy-year">Eğitim-Öğretim Yılı</label>
          <select id="sy-year" className="input w-56 max-w-full" value={choice} onChange={change(setChoice)} disabled={!opts || !!busy}>
            {opts?.years.map((y) => (
              <option key={y.startYear} value={y.startYear}>
                {y.label}
                {y.startYear === opts.current ? ' (Aktif yıl)' : ''}
              </option>
            ))}
            <option value={CUSTOM}>Özel tarih aralığı</option>
          </select>
        </div>
        {custom && (
          <>
            <div>
              <label className="label" htmlFor="sy-from">Başlangıç Tarihi</label>
              <input id="sy-from" type="date" className="input w-44" value={from} onChange={change(setFrom)} />
            </div>
            <div>
              <label className="label" htmlFor="sy-to">Bitiş Tarihi</label>
              <input id="sy-to" type="date" className="input w-44" value={to} onChange={change(setTo)} />
            </div>
          </>
        )}
        <button className="btn-primary" onClick={show} disabled={!ready || !!busy}>
          {icon('show', BarChart3)} Raporu Görüntüle
        </button>
        <button className="btn-secondary" onClick={() => file('pdf')} disabled={!ready || !!busy}>
          {icon('pdf', FileDown)} Raporu İndir (PDF)
        </button>
        <button className="btn-secondary" onClick={() => file('xlsx')} disabled={!ready || !!busy}>
          {icon('xlsx', Download)} Excel
        </button>
      </div>

      {year && (
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-13 text-muted">
          {year.startYear === opts?.current && !year.locked && (
            <button className="btn-secondary btn-sm" onClick={save} disabled={!!busy}>
              {icon('save', Save)} Aktif Yıl Raporunu Güncelle / Kaydet
            </button>
          )}
          <span className="inline-flex items-center gap-1.5" data-testid="arsiv-durumu">
            {year.locked && <Lock size={14} className="shrink-0" />}
            {year.locked ? 'Yıl tamamlandı, rapor arşivde kilitli' : 'Arşive son kayıt'}
            {year.locked ? ' · ' : ': '}
            {year.savedAt ? fmtDateTime(year.savedAt) : 'Henüz kaydedilmedi'}
            {year.mailedAt && ` · E-postayla gönderildi: ${fmtDate(year.mailedAt)}`}
          </span>
        </div>
      )}

      {error && (
        <div className="mt-4">
          <Notice kind="error">{error}</Notice>
        </div>
      )}

      {report && (
        <div className="mt-6 pt-5 border-t border-line space-y-5">
          <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-3">
            <div>
              <h3 className="text-16 font-semibold" data-testid="sy-baslik">
                {report.period.custom ? report.period.title : `${report.period.label} Eğitim-Öğretim Yılı`}
              </h3>
              <p className="text-13 text-muted">
                {report.period.fromText} – {report.period.toText} · Rapor tarihi: {report.generatedAt}
              </p>
            </div>
            <button className="btn-secondary btn-sm" onClick={() => window.open(`/yazdir-faaliyet${qs(params)}`, '_blank', 'noopener')}>
              <Printer size={15} /> Yazdır
            </button>
          </div>
          {!report.available && <Notice kind="warning">{report.unavailableReason}</Notice>}
          {report.available && <SchoolYearBody r={report} />}
          {report.notes.length > 0 && (
            <ul className="list-disc pl-5 text-12 text-muted space-y-1">
              {report.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

/** Yazdırılabilir envanter listeleri: önizleme/yazdırma (yeni sekme) ve PDF */
function PrintSection() {
  const [kinds, setKinds] = useState<{ kind: PrintKind; title: string; description: string }[] | null>(null);
  const [orientation, setOrientation] = useState<'portrait' | 'landscape'>('portrait');
  const [shelf, setShelf] = useState('');
  const [busy, setBusy] = useState('');
  const { shelves, noShelf } = useShelves();
  const toast = useToast();

  useEffect(() => {
    api
      .get<{ items: { kind: PrintKind; title: string; description: string }[] }>('/api/print/kinds')
      .then((r) => setKinds(r.items))
      .catch((e) => toast.error(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const params = (kind: PrintKind) => ({ kind, ...(kind === 'shelf' && shelf ? { shelf } : {}), orientation });

  const pdf = async (kind: PrintKind) => {
    setBusy(kind);
    try {
      toast.success(`${await download(`/api/print/books.pdf${qs(params(kind))}`)} indirildi.`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  return (
    <section className="mb-8">
      <div className="flex flex-wrap items-end justify-between gap-3 mb-3">
        <div>
          <h2 className="section-title">Yazdırılabilir Envanter</h2>
          <p className="text-muted text-13 mt-0.5">
            A4 kâğıda uygun liste: Sıra No, Kitap Adı, Yazar Adı, Barkod Kodu, Raf Numarası, Kitap Durumu. Öğrenci bilgisi içermez.
          </p>
        </div>
        <label className="text-13 flex items-center gap-2">
          Sayfa yönü
          <select className="input h-9 w-36" value={orientation} onChange={(e) => setOrientation(e.target.value as 'portrait' | 'landscape')}>
            <option value="portrait">Dikey (A4)</option>
            <option value="landscape">Yatay (A4)</option>
          </select>
        </label>
      </div>
      {!kinds ? (
        <Spinner />
      ) : (
        <TableWrap>
          <table className="table">
            <thead>
              <tr>
                <th>Liste</th>
                <th>Açıklama</th>
                <th className="text-right">İşlemler</th>
              </tr>
            </thead>
            <tbody>
              {kinds.map((k) => (
                <tr key={k.kind}>
                  <td className="font-medium whitespace-nowrap">{k.title}</td>
                  <td className="text-muted">
                    {k.description}
                    {k.kind === 'shelf' && (
                      <div className="mt-2">
                        <select className="input h-9 w-auto" value={shelf} onChange={(e) => setShelf(e.target.value)} aria-label="Raf seçimi">
                          <option value="">Tüm raflar (raflara göre gruplu)</option>
                          {shelves.map((s) => (
                            <option key={s.shelf} value={s.shelf}>
                              {s.shelf} ({s.count})
                            </option>
                          ))}
                          <option value={SHELF_NONE}>
                            {SHELF_NONE_LABEL} ({noShelf})
                          </option>
                        </select>
                      </div>
                    )}
                  </td>
                  <td>
                    <div className="flex justify-end gap-1.5">
                      <button
                        className="btn-secondary btn-sm"
                        onClick={() => window.open(`/yazdir${qs(params(k.kind))}`, '_blank', 'noopener')}
                        title="Yazdırma önizlemesini yeni sekmede açar"
                      >
                        <Printer size={15} /> Yazdır
                      </button>
                      <button className="btn-secondary btn-sm" onClick={() => pdf(k.kind)} disabled={!!busy}>
                        {busy === k.kind ? <Loader2 size={15} className="animate-spin" /> : <FileDown size={15} />} PDF İndir
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
    </section>
  );
}
