import { useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import { fmtDateTime } from '../services/format';
import { useToast } from './Toast';
import { Notice, Spinner } from './ui';
import { useUpdate } from './UpdateProvider';

/** Ayarlar > Uygulama Güncellemesi (yalnızca yönetici) */
export function UpdateSettings() {
  const { status, check, showDetails } = useUpdate();
  const [checking, setChecking] = useState(false);
  const toast = useToast();

  const run = async () => {
    setChecking(true);
    try {
      const s = await check();
      if (s.available) showDetails();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setChecking(false);
    }
  };

  if (!status) return <Spinner />;
  return (
    <div className="space-y-4">
      <p className="text-[14px]">
        Kurulu sürüm: <b className="tabular-nums">v{status.current}</b>
        {status.checkedAt && <span className="text-muted"> · Son denetim: {fmtDateTime(status.checkedAt)}</span>}
      </p>
      {!status.configured ? (
        <Notice kind="info">Güncelleme kaynağı henüz tanımlanmamış.</Notice>
      ) : status.error ? (
        <Notice kind="warning">{status.error}</Notice>
      ) : status.available ? (
        <Notice kind="info">
          Yeni sürüm hazır: <b>v{status.release!.version}</b>{' '}
          <button className="underline font-medium" onClick={showDetails}>
            Yenilikleri gör ve güncelle
          </button>
        </Notice>
      ) : (
        <Notice kind="success">Sisteminiz güncel (v{status.current}).</Notice>
      )}
      <button className="btn-primary" onClick={run} disabled={checking || !status.configured}>
        {checking ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />} {checking ? 'Denetleniyor...' : 'Güncellemeleri Kontrol Et'}
      </button>
    </div>
  );
}
