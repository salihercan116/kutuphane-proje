import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './components/AuthProvider';
import { Spinner } from './components/ui';
import { MainLayout } from './layouts/MainLayout';
import LoginPage from './pages/LoginPage';
import DashboardPage from './pages/DashboardPage';
import BookCreatePage from './pages/BookCreatePage';
import BooksPage from './pages/BooksPage';
import CategoriesPage from './pages/CategoriesPage';
import LoanDeskPage from './pages/LoanDeskPage';
import ReportsPage from './pages/ReportsPage';
import InventoryPage from './pages/InventoryPage';
import InventoryCountPage from './pages/InventoryCountPage';
import SettingsPage from './pages/SettingsPage';
import RecycleBinPage from './pages/RecycleBinPage';
import ActivityPage from './pages/ActivityPage';
import PrintPage from './pages/PrintPage';
import ShelvesPage from './pages/ShelvesPage';
import SchoolYearPrintPage from './pages/SchoolYearPrintPage';
import ShelfDetailPage from './pages/ShelfDetailPage';
import StaffPage from './pages/StaffPage';
import { canOpen } from './utils/permissions';
import { LOGIN_PATH } from './utils/session';

export default function App() {
  const { user, loading } = useAuth();
  if (loading) return <Spinner />;
  // Oturum yoksa yalnızca giriş sayfası vardır. "replace": korunan adres geçmişte kalmaz, geri tuşu da girişe döner.
  if (!user)
    return (
      <Routes>
        <Route path={LOGIN_PATH} element={<LoginPage />} />
        <Route path="*" element={<Navigate to={LOGIN_PATH} replace />} />
      </Routes>
    );
  return (
    <Routes>
      {/* Giriş yapan her hesap ilk olarak ana sayfayı görür */}
      <Route path={LOGIN_PATH} element={<Navigate to="/" replace />} />
      {/* Yazdırma önizlemesi menüsüz, ayrı sekmede açılır */}
      <Route path="yazdir" element={<PrintPage />} />
      {canOpen(user, '/yazdir-faaliyet') && <Route path="yazdir-faaliyet" element={<SchoolYearPrintPage />} />}
      {/* Yetki gerektiren sayfalar: denetim MainLayout içinde, kurallar utils/permissions.ts dosyasında */}
      <Route element={<MainLayout />}>
        <Route index element={<DashboardPage />} />
        <Route path="kitap-gir" element={<BookCreatePage />} />
        <Route path="kitaplar" element={<BooksPage />} />
        <Route path="kategoriler" element={<CategoriesPage />} />
        <Route path="raf-yonetimi" element={<ShelvesPage />} />
        <Route path="raf-yonetimi/:id" element={<ShelfDetailPage />} />
        <Route path="odunc-islemleri" element={<LoanDeskPage />} />
        {/* Birleştirilen ekranların eski adresleri (sık kullanılanlara eklenmiş olabilir) */}
        <Route path="kitap-ver" element={<Navigate to="/odunc-islemleri" replace />} />
        <Route path="kitap-iade" element={<Navigate to="/odunc-islemleri?sekme=iade" replace />} />
        <Route path="odunc-kitaplar" element={<Navigate to="/kitaplar?sekme=odunc" replace />} />
        <Route path="kitap-sayimi" element={<InventoryPage />} />
        <Route path="kitap-sayimi/:id" element={<InventoryCountPage />} />
        <Route path="geri-donusum-kutusu" element={<RecycleBinPage />} />
        <Route path="raporlar" element={<ReportsPage />} />
        <Route path="islem-gecmisi" element={<ActivityPage />} />
        <Route path="personel" element={<StaffPage />} />
        <Route path="ayarlar" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
