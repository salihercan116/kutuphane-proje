import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  AlarmClock,
  ArrowDownToLine,
  ArrowUpFromLine,
  BookCheck,
  BookPlus,
  BookUp,
  BookX,
  CalendarCheck,
  CalendarPlus,
  FileSpreadsheet,
  Library,
  RefreshCw,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { api, download } from '../services/api';
import { fmtDateTime, fmtNumber } from '../services/format';
import type { DashboardData } from '../types';
import { EmptyRow, PageHeader, Spinner } from '../components/ui';
import { useToast } from '../components/Toast';
import { useAuth } from '../components/AuthProvider';
import { can, canOpen, canSeeLoans } from '../utils/permissions';
import { TableWrap } from '../components/TableWrap';

const typeLabel = {
  BOOK_CREATE: 'Kitap Eklendi',
  LOAN: 'Kitap Verildi',
  RETURN: 'İade Alındı',
} as const;

interface Stat {
  label: string;
  value?: number;
  icon: LucideIcon;
  /** index.css içindeki renk tonu (her kutunun kendine özgü rengi) */
  tone: string;
  to: string;
  /** false: kullanıcı listeyi açamaz, kutu bağlantı olmadan gösterilir */
  allowed?: boolean;
}

function StatCard({ label, value, icon: Icon, tone, to, allowed = true }: Stat) {
  const cls = `tone-card ${tone} flex items-center gap-2.5 rounded-md px-3 py-2 min-w-0`;
  const content: ReactNode = (
    <>
      <span className="tone-icon shrink-0 inline-flex items-center justify-center w-8 h-8 rounded-md">
        <Icon size={17} strokeWidth={2} />
      </span>
      <span className="min-w-0">
        <span className="block text-12 leading-tight text-ink">{label}</span>
        <span className="tone-text block mt-1 text-18 leading-tight font-semibold tabular-nums">{value === undefined ? '—' : fmtNumber(value)}</span>
      </span>
    </>
  );
  return allowed ? (
    <Link to={to} className={cls}>
      {content}
    </Link>
  ) : (
    <div className={cls}>{content}</div>
  );
}

export default function DashboardPage() {
  const { user } = useAuth();
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState(false);
  const toast = useToast();

  const load = async () => {
    setError('');
    try {
      setData(await api.get<DashboardData>('/api/dashboard'));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    load();
  }, []);

  const downloadMeb = async () => {
    setDownloading(true);
    try {
      const name = await download('/api/books/export');
      toast.success(`${name} indirildi.`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setDownloading(false);
    }
  };

  const s = data?.stats;
  const loans = canSeeLoans(user);
  const stats: Stat[] = [
    { label: 'Toplam Kitap Sayısı', value: s?.totalBooks, icon: Library, tone: 'tone-blue', to: '/kitaplar' },
    { label: 'Kütüphanede Bulunan Kitaplar', value: s?.availableBooks, icon: BookCheck, tone: 'tone-green', to: '/kitaplar?durum=AVAILABLE' },
    { label: 'Ödünç Verilen Kitaplar', value: s?.loanedBooks, icon: BookUp, tone: 'tone-violet', to: '/kitaplar?sekme=odunc', allowed: loans },
    { label: 'İade Süresi Geçen Kitaplar', value: s?.overdueBooks, icon: AlarmClock, tone: 'tone-red', to: '/kitaplar?sekme=odunc&filtre=overdue', allowed: loans },
    { label: 'Bugün Verilen Kitaplar', value: s?.loanedToday, icon: CalendarPlus, tone: 'tone-pink', to: '/kitaplar?sekme=odunc&filtre=all', allowed: loans },
    { label: 'Bugün İade Alınan Kitaplar', value: s?.returnedToday, icon: CalendarCheck, tone: 'tone-teal', to: '/kitaplar?sekme=odunc&filtre=returned', allowed: loans },
    { label: 'Hasarlı Kitaplar', value: s?.damagedBooks, icon: Wrench, tone: 'tone-orange', to: '/kitaplar?durum=DAMAGED' },
    { label: 'Kayıp Kitaplar', value: s?.lostBooks, icon: BookX, tone: 'tone-slate', to: '/kitaplar?durum=LOST' },
  ];

  return (
    <div>
      <PageHeader
        title="Ana Sayfa"
        description="Kütüphanenin güncel durumu"
        actions={
          <button className="btn-secondary" onClick={load}>
            <RefreshCw size={16} /> Yenile
          </button>
        }
      />

      {error && <div className="text-danger mb-4">{error}</div>}

      {/* İstatistikler: en fazla 4 haneli sayılar için kompakt, renkli kutular */}
      <section aria-label="Kitap istatistikleri" className="grid grid-cols-2 min-[1440px]:grid-cols-4 gap-2.5">
        {stats.map((st) => (
          <StatCard key={st.label} {...st} />
        ))}
      </section>

      <section className="mt-8">
        <h2 className="section-title mb-3">Hızlı İşlemler</h2>
        <div className="flex flex-wrap gap-2">
          {canOpen(user, '/kitap-gir') && (
            <Link to="/kitap-gir" className="btn tone-btn tone-blue min-h-11 px-5">
              <BookPlus size={18} /> Kitap Gir
            </Link>
          )}
          {can(user, 'kitap_verme') && (
            <Link to="/odunc-islemleri" className="btn tone-btn tone-violet min-h-11 px-5">
              <ArrowUpFromLine size={18} /> Kitap Ödünç Ver
            </Link>
          )}
          {can(user, 'kitap_alma') && (
            <Link to="/odunc-islemleri?sekme=iade" className="btn tone-btn tone-orange min-h-11 px-5">
              <ArrowDownToLine size={18} /> Kitap İade Al
            </Link>
          )}
          <button className="btn tone-btn tone-green min-h-11 px-5" onClick={downloadMeb} disabled={downloading}>
            <FileSpreadsheet size={18} /> {downloading ? 'Hazırlanıyor...' : 'Excel Listesi İndir'}
          </button>
        </div>
      </section>

      <section className="mt-8">
        <h2 className="section-title mb-3">Son İşlemler</h2>
        {!data && !error ? (
          <Spinner />
        ) : (
          <TableWrap>
            <table className="table">
              <thead>
                <tr>
                  <th>Tarih</th>
                  <th>İşlem</th>
                  <th>Kitap Adı</th>
                  <th>Yazar Adı</th>
                  <th>Barkod</th>
                  <th>Öğrenci</th>
                  <th>Okul No</th>
                </tr>
              </thead>
              <tbody>
                {data?.recent.length === 0 && <EmptyRow colSpan={7} text="Henüz işlem yapılmadı." />}
                {data?.recent.map((r, i) => (
                  <tr key={i}>
                    <td className="whitespace-nowrap text-muted">{fmtDateTime(r.date)}</td>
                    <td className="whitespace-nowrap font-medium">
                      <span className={r.type === 'RETURN' ? 'text-success' : ''}>{typeLabel[r.type]}</span>
                    </td>
                    <td>{r.bookName}</td>
                    <td>{r.author}</td>
                    <td className="font-mono">{r.barcode}</td>
                    <td>{r.student || '—'}</td>
                    <td>{r.schoolNumber || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </section>
    </div>
  );
}
