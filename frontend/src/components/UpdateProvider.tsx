import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { DownloadCloud, ExternalLink, Loader2 } from 'lucide-react';
import { api, ApiError } from '../services/api';
import { fmtDate, fmtSize } from '../services/format';
import type { UpdateStatus } from '../types';
import { Modal } from './Modal';
import { Notice } from './ui';

/** "Daha Sonra" denilen sürüm bu oturumda kendiliğinden yeniden gösterilmez */
const LATER_KEY = 'kys_guncelleme_sonra';
const POLL_MS = 1500;
/** Kurulum başladıktan sonra uygulama bu sürede geri gelmezse kullanıcıya ne yapacağı söylenir */
const RESTART_LIMIT_MS = 5 * 60 * 1000;

interface UpdateContextValue {
  status: UpdateStatus | null;
  /** GitHub'daki son yayını şimdi denetler */
  check: () => Promise<UpdateStatus>;
  showDetails: () => void;
}
const UpdateContext = createContext<UpdateContextValue | null>(null);

export function useUpdate() {
  const v = useContext(UpdateContext);
  if (!v) throw new Error('useUpdate yalnızca yönetici ekranlarında kullanılabilir.');
  return v;
}

const isBusy = (s: UpdateStatus | null) => !!s && ['downloading', 'backup', 'installing'].includes(s.job.phase);

/**
 * UYGULAMA GÜNCELLEMESİ (yalnızca yönetici oturumunda kullanılır)
 * Panel açılınca arka planda sessizce denetler; yeni sürüm varsa pencereyi gösterir. Denetim başarısız olursa
 * (internet yok, GitHub sınırı) hiçbir uyarı çıkmaz; sonuç Ayarlar > Uygulama Güncellemesi bölümünde görünür.
 */
export function UpdateProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    api
      .get<UpdateStatus>('/api/update')
      .then((s) => {
        setStatus(s);
        if (isBusy(s) || (s.available && sessionStorage.getItem(LATER_KEY) !== s.release?.version)) setOpen(true);
      })
      .catch(() => undefined);
  }, []);

  const check = useCallback(async () => {
    const s = await api.post<UpdateStatus>('/api/update/check');
    setStatus(s);
    return s;
  }, []);
  const showDetails = useCallback(() => setOpen(true), []);

  return (
    <UpdateContext.Provider value={{ status, check, showDetails }}>
      {children}
      {open && status?.release && <UpdateModal status={status} onStatus={setStatus} onClose={() => setOpen(false)} />}
    </UpdateContext.Provider>
  );
}

/** Yayın notlarındaki basit işaretleri (başlık, kalın, madde) düz metne çevirir; HTML olarak yorumlanmaz */
const plainNotes = (md: string) =>
  md
    .replace(/\r/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/^\s*[-*]\s+/gm, '• ')
    .trim();

