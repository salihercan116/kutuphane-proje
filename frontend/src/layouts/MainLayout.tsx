import { useEffect, useId, useState, type CSSProperties } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import {
  ArrowLeftRight,
  BookOpen,
  BookPlus,
  ChevronDown,
  FileSpreadsheet,
  History,
  Home,
  LayoutGrid,
  Library,
  LogOut,
  Menu,
  Settings,
  Tags,
  Trash2,
  UserCircle2,
  Users,
  X,
  ClipboardCheck,
  type LucideIcon,
} from 'lucide-react';
import { useAuth } from '../components/AuthProvider';
import { ConfirmDialog } from '../components/Modal';
import { ThemeToggle } from '../components/ThemeToggle';
import { AppLogo } from '../components/AppLogo';
import { UpdateProvider } from '../components/UpdateProvider';
import { useToast } from '../components/Toast';
import { Notice } from '../components/ui';
import { api } from '../services/api';
import { configureSound, preloadSounds } from '../services/sound';
import { fmtDateTime } from '../services/format';
import type { BackupStatus, Settings as SettingsData } from '../types';
import { canOpen, isAdmin } from '../utils/permissions';
import { SETTINGS_PATH, activeSettingsKey, settingsSections } from '../utils/settingsSections';

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Aynı sayfanın bölümleri (Ayarlar) adresten ayırt edilemediği için seçili olan burada belirtilir */
  active?: boolean;
}
/** Altında açılır menü bulunan başlık */
interface NavGroup {
  label: string;
  icon: LucideIcon;
  children: NavItem[];
}

const NAV: (NavItem | NavGroup)[] = [
  { to: '/', label: 'Ana Sayfa', icon: Home },
  {
    label: 'Kitap İşlemleri',
    icon: BookOpen,
    children: [
      { to: '/kitaplar', label: 'Kitapları Görüntüle', icon: Library },
      { to: '/kitap-gir', label: 'Kitap Gir', icon: BookPlus },
      { to: '/odunc-islemleri', label: 'Kitap Ödünç İşlemleri', icon: ArrowLeftRight },
      { to: '/turler', label: 'Türler', icon: Tags },
      { to: '/raf-yonetimi', label: 'Raf Yönetimi', icon: LayoutGrid },
      { to: '/kitap-sayimi', label: 'Kitap Sayımı', icon: ClipboardCheck },
      { to: '/geri-donusum-kutusu', label: 'Geri Dönüşüm Kutusu', icon: Trash2 },
    ],
  },
  { to: '/raporlar', label: 'Raporlar', icon: FileSpreadsheet },
  { to: '/islem-gecmisi', label: 'İşlem Geçmişi', icon: History },
  { to: '/personel', label: 'Personel Yönetimi', icon: Users },
];

/** /kitap-sayimi/5 gibi alt sayfalar da menüdeki sayfaya aittir */
const isCurrent = (to: string, pathname: string) => pathname === to || (to !== '/' && pathname.startsWith(`${to}/`));

/** Menü bağlantısı; alt menüdekiler girintili gösterilir */
function NavEntry({ item: { to, label, icon: Icon, active }, nested = false }: { item: NavItem; nested?: boolean }) {
  const { pathname } = useLocation();
  const current = active ?? isCurrent(to, pathname);
  return (
    <Link
      to={to}
      aria-current={current ? 'page' : undefined}
      className={`flex items-center gap-3 px-3 rounded leading-tight py-0.5 ${nested ? 'menu-satir-alt text-13' : 'menu-satir text-13.5'} ${
        current ? 'bg-primary text-on-primary font-medium' : 'text-ink hover:bg-card'
      }`}
    >
      <Icon size={nested ? 16 : 18} strokeWidth={1.9} className="shrink-0" />
      <span className="min-w-0 break-words">{label}</span>
    </Link>
  );
}

