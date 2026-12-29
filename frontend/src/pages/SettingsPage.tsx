import { useEffect, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { DatabaseBackup, Download, ImageUp, KeyRound, Loader2, RefreshCw, RotateCcw, Save, Volume2, VolumeX } from 'lucide-react';
import { AppLogo } from '../components/AppLogo';
import { api, download, qs } from '../services/api';
import { fmtDateTime, fmtSize } from '../services/format';
import { configureSound, playSound } from '../services/sound';
import type { BackupFile, BackupStatus, Settings, User } from '../types';
import { useAuth } from '../components/AuthProvider';
import { ConfirmDialog } from '../components/Modal';
import { Notice, PageHeader, Spinner } from '../components/ui';
import { useToast } from '../components/Toast';
import { SchoolYearSettings } from '../components/SchoolYearSettings';
import { SystemHealth } from '../components/SystemHealth';
import { MailBackupSettings } from '../components/MailBackupSettings';
import { UpdateSettings } from '../components/UpdateSettings';
import { PasswordInput } from '../components/PasswordInput';
import { isAdmin } from '../utils/permissions';
import { TableWrap } from '../components/TableWrap';

function Section({ title, description, children, id }: { title: string; description: string; children: ReactNode; id?: string }) {
  return (
    <section id={id} className="grid grid-cols-1 lg:grid-cols-[calc(300px*var(--genislik))_minmax(0,calc(640px*var(--genislik)))] gap-4 lg:gap-10 py-7 border-b border-line scroll-mt-20">
      <div>
        <h2 className="section-title">{title}</h2>
        <p className="text-13 text-muted mt-1">{description}</p>
      </div>
      <div>{children}</div>
    </section>
  );
}

const FREQ_LABEL: Record<number, string> = { 0: 'Kapalı', 15: '15 Günde Bir', 30: '30 Günde Bir' };

/** Yedekleme durumu satırı (etiket üstte, değer altta; dar ekranda taşma yapmaz) */
function BackupInfo({ label, children, testId, strong, wide }: { label: string; children: ReactNode; testId?: string; strong?: boolean; wide?: boolean }) {
  return (
    <div className={`min-w-0 ${wide ? 'col-span-full' : ''}`}>
      <dt className="text-12.5 text-muted">{label}</dt>
      <dd className={`mt-0.5 tabular-nums ${strong ? 'font-semibold' : ''}`} data-testid={testId}>
        {children}
      </dd>
    </div>
  );
}

type RestoreTarget = { kind: 'file'; file: File } | { kind: 'list'; item: BackupFile };

export default function SettingsPage() {
  const { refreshInfo, setUser, user } = useAuth();
  /** Personel yalnızca kendi hesabını ve bildirim seslerini görür */
  const admin = isAdmin(user);
  const toast = useToast();
  const [s, setS] = useState<Settings | null>(null);
  const [schoolName, setSchoolName] = useState('');
  const [libraryName, setLibraryName] = useState('');
  const [days, setDays] = useState('15');
  const [logo, setLogo] = useState<string | null>(null);
  const [savingGeneral, setSavingGeneral] = useState(false);

  const [curPass, setCurPass] = useState('');
  const [newUser, setNewUser] = useState('');
  const [newPass, setNewPass] = useState('');
  const [newPass2, setNewPass2] = useState('');
  const [accErr, setAccErr] = useState('');
  const [savingAcc, setSavingAcc] = useState(false);

  // Bildirim sesleri
  const [soundOn, setSoundOn] = useState(true);
  const [soundVol, setSoundVol] = useState(40);
  const [savingSound, setSavingSound] = useState(false);

  // Otomatik yedekleme
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [freq, setFreq] = useState('15');
  const [keep, setKeep] = useState('12');
  const [location, setLocation] = useState('');
  const [savingBackup, setSavingBackup] = useState(false);
  const [backups, setBackups] = useState<BackupFile[]>([]);
  const [backingUp, setBackingUp] = useState(false);
  const [downloading, setDownloading] = useState('');
  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<RestoreTarget | null>(null);
  const [restoring, setRestoring] = useState(false);

  /** fillForm=false: yalnızca durum bilgisi yenilenir, kaydedilmemiş form değerleri korunur */
  const applyStatus = (st: BackupStatus, fillForm = true) => {
    setStatus(st);
    if (!fillForm) return;
    setFreq(String(st.frequencyDays));
    setKeep(String(st.keepCount));
    setLocation(st.location || '');
  };

  const loadBackups = () =>
    api
      .get<{ items: BackupFile[] }>('/api/backup/list')
      .then((r) => setBackups(r.items))
      .catch((e) => toast.error((e as Error).message));

  const loadStatus = (fillForm = false) =>
    api
      .get<BackupStatus>('/api/backup/status')
      .then((st) => applyStatus(st, fillForm))
      .catch((e) => toast.error((e as Error).message));

  useEffect(() => {
    api
      .get<Settings>('/api/settings')
      .then((d) => {
        setS(d);
        setSchoolName(d.schoolName);
        setLibraryName(d.libraryName);
        setDays(String(d.defaultLoanDays));
        setLogo(d.schoolLogo);
        setNewUser(d.username);
        setSoundOn(d.soundEnabled);
        setSoundVol(d.soundVolume);
      })
      .catch((e) => toast.error(e.message));
    if (admin) {
      loadStatus(true);
      loadBackups();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Başka ekranlardan gelen bağlantılar (ör. /ayarlar#egitim-ogretim-yili) ilgili bölüme kaydırılır
  const hash = useLocation().hash;
  useEffect(() => {
    if (!s || !hash) return;
    const go = () => document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView({ block: 'start' });
    go();
    // Üstteki bölümler (yedek listesi vb.) sonradan yüklenince konum kayabilir: kullanıcı kaydırmadıysa yeniden konumlandır
    let userMoved = false;
    const stop = () => (userMoved = true);
    const events = ['wheel', 'touchstart', 'keydown', 'mousedown'] as const;
    events.forEach((e) => window.addEventListener(e, stop, { passive: true }));
    const timers = [300, 800, 1600].map((ms) => window.setTimeout(() => !userMoved && go(), ms));
    return () => {
      timers.forEach(clearTimeout);
      events.forEach((e) => window.removeEventListener(e, stop));
    };
  }, [s, hash]);

  const onLogo = (f: File | undefined) => {
    if (!f) return;
    if (!/^image\/(png|jpeg|webp)$/.test(f.type)) {
      toast.error('Logo PNG, JPG veya WEBP formatında olmalıdır.');
      return;
    }
    if (f.size > 500 * 1024) {
      toast.error('Logo dosyası en fazla 500 KB olabilir.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setLogo(String(reader.result));
    reader.readAsDataURL(f);
  };

  const saveGeneral = async () => {
    setSavingGeneral(true);
    try {
      const r = await api.put<{ message: string }>('/api/settings', {
        schoolName,
        libraryName,
        defaultLoanDays: Number(days),
        schoolLogo: logo,
      });
      toast.success(r.message);
      refreshInfo();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSavingGeneral(false);
    }
  };

  const saveAccount = async () => {
    setAccErr('');
    if (newPass && newPass !== newPass2) {
      setAccErr('Yeni şifreler birbiriyle eşleşmiyor.');
      return;
    }
    const body: Record<string, string> = { currentPassword: curPass };
    if (newUser.trim() && newUser.trim() !== user?.username) body.newUsername = newUser.trim();
    if (newPass) body.newPassword = newPass;
    if (!body.newUsername && !body.newPassword) {
      setAccErr('Değiştirmek için yeni kullanıcı adı veya yeni şifre girin.');
      return;
    }
    setSavingAcc(true);
    try {
      const r = await api.put<{ message: string; user: User }>('/api/settings/account', body);
      toast.success(r.message);
      setUser(r.user);
      setCurPass('');
      setNewPass('');
      setNewPass2('');
    } catch (e) {
      setAccErr((e as Error).message);
    } finally {
      setSavingAcc(false);
    }
  };

  const saveSound = async () => {
    setSavingSound(true);
    try {
      const r = await api.put<{ soundEnabled: boolean; soundVolume: number; message: string }>('/api/settings/sound', {
        soundEnabled: soundOn,
        soundVolume: soundVol,
      });
      configureSound({ enabled: r.soundEnabled, volume: r.soundVolume });
      toast.success(r.message);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSavingSound(false);
    }
  };

  const saveBackupSettings = async () => {
    const k = Number(keep);
    if (!Number.isInteger(k) || k < 1 || k > 100) {
      toast.error('Saklanacak yedek sayısı 1 ile 100 arasında olmalıdır.');
      return;
    }
    setSavingBackup(true);
    try {
      const r = await api.put<{ status: BackupStatus; message: string }>('/api/settings/backup', {
        backupFrequencyDays: Number(freq),
        backupKeepCount: k,
        backupLocation: location.trim() || null,
      });
      applyStatus(r.status);
      if (r.status.locationError) toast.warning(r.status.locationError);
      else toast.success(r.message);
    } catch (e) {
      const msg = (e as Error).message;
      toast.error(msg);
      // Erişilemeyen konum kaydedilmez; alan kayıtlı konuma (boşsa varsayılan konuma) döner
      if (/konumuna erişilemiyor/i.test(msg)) setLocation(status?.location || '');
    } finally {
      setSavingBackup(false);
    }
  };

  const backupNow = async () => {
    setBackingUp(true);
    try {
      const r = await api.post<{ message: string; locationWarning: string | null }>('/api/backup');
      if (r.locationWarning) toast.warning(r.message);
      else toast.success(r.message);
      loadBackups();
      loadStatus();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBackingUp(false);
    }
  };

  const downloadBackup = async (b: BackupFile) => {
    setDownloading(b.loc + b.name);
    try {
      toast.success(`${await download(`/api/backup/download${qs({ loc: b.loc, name: b.name })}`)} indirildi.`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setDownloading('');
    }
  };

  const doRestore = async () => {
    if (!restoreTarget) return;
    setRestoring(true);
    try {
      let r: { message: string; safetyBackup: string };
      if (restoreTarget.kind === 'file') {
        const fd = new FormData();
        fd.append('file', restoreTarget.file);
        r = await api.post('/api/backup/restore', fd);
      } else {
        r = await api.post('/api/backup/restore-file', { loc: restoreTarget.item.loc, name: restoreTarget.item.name });
      }
      toast.success(`${r.message} Güvenlik yedeği: ${r.safetyBackup}`);
      setRestoreTarget(null);
      setTimeout(() => {
        setUser(null);
        refreshInfo();
      }, 1500);
    } catch (e) {
      toast.error((e as Error).message);
      setRestoreTarget(null);
    } finally {
      setRestoring(false);
    }
  };

  if (!s) return <Spinner />;

  const restoreName = restoreTarget ? (restoreTarget.kind === 'file' ? restoreTarget.file.name : restoreTarget.item.name) : '';

  return (
    <div>
      <PageHeader
        title="Ayarlar"
        description={
          admin
            ? 'Okul bilgileri, eğitim öğretim yılı, ödünç süresi, yönetici hesabı, bildirim sesleri, veritabanı yedekleme, güncelleme ve sistem sağlık kontrolü.'
            : 'Hesap bilgileriniz ve bildirim sesleri.'
        }
      />

      {admin && (
        <>
          <Section title="Okul ve Kütüphane Bilgileri" description="Bu bilgiler giriş ekranında, üst bölümde ve Excel raporlarında kullanılır.">
            <div className="space-y-4">
              <div>
                <label className="label" htmlFor="s-school">Okul Adı</label>
                <input id="s-school" className="input" value={schoolName} onChange={(e) => setSchoolName(e.target.value)} />
              </div>
              <div>
                <label className="label" htmlFor="s-lib">Kütüphane Adı</label>
                <input id="s-lib" className="input" value={libraryName} onChange={(e) => setLibraryName(e.target.value)} />
              </div>
              <div>
                <label className="label" htmlFor="s-days">Varsayılan Kitap İade Süresi (gün)</label>
                <input id="s-days" type="number" min={1} max={365} className="input max-w-[calc(160px*var(--genislik))]" value={days} onChange={(e) => setDays(e.target.value)} />
                <p className="text-12 text-muted mt-1">Yeni ödünç işlemlerinde uygulanır. Mevcut kayıtların iade tarihi değişmez.</p>
              </div>
              <div>
                <span className="label">Uygulama Logosu</span>
                <div className="flex items-center gap-4">
                  <div className="w-24 h-24 border border-line rounded flex items-center justify-center bg-subtle p-2">
                    <AppLogo src={logo} className="w-full h-full" alt="Uygulama logosu önizleme" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-13 text-ink mb-2">{logo ? 'Yüklenen okul logosu kullanılıyor.' : 'Varsayılan logo kullanılıyor.'}</div>
                    <div className="flex flex-wrap gap-2">
                      <label className="btn-secondary cursor-pointer">
                        <ImageUp size={16} /> Logo Seç
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          className="hidden"
                          onChange={(e) => {
                            onLogo(e.target.files?.[0]);
                            e.target.value = '';
                          }}
                        />
                      </label>
                      {logo && (
                        <button className="btn-secondary" onClick={() => setLogo(null)}>
                          <RotateCcw size={16} /> Varsayılan Logoya Dön
                        </button>
                      )}
                    </div>
                  </div>
                </div>
                <p className="text-12 text-muted mt-1">
                  Giriş ekranında, sol menüde ve Excel raporlarında kullanılır. PNG, JPG veya WEBP, en fazla 500 KB. Logo bu bilgisayarda saklanır; değişiklik
                  “Ayarları Kaydet” ile uygulanır.
                </p>
              </div>
              <button className="btn-primary" onClick={saveGeneral} disabled={savingGeneral}>
                {savingGeneral ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} Ayarları Kaydet
              </button>
            </div>
          </Section>

          <Section
            id="egitim-ogretim-yili"
            title="Eğitim Öğretim Yılı"
            description="Raporlar ekranındaki eğitim öğretim yılı raporlarının başlangıç ve bitiş günü. Değişiklik yalnızca raporların tarih aralığını etkiler; kayıtlar değişmez."
          >
            <SchoolYearSettings initialStart={s.schoolYearStart} initialEnd={s.schoolYearEnd} />
          </Section>

        </>
      )}

      <Section title={admin ? 'Yönetici Hesabı' : 'Hesabım'} description="Kullanıcı adını veya şifreyi değiştirmek için mevcut şifrenizi girmeniz gerekir.">
        <div className="space-y-4">
          <div>
            <label className="label" htmlFor="a-user">{admin ? 'Yönetici Kullanıcı Adı' : 'Kullanıcı Adı'}</label>
            <input id="a-user" className="input max-w-sm" value={newUser} onChange={(e) => setNewUser(e.target.value)} autoComplete="username" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="label" htmlFor="a-np">Yeni Şifre</label>
              <PasswordInput id="a-np" value={newPass} onChange={(e) => setNewPass(e.target.value)} autoComplete="new-password" />
            </div>
            <div>
              <label className="label" htmlFor="a-np2">Yeni Şifre (Tekrar)</label>
              <PasswordInput id="a-np2" value={newPass2} onChange={(e) => setNewPass2(e.target.value)} autoComplete="new-password" />
            </div>
          </div>
          <p className="text-12 text-muted -mt-2">Şifre en az 8 karakter olmalı, harf ve rakam içermelidir. Şifreyi değiştirmeyecekseniz boş bırakın.</p>
          <div>
            <label className="label" htmlFor="a-cp">Mevcut Şifre</label>
            <PasswordInput
              id="a-cp"
              wrapperClassName="max-w-sm"
              value={curPass}
              onChange={(e) => setCurPass(e.target.value)}
              autoComplete="current-password"
            />
          </div>
          {accErr && <Notice kind="error">{accErr}</Notice>}
          <button className="btn-primary" onClick={saveAccount} disabled={savingAcc || !curPass}>
            {savingAcc ? <Loader2 size={16} className="animate-spin" /> : <KeyRound size={16} />} Hesap Bilgilerini Güncelle
          </button>
        </div>
      </Section>

      <Section
        title="Bildirim Sesleri"
        description="Kitap kaydı, ödünç verme, iade ve sayım okutmalarında başarı; hatalı işlemlerde uyarı sesi çalınır. Ses dosyaları bilgisayarda saklanır, internet gerekmez."
      >
        <div className="space-y-4">
          <label className="flex items-center gap-3 cursor-pointer select-none w-fit">
            <button
              type="button"
              role="switch"
              aria-checked={soundOn}
              aria-label="Bildirim seslerini aç veya kapat"
              onClick={() => setSoundOn((v) => !v)}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors ${
                soundOn ? 'bg-primary border-primary' : 'bg-subtle border-line'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 rounded-full transition-transform ${soundOn ? 'translate-x-6 bg-on-primary' : 'translate-x-1 bg-muted'}`}
              />
            </button>
            <span className="text-14 font-medium flex items-center gap-1.5">
              {soundOn ? <Volume2 size={16} /> : <VolumeX size={16} />} Bildirim sesleri {soundOn ? 'açık' : 'kapalı'}
            </span>
          </label>
          <div>
            <label className="label" htmlFor="snd-vol">
              Ses Seviyesi: <span className="tabular-nums">{soundVol}</span>
            </label>
            <input
              id="snd-vol"
              type="range"
              min={0}
              max={100}
              step={1}
              value={soundVol}
              onChange={(e) => setSoundVol(Number(e.target.value))}
              className="w-full max-w-sm accent-primary"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <button className="btn-secondary" onClick={() => playSound('success', { test: true, volume: soundVol })}>
              <Volume2 size={16} /> Başarı Sesini Test Et
            </button>
            <button className="btn-secondary" onClick={() => playSound('error', { test: true, volume: soundVol })}>
              <Volume2 size={16} /> Hata Sesini Test Et
            </button>
          </div>
          <button className="btn-primary" onClick={saveSound} disabled={savingSound}>
            {savingSound ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} Ses Ayarlarını Kaydet
          </button>
        </div>
      </Section>

      {admin && (
        <>
          <Section
            id="yedekleme"
            title="Otomatik Yedekleme"
            description="Uygulama açıkken yedekleme zamanı geldiğinde veya bir yedek kaçırıldığında veritabanı otomatik olarak yedeklenir ve doğrulanır."
          >
            {!status ? (
              <Spinner />
            ) : (
              <div className="space-y-4">
                <dl
                  id="yedek-durumu"
                  className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,calc(13rem*var(--genislik))),1fr))] gap-x-6 gap-y-3 text-14 border border-line rounded p-4 bg-card"
                >
                  <BackupInfo label="Otomatik Yedekleme" testId="oto-yedek-durum" strong>
                    {status.running ? 'Yedek alınıyor...' : status.enabled ? 'Açık' : 'Kapalı'}
                  </BackupInfo>
                  <BackupInfo label="Yedekleme Sıklığı">{FREQ_LABEL[status.frequencyDays] || `${status.frequencyDays} günde bir`}</BackupInfo>
                  <BackupInfo label="Saklanacak Maksimum Otomatik Yedek Sayısı" testId="maks-oto-yedek">
                    {status.keepCount}
                  </BackupInfo>
                  <BackupInfo label="Mevcut Otomatik Yedek Sayısı" testId="mevcut-oto-yedek">
                    {status.autoCount}
                  </BackupInfo>
                  <BackupInfo label="Son Başarılı Yedekleme" testId="son-basarili-yedek">
                    {status.lastSuccessfulBackupAt ? (
                      <>
                        {fmtDateTime(status.lastSuccessfulBackupAt)} <span className="text-muted">({status.lastSuccessfulBackupKind})</span>
                      </>
                    ) : (
                      'Henüz yedek alınmadı'
                    )}
                  </BackupInfo>
                  <BackupInfo label="Bir Sonraki Yedekleme Tarihi" testId="sonraki-yedek">
                    {!status.enabled ? 'Otomatik yedekleme kapalı' : status.due ? 'Zamanı geldi; kısa süre içinde alınacak' : fmtDateTime(status.nextDueAt)}
                  </BackupInfo>
                  <BackupInfo label="Toplam Yedek Boyutu" testId="toplam-yedek-boyutu">
                    {fmtSize(status.totalSize)}{' '}
                    <span className="text-muted">
                      ({status.totalCount} yedek; otomatik yedekler {fmtSize(status.autoSize)})
                    </span>
                  </BackupInfo>
                  <BackupInfo label="Yedekleme Konumu" wide>
                    <span className="break-all">{status.effectiveLocation}</span>
                  </BackupInfo>
                </dl>
                {status.locationError && <Notice kind="warning">{status.locationError}</Notice>}
                {status.lastBackupError && (
                  <Notice kind="error">
                    Son otomatik yedekleme başarısız oldu ({fmtDateTime(status.lastBackupErrorAt)}): {status.lastBackupError}
                  </Notice>
                )}
                <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,calc(17rem*var(--genislik))),1fr))] gap-4">
                  <div>
                    <label className="label" htmlFor="b-freq">Yedekleme Sıklığı</label>
                    <select id="b-freq" className="input" value={freq} onChange={(e) => setFreq(e.target.value)} aria-describedby="b-freq-aciklama">
                      <option value="15">15 Günde Bir</option>
                      <option value="30">30 Günde Bir</option>
                      <option value="0">Kapalı</option>
                    </select>
                    <p id="b-freq-aciklama" className="text-12 text-muted mt-1">
                      Belirlenen süre dolduğunda bir adet otomatik yedek oluşturulur.
                    </p>
                  </div>
                  <div>
                    <label className="label" htmlFor="b-keep">Saklanacak Maksimum Otomatik Yedek Sayısı</label>
                    <input
                      id="b-keep"
                      type="number"
                      min={1}
                      max={100}
                      className="input"
                      value={keep}
                      onChange={(e) => setKeep(e.target.value)}
                      aria-describedby="b-keep-aciklama"
                    />
                    <p id="b-keep-aciklama" className="text-12 text-muted mt-1">
                      Belirlenen sayı aşıldığında en eski otomatik yedek silinir. Manuel yedekler korunur.
                    </p>
                  </div>
                </div>
                <div>
                  <label className="label" htmlFor="b-loc">Alternatif Yedekleme Konumu (isteğe bağlı)</label>
                  <input
                    id="b-loc"
                    className="input font-mono text-13"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="Örn. E:\KutuphaneYedekleri"
                    autoComplete="off"
                  />
                  <p className="text-12 text-muted mt-1 break-all">
                    Boş bırakılırsa varsayılan konum kullanılır: {status.defaultLocation}. Seçilen konuma (ör. USB bellek) ulaşılamazsa yedek varsayılan konuma alınır.
                    Elle alınan yedekler ve güncelleme öncesi yedekler otomatik olarak silinmez.
                  </p>
                </div>
                <button className="btn-primary" onClick={saveBackupSettings} disabled={savingBackup}>
                  {savingBackup ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} Yedekleme Ayarlarını Kaydet
                </button>
              </div>
            )}
          </Section>

          <Section title="Yedek Dosyaları" description="Yedekler doğrulanarak kaydedilir. Bir yedeği bilgisayarınıza indirebilir veya geri yükleyebilirsiniz.">
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2">
                <button className="btn-primary" onClick={backupNow} disabled={backingUp || restoring}>
                  {backingUp ? <Loader2 size={16} className="animate-spin" /> : <DatabaseBackup size={16} />} Şimdi Yedek Al
                </button>
                <button
                  className="btn-secondary"
                  onClick={() => {
                    loadBackups();
                    loadStatus();
                  }}
                >
                  <RefreshCw size={16} /> Yenile
                </button>
              </div>
              <TableWrap className="max-h-80 overflow-y-auto">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Yedek Dosyası</th>
                      <th>Tür</th>
                      <th>Tarih</th>
                      <th className="text-right">Boyut</th>
                      <th className="text-right">İşlemler</th>
                    </tr>
                  </thead>
                  <tbody>
                    {backups.length === 0 && (
                      <tr>
                        <td colSpan={5} className="text-center text-muted py-6">
                          Henüz yedek bulunmuyor.
                        </td>
                      </tr>
                    )}
                    {backups.map((b) => (
                      <tr key={b.loc + b.name}>
                        <td className="font-mono text-12 break-all">
                          {b.name}
                          {b.loc === 'custom' && <div className="text-muted font-sans text-11.5">Alternatif konum</div>}
                        </td>
                        <td className="whitespace-nowrap">{b.kindLabel}</td>
                        <td className="whitespace-nowrap">{fmtDateTime(b.createdAt)}</td>
                        <td className="text-right whitespace-nowrap">{fmtSize(b.size)}</td>
                        <td>
                          <div className="flex justify-end gap-1.5">
                            <button className="btn-secondary btn-sm" onClick={() => downloadBackup(b)} disabled={!!downloading} title="Yedeği İndir">
                              {downloading === b.loc + b.name ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />} İndir
                            </button>
                            <button
                              className="btn-danger btn-sm"
                              onClick={() => setRestoreTarget({ kind: 'list', item: b })}
                              disabled={restoring || backingUp}
                              title="Yedeği Geri Yükle"
                            >
                              <RotateCcw size={15} /> Geri Yükle
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            </div>
          </Section>

          <Section
            id="eposta-yedekleme"
            title="E-Postaya Yedek Gönder"
            description="Veritabanının güncel yedeği alınır, bilgisayara kaydedilir ve e-posta ekinde belirlediğiniz adrese gönderilir. İletide tarih, saat ve kayıt özeti yer alır."
          >
            <MailBackupSettings
              onSent={() => {
                loadBackups();
                loadStatus();
              }}
            />
          </Section>

          <Section
            title="Yedeği Geri Yükle"
            description="Bilgisayarınızdaki bir yedek dosyasını (.zip veya .db) seçin. Dosyanın bütünlüğü ve sürüm uyumluluğu doğrulanır; geri yüklemeden önce mevcut veritabanının güvenlik yedeği otomatik olarak alınır."
          >
            <div className="space-y-4">
              <Notice kind="warning">Geri yükleme işlemi mevcut tüm verilerin yerine yedekteki verileri koyar. İşlem sonrası tekrar giriş yapmanız gerekir.</Notice>
              <input type="file" accept=".zip,.db,.sqlite,.sqlite3" className="file-input" onChange={(e) => setRestoreFile(e.target.files?.[0] || null)} />
              <button className="btn-danger" disabled={!restoreFile || restoring} onClick={() => restoreFile && setRestoreTarget({ kind: 'file', file: restoreFile })}>
                <RotateCcw size={16} /> Yedeği Geri Yükle
              </button>
            </div>
          </Section>

          <Section
            id="guncelleme"
            title="Uygulama Güncellemesi"
            description="Yeni sürüm olup olmadığını denetler ve onayınızla kurar. Güncellemeden önce veritabanı yedeklenir; kayıtlar, ayarlar ve yedekler korunur."
          >
            <UpdateSettings />
          </Section>

          <Section
            id="sistem-sagligi"
            title="Sistem Sağlık Kontrolü"
            description="Uygulamanın, veritabanının, yedeklerin ve kayıtların durumunu denetler. Kontroller hiçbir kaydı değiştirmez; sorunlar için önerilen çözüm ve ilgili ekran gösterilir."
          >
            <SystemHealth />
          </Section>
        </>
      )}

      <ConfirmDialog
        open={!!restoreTarget}
        title="Veritabanını Geri Yükle"
        danger
        busy={restoring}
        confirmText="Geri Yükle"
        onClose={() => setRestoreTarget(null)}
        onConfirm={doRestore}
        message={
          <>
            <p>
              <b className="break-all">{restoreName}</b> yedeği geri yüklenecek.
            </p>
            <p className="mt-2 text-muted">
              Mevcut veritabanının güvenlik yedeği alınacak ve ardından tüm veriler yedekteki verilerle değiştirilecek. İşlem başarısız olursa mevcut veriler
              korunur. Devam edilsin mi?
            </p>
          </>
        }
      />
    </div>
  );
}