function UpdateModal({ status, onStatus, onClose }: { status: UpdateStatus; onStatus: (s: UpdateStatus) => void; onClose: () => void }) {
  const release = status.release!;
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const busy = isBusy(status);

  // Güncelleme sürerken durum izlenir. Kurulum sunucuyu durdurduğunda istekler yanıtsız kalır; yeni sürüm yanıt verince sayfa yenilenir.
  useEffect(() => {
    if (!busy) return;
    const startVersion = status.current;
    const deadline = Date.now() + RESTART_LIMIT_MS;
    let wentDown = false;
    let timer = 0;
    let stopped = false;
    const poll = async () => {
      try {
        const s = await api.get<UpdateStatus>('/api/update', { silent401: true });
        if (stopped) return;
        if (s.current !== startVersion) return window.location.reload();
        // Sunucu aynı sürümle geri geldiyse kurulum tamamlanmamıştır
        if (wentDown) {
          setRestarting(false);
          setError('Güncelleme tamamlanamadı; uygulama önceki sürümle çalışmaya devam ediyor.');
        }
        onStatus(s);
        if (wentDown || !isBusy(s)) return;
      } catch (e) {
        if (stopped) return;
        if (e instanceof ApiError && e.status === 401) return window.location.reload();
        wentDown = true;
        setRestarting(true);
        if (Date.now() > deadline) return setTimedOut(true);
      }
      timer = window.setTimeout(poll, POLL_MS);
    };
    timer = window.setTimeout(poll, POLL_MS);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
    // Yalnızca güncelleme başlayınca/bitince yeniden kurulur; aradaki durum değişimleri izlemeyi kesmez
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy]);

  const install = async () => {
    setError('');
    setStarting(true);
    try {
      onStatus(await api.post<UpdateStatus>('/api/update/install'));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setStarting(false);
    }
  };

  const later = () => {
    sessionStorage.setItem(LATER_KEY, release.version);
    onClose();
  };

  const { job } = status;
  const canInstall = status.available && status.installed && !!release.package;
  const progressText = restarting
    ? 'Yeni sürüm kuruluyor. Uygulama birazdan yeniden açılacak ve bu sayfa kendiliğinden yenilenecek.'
    : job.phase === 'downloading'
      ? `Yeni sürüm indiriliyor... %${job.percent}`
      : job.phase === 'backup'
        ? 'Veritabanı yedekleniyor...'
        : 'Kurulum başlatıldı. Windows onay penceresinde "Evet"i seçin (pencere görünmüyorsa görev çubuğuna bakın).';

  return (
    <Modal
      open
      title={status.available ? 'Yeni Sürüm Hazır' : 'Sürüm Bilgisi'}
      onClose={later}
      closeDisabled={(busy || starting) && !timedOut}
      footer={
        busy ? undefined : (
          <>
            <button className="btn-secondary" onClick={later} disabled={starting}>
              {status.available ? 'Daha Sonra' : 'Kapat'}
            </button>
            {status.available && !canInstall && (
              <a className="btn-primary" href={release.pageUrl} target="_blank" rel="noopener noreferrer">
                <ExternalLink size={16} /> İndirme Sayfasını Aç
              </a>
            )}
            {canInstall && (
              <button className="btn-primary" onClick={install} disabled={starting}>
                {starting ? <Loader2 size={16} className="animate-spin" /> : <DownloadCloud size={16} />} Şimdi Güncelle
              </button>
            )}
          </>
        )
      }
    >
      <div className="space-y-4">
        <dl className="grid grid-cols-2 gap-3">
          <div className="border border-line rounded px-4 py-3">
            <dt className="text-[12.5px] text-muted">Mevcut sürüm</dt>
            <dd className="text-[18px] font-semibold tabular-nums">v{status.current}</dd>
          </div>
          <div className={`border rounded px-4 py-3 ${status.available ? 'border-success/40 bg-success-soft' : 'border-line'}`}>
            <dt className="text-[12.5px] text-muted">{status.available ? 'Yeni sürüm' : 'Son yayımlanan sürüm'}</dt>
            <dd className="text-[18px] font-semibold tabular-nums">v{release.version}</dd>
            {release.publishedAt && <dd className="text-[12.5px] text-muted">{fmtDate(release.publishedAt)}</dd>}
          </div>
        </dl>
        <div>
          <h3 className="section-title mb-2">Yenilikler</h3>
          <div className="border border-line rounded bg-subtle px-4 py-3 text-[14px] whitespace-pre-wrap break-words max-h-60 overflow-y-auto">
            {plainNotes(release.notes) || 'Bu sürüm için açıklama yazılmamış.'}
          </div>
        </div>

        {busy ? (
          <div role="status" aria-live="polite" className="space-y-2">
            <div className="flex items-start gap-2 text-[14px]">
              <Loader2 size={17} className="animate-spin shrink-0 mt-0.5" /> {progressText}
            </div>
            {job.phase === 'downloading' && !restarting && (
              <div className="h-2 rounded-full bg-subtle border border-line overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={job.percent} aria-label="İndirme">
                <div className="h-full bg-primary" style={{ width: `${job.percent}%` }} />
              </div>
            )}
          </div>
        ) : (
          canInstall && (
            <p className="text-[13px] text-muted">
              İndirme boyutu {fmtSize(release.package!.size)}. Güncellemeden önce veritabanının yedeği alınır; kayıtlarınız, ayarlarınız ve yedekleriniz korunur. Uygulama
              kurulum sırasında kısa süre kapanır.
            </p>
          )
        )}
        {status.available && !status.installed && <Notice kind="info">Uygulama kurulum dosyasıyla kurulmadığı için otomatik güncellenemez. Yeni sürümü indirme sayfasından alın.</Notice>}
        {status.available && status.installed && !release.package && <Notice kind="info">Bu yayında otomatik kurulabilecek bir paket yok. Yeni sürümü indirme sayfasından alın.</Notice>}
        {timedOut && <Notice kind="warning">Uygulama henüz yanıt vermiyor. Kurulum bittiyse masaüstündeki Kütüphane simgesiyle uygulamayı açın.</Notice>}
        {!busy && (error || job.error) && <Notice kind="error">{error || job.error}</Notice>}
      </div>
    </Modal>
  );
}
