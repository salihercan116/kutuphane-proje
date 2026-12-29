import { useSearchParams } from 'react-router-dom';
import { ArrowDownToLine, ArrowUpFromLine } from 'lucide-react';
import { useAuth } from '../components/AuthProvider';
import { PageTabs } from '../components/PageTabs';
import { PageHeader } from '../components/ui';
import { can } from '../utils/permissions';
import { LoanCreatePanel } from './LoanCreatePage';
import { ReturnPanel } from './ReturnPage';

/**
 * KİTAP ÖDÜNÇ İŞLEMLERİ — kitap verme ve iade alma tek ekranda.
 * Kullanıcı yalnızca yetkili olduğu bölümü görür. İki bölüm de ekranda tutulur (seçili olmayan gizlenir):
 * sekme değiştirilince yarım kalan öğrenci bilgisi ve okutulan kitap listesi kaybolmaz.
 */
export default function LoanDeskPage() {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const canLend = can(user, 'kitap_verme');
  const canReturn = can(user, 'kitap_alma');
  const showReturn = canReturn && (!canLend || searchParams.get('sekme') === 'iade');

  return (
    <div>
      <PageHeader title="Kitap Ödünç İşlemleri" description="Öğrenciye kitap verin veya öğrenciden kitap iade alın." />
      <PageTabs
        label="Ödünç işlemi seçimi"
        tabs={[
          ...(canLend ? [{ to: '/odunc-islemleri', label: 'Kitap Ödünç Verme', icon: ArrowUpFromLine, active: !showReturn }] : []),
          ...(canReturn ? [{ to: '/odunc-islemleri?sekme=iade', label: 'Kitap İade Alma', icon: ArrowDownToLine, active: showReturn }] : []),
        ]}
      />
      {canLend && (
        <div hidden={showReturn}>
          <LoanCreatePanel active={!showReturn} />
        </div>
      )}
      {canReturn && (
        <div hidden={!showReturn}>
          <ReturnPanel active={showReturn} />
        </div>
      )}
    </div>
  );
}