/** Tıklanınca aşağı doğru açılan menü başlığı */
function NavSection({ group: { label, icon: Icon, children }, expanded, current, onToggle }: { group: NavGroup; expanded: boolean; current: boolean; onToggle: () => void }) {
  const listId = useId();
  return (
    <>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        aria-controls={listId}
        className={`w-full flex items-center gap-3 menu-satir px-3 rounded text-13.5 text-ink hover:bg-card ${current ? 'font-semibold' : ''}`}
      >
        <Icon size={18} strokeWidth={1.9} className="shrink-0" />
        <span className="flex-1 truncate text-left">{label}</span>
        <ChevronDown size={16} className={`shrink-0 text-muted transition-transform ${expanded ? 'rotate-180' : ''}`} />
      </button>
      <ul id={listId} hidden={!expanded} className="mt-0.5 ml-5 pl-2 border-l border-line space-y-0.5">
        {children.map((c) => (
          <li key={c.to}>
            <NavEntry item={c} nested />
          </li>
        ))}
      </ul>
    </>
  );
}

/** Görülen son yedekleme hatasının zamanı (aynı hata her açılışta tekrar gösterilmez) */
const BACKUP_ERROR_SEEN_KEY = 'kys_yedek_hatasi_goruldu';

const todayText = new Intl.DateTimeFormat('tr-TR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date());

export function MainLayout() {
  const { user, info, logout } = useAuth();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const location = useLocation();

  // Aynı sayfanın başka bölümüne geçişte de (yalnızca ?sekme değişir) mobil menü kapanır
  useEffect(() => setOpen(false), [location.key]);

  // Oturum açıldığında: bildirim sesi tercihleri ve son yedekleme hatası
  useEffect(() => {
    preloadSounds();
    api
      .get<SettingsData>('/api/settings')
      .then((s) => configureSound({ enabled: s.soundEnabled, volume: s.soundVolume }))
      .catch(() => undefined);
    // Yedekleme bilgisi yalnızca yöneticiye açıktır
    if (!isAdmin(user)) return;
    api
      .get<BackupStatus>('/api/backup/status')
      .then((s) => {
        if (!s.lastBackupError || !s.lastBackupErrorAt) return;
        if (localStorage.getItem(BACKUP_ERROR_SEEN_KEY) === s.lastBackupErrorAt) return;
        localStorage.setItem(BACKUP_ERROR_SEEN_KEY, s.lastBackupErrorAt);
        toast.warning(`Yedekleme uyarısı (${fmtDateTime(s.lastBackupErrorAt)}): ${s.lastBackupError} Ayrıntılar için Ayarlar > Otomatik Yedekleme bölümüne bakın.`);
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Kullanıcının açamadığı sayfalar menüde yer almaz; içi boş kalan başlık gösterilmez
  const settings: NavGroup = {
    label: 'Ayarlar',
    icon: Settings,
    children: settingsSections(user).map((s) => ({
      ...s,
      active: location.pathname === SETTINGS_PATH && s.key === activeSettingsKey(user, location),
    })),
  };
  const nav = [...NAV, settings].map((n) => ('children' in n ? { ...n, children: n.children.filter((c) => canOpen(user, c.to)) } : n)).filter((n) =>
    'children' in n ? n.children.length > 0 : canOpen(user, n.to),
  );

  // Aynı anda tek alt menü açıktır; açılan sayfanın bulunduğu alt menü kendiliğinden açılır
  const currentGroup = nav.find((n) => 'children' in n && n.children.some((c) => c.active ?? isCurrent(c.to, location.pathname)))?.label ?? null;
  const [openGroup, setOpenGroup] = useState(currentGroup);
  useEffect(() => {
    if (currentGroup) setOpenGroup(currentGroup);
  }, [currentGroup, location.key]);
  /** Görünen satır sayısı (son satır: Çıkış Yap); satır yüksekliği buna göre ayarlanır */
  const rows = nav.reduce((sum, n) => sum + 1 + ('children' in n && n.label === openGroup ? n.children.length : 0), 1);

  const sidebar = (
    <nav className="flex flex-col h-full">
      <div className="h-16 flex items-center gap-3 px-5 border-b border-line">
        <AppLogo src={info?.schoolLogo} className="w-10 h-10" alt="Uygulama logosu" />
        <div className="leading-tight min-w-0">
          <div className="text-13.5 font-semibold truncate">Kütüphane</div>
          <div className="text-12 text-muted truncate">Yönetim Sistemi</div>
        </div>
      </div>
      <ul className="flex-1 overflow-y-auto py-3 px-3 space-y-0.5" style={{ '--satir-sayisi': Math.max(rows, 14) } as CSSProperties}>
        {nav.map((n) => (
          <li key={n.label}>
            {'children' in n ? (
              <NavSection
                group={n}
                expanded={n.label === openGroup}
                current={n.label === currentGroup}
                onToggle={() => setOpenGroup((g) => (g === n.label ? null : n.label))}
              />
            ) : (
              <NavEntry item={n} />
            )}
          </li>
        ))}
        <li className="pt-2 mt-2 border-t border-line">
          <button
            onClick={() => setConfirmLogout(true)}
            className="w-full flex items-center gap-3 menu-satir px-3 rounded text-13.5 text-ink hover:bg-card"
          >
            <LogOut size={18} strokeWidth={1.9} />
            Çıkış Yap
          </button>
        </li>
      </ul>
      <div className="px-5 py-3 border-t border-line text-12 text-muted">Sürüm 1.7.10</div>
    </nav>
  );

  const layout = (
    <div className="min-h-full bg-page">
      {/* Masaüstü sabit menü */}
      <aside className="hidden menu:block fixed inset-y-0 left-0 w-menu border-r border-line bg-sidebar z-30">{sidebar}</aside>

      {/* Mobil menü */}
      {open && (
        <div className="menu:hidden fixed inset-0 z-40">
          <div className="absolute inset-0 overlay" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-menu max-w-[92vw] bg-sidebar border-r border-line">
            <button className="absolute right-3 top-4 p-1 text-muted" onClick={() => setOpen(false)} aria-label="Menüyü kapat">
              <X size={20} />
            </button>
            {sidebar}
          </aside>
        </div>
      )}

      <div className="menu:pl-menu min-h-full flex flex-col">
        <header className="sticky top-0 z-20 h-16 bg-page border-b border-line flex items-center gap-3 px-4 md:px-6">
          <button className="menu:hidden p-2 -ml-2" onClick={() => setOpen(true)} aria-label="Menüyü aç">
            <Menu size={22} />
          </button>
          <div className="min-w-0 flex-1">
            <div className="text-15 font-semibold truncate">{info?.schoolName || 'Okul Adı'}</div>
            <div className="text-12 text-muted truncate">{info?.libraryName || 'Okul Kütüphanesi'}<span className="hidden lg:inline"> · Kütüphane Yönetim Sistemi</span></div>
          </div>
          <div className="flex items-center gap-3 shrink-0 sm:pr-4 sm:border-r border-line">
            <div className="hidden md:block text-13 text-muted">{todayText}</div>
            <ThemeToggle />
          </div>
          <div className="flex items-center gap-2 text-13 shrink-0">
            <UserCircle2 size={22} className="text-muted" />
            <div className="leading-tight hidden sm:block">
              <div className="font-medium">{user?.username}</div>
              <div className="text-muted text-12">{isAdmin(user) ? 'Yönetici' : 'Personel'}</div>
            </div>
          </div>
        </header>
        <main className="flex-1 px-4 md:px-6 py-6 md:py-8 w-full max-w-[calc(1600px*var(--genislik))]">
          {canOpen(user, location.pathname) ? (
            <Outlet />
          ) : (
            <Notice kind="warning">Bu sayfayı açmak için yetkiniz bulunmuyor. Gerekliyse yöneticinizden yetki isteyin.</Notice>
          )}
        </main>
      </div>

      <ConfirmDialog
        open={confirmLogout}
        title="Çıkış Yap"
        message="Oturumu kapatmak istediğinize emin misiniz?"
        confirmText="Çıkış Yap"
        onConfirm={() => {
          setConfirmLogout(false);
          logout().catch((e) => toast.error(`Çıkış yapılamadı, oturumunuz hâlâ açık. ${(e as Error).message}`));
        }}
        onClose={() => setConfirmLogout(false)}
      />
    </div>
  );
  // Güncelleme denetimi ve penceresi yalnızca yönetici oturumunda çalışır
  return isAdmin(user) ? <UpdateProvider>{layout}</UpdateProvider> : layout;
}
