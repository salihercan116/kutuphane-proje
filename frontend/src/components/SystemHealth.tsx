import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, FileText, Loader2, RefreshCw, ShieldCheck } from 'lucide-react';
import { api, download, qs } from '../services/api';
import { fmtDateTime, fmtNumber } from '../services/format';
import type { HealthCheckDef, HealthResult, HealthStatus, SystemInfo } from '../types';
import { Notice, Spinner } from './ui';
import { useToast } from './Toast';

/**
 * Sistem Sağlık Kontrolü (Ayarlar). Kontroller yalnızca okuma yapar; hiçbir kayıt değiştirilmez.
 * Renkler yalnızca durum göstergelerinde kullanılır.
 */

type RowState = HealthStatus | 'running' | 'idle';

const STATE: Record<RowState, { label: string; dot: string; text: string }> = {
  ok: { label: 'Sağlıklı', dot: 'bg-success', text: 'text-success' },
  warning: { label: 'Uyarı', dot: 'bg-orange', text: 'text-orange' },
  error: { label: 'Hata', dot: 'bg-danger', text: 'text-danger' },
  running: { label: 'Kontrol Ediliyor', dot: 'bg-muted', text: 'text-muted' },
  idle: { label: 'Kontrol Edilmedi', dot: 'border border-muted', text: 'text-muted' },
};

export function HealthIndicator({ state, large }: { state: RowState; large?: boolean }) {
  const s = STATE[state];
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap font-medium ${s.text} ${large ? 'text-[15px]' : 'text-[13px]'}`} data-durum={state}>
      {state === 'running' ? <Loader2 size={large ? 15 : 13} className="animate-spin" /> : <span className={`rounded-full ${large ? 'w-3 h-3' : 'w-2.5 h-2.5'} ${s.dot}`} />}
      {s.label}
    </span>
  );
}

const dt = (v: string | null | undefined, empty = '—') => (v ? fmtDateTime(v) : empty);

function InfoGrid({ info }: { info: SystemInfo }) {
  const rows: [string, string][] = [
    ['Uygulama Sürümü', info.version || '—'],
    ['İşletim Sistemi', info.os],
    ['Node.js Sürümü', info.node],
    ['Backend Durumu', info.backend],
    ['Kullanılan Port', String(info.port)],
    ['Çalışma Süresi', `${info.uptimeText} (başlatılma: ${dt(info.startedAt)})`],
    ['Veritabanı Türü', info.databaseType],
    ['Veritabanı Boyutu', info.databaseSizeText],
    ['Toplam Kitap', `${fmtNumber(info.totalBooks)}${info.recycledBooks ? ` (+${fmtNumber(info.recycledBooks)} geri dönüşüm kutusunda)` : ''}`],
    ['Toplam Ödünç Kaydı', `${fmtNumber(info.totalLoans)} (${fmtNumber(info.activeLoans)} aktif)`],
    ['Son Başarılı Yedek', info.lastBackupAt ? `${dt(info.lastBackupAt)} (${info.lastBackupKind})` : 'Henüz yedek alınmadı'],
    ['Sonraki Yedekleme', !info.autoBackupEnabled ? 'Otomatik yedekleme kapalı' : info.nextBackupAt ? dt(info.nextBackupAt) : 'Kısa süre içinde'],
    ['Son Güncelleme Tarihi', dt(info.lastUpdateAt)],
    ['Boş Disk Alanı', info.freeDiskText],
    ['Veri Klasörü', info.dataDir],
  ];
  return (
    <dl className="grid grid-cols-1 sm:grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-1 sm:gap-y-1.5 text-[14px] border border-line rounded p-4 bg-card" id="sistem-bilgileri">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted">{k}</dt>
          <dd className="break-words min-w-0 mb-1.5 sm:mb-0" data-bilgi={k}>
            {v}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function ResultRow({ def, state, result }: { def: HealthCheckDef; state: RowState; result?: HealthResult }) {
  const problem = result && result.status !== 'ok';
  return (
    <li className="py-3 border-b border-line last:border-b-0" data-kontrol={def.id}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div className="min-w-0 flex-1">
          <div className="font-medium text-[14px]">{def.title}</div>
          {result && <div className="text-[13px] text-muted mt-0.5 break-words">{result.description}</div>}
        </div>
        <HealthIndicator state={state} />
      </div>
      {problem && (
        <div className="mt-2 border border-line rounded p-3 bg-card text-[13px] space-y-1.5">
          <div>
            <span className="text-muted">Başlık: </span>
            <b>{result.title}</b>
          </div>
          <div>
            <span className="text-muted">Açıklama: </span>
            {result.description}
          </div>
          <div>
            <span className="text-muted">Etkilenen Kayıt Sayısı: </span>
            <span className="tabular-nums" data-testid="etkilenen">
              {result.affected == null ? '—' : fmtNumber(result.affected)}
            </span>
          </div>
          {result.details.length > 0 && (
            <ul className="list-disc pl-5 text-muted break-words">
              {result.details.map((d, i) => (
                <li key={i}>{d}</li>
              ))}
            </ul>
          )}
          {result.solution && (
            <div>
              <span className="text-muted">Önerilen Çözüm: </span>
              {result.solution}
            </div>
          )}
          {result.link && (
            <Link to={result.link.to} className="btn-secondary !py-1 !px-2.5 text-[13px] mt-1">
              İlgili Ekrana Git: {result.link.label} <ArrowRight size={14} />
            </Link>
          )}
        </div>
      )}
    </li>
  );
}

export function SystemHealth() {
  const toast = useToast();
  const [info, setInfo] = useState<SystemInfo | null>(null);
  const [infoErr, setInfoErr] = useState('');
  const [loadingInfo, setLoadingInfo] = useState(false);
  const [defs, setDefs] = useState<HealthCheckDef[]>([]);
  const [states, setStates] = useState<Record<string, RowState>>({});
  const [results, setResults] = useState<Record<string, HealthResult>>({});
  const [running, setRunning] = useState(false);
  const [finishedAt, setFinishedAt] = useState<string | null>(null);
  const [format, setFormat] = useState<'txt' | 'json'>('txt');
  const [reporting, setReporting] = useState(false);
  const alive = useRef(true);

  const loadInfo = () => {
    setLoadingInfo(true);
    return api
      .get<SystemInfo>('/api/system/info')
      .then((r) => {
        setInfo(r);
        setInfoErr('');
      })
      .catch((e) => setInfoErr((e as Error).message))
      .finally(() => setLoadingInfo(false));
  };

  useEffect(() => {
    alive.current = true;
    loadInfo();
    api
      .get<{ items: HealthCheckDef[] }>('/api/system/health/checks')
      .then((r) => setDefs(r.items))
      .catch((e) => setInfoErr((e as Error).message));
    return () => {
      alive.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const runAll = async () => {
    if (!defs.length || running) return;
    setRunning(true);
    setFinishedAt(null);
    setResults({});
    setStates(Object.fromEntries(defs.map((d) => [d.id, 'running' as RowState])));
    try {
      for (const d of defs) {
        if (!alive.current) return;
        try {
          const r = await api.post<HealthResult>(`/api/system/health/check/${encodeURIComponent(d.id)}`);
          setResults((p) => ({ ...p, [d.id]: r }));
          setStates((p) => ({ ...p, [d.id]: r.status }));
        } catch (e) {
          const r: HealthResult = {
            ...d,
            status: 'error',
            description: `Kontrol çalıştırılamadı: ${(e as Error).message}`,
            affected: null,
            solution: 'Uygulamanın açık olduğundan emin olup kontrolü tekrarlayın.',
            link: null,
            details: [],
            checkedAt: new Date().toISOString(),
            durationMs: 0,
          };
          setResults((p) => ({ ...p, [d.id]: r }));
          setStates((p) => ({ ...p, [d.id]: 'error' }));
        }
      }
      await api.post('/api/system/health/finish').catch(() => undefined);
      setFinishedAt(new Date().toISOString());
      loadInfo();
    } finally {
      if (alive.current) setRunning(false);
    }
  };

  const createReport = async () => {
    setReporting(true);
    try {
      await download(`/api/system/health/report${qs({ format })}`);
      toast.success('Tanılama raporu oluşturuldu ve indirildi.');
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setReporting(false);
    }
  };

  const list = Object.values(results);
  const done = finishedAt && list.length === defs.length;
  const overall: HealthStatus = list.some((r) => r.status === 'error') ? 'error' : list.some((r) => r.status === 'warning') ? 'warning' : 'ok';
  const count = (cat: 'system' | 'data', st: HealthStatus) => list.filter((r) => r.category === cat && r.status === st).length;
  const groups: [string, string, 'system' | 'data'][] = [
    ['Sistem Kontrolleri', 'Kritik hatalar: sunucu, veritabanı, yedekleme, disk ve uygulama dosyaları', 'system'],
    ['Veri Kontrolleri', 'Eksik ve tutarsız veriler: barkod, ödünç kayıtları, raflar ve zorunlu bilgiler', 'data'],
  ];

  return (
    <div className="space-y-5">
      {infoErr && <Notice kind="error">{infoErr}</Notice>}
      {!info ? (
        !infoErr && <Spinner />
      ) : (
        <div className="space-y-2">
          <InfoGrid info={info} />
          <button className="btn-secondary" onClick={loadInfo} disabled={loadingInfo}>
            {loadingInfo ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />} Bilgileri Yenile
          </button>
        </div>
      )}

      <div className="flex flex-wrap gap-2 items-end">
        <button className="btn-primary" onClick={runAll} disabled={running || !defs.length}>
          {running ? <Loader2 size={16} className="animate-spin" /> : <ShieldCheck size={16} />} Tüm Sistemi Kontrol Et
        </button>
        <div className="flex flex-wrap gap-2 items-end">
          <div>
            <label className="label" htmlFor="diag-format">
              Rapor Biçimi
            </label>
            <select id="diag-format" className="input !w-auto" value={format} onChange={(e) => setFormat(e.target.value as 'txt' | 'json')}>
              <option value="txt">Metin (TXT)</option>
              <option value="json">JSON</option>
            </select>
          </div>
          <button className="btn-secondary" onClick={createReport} disabled={reporting || running}>
            {reporting ? <Loader2 size={16} className="animate-spin" /> : <FileText size={16} />} Tanılama Raporu Oluştur
          </button>
        </div>
      </div>
      <p className="text-[12.5px] text-muted">
        Kontroller yalnızca okuma yapar; hiçbir kayıt değiştirilmez veya silinmez. Tanılama raporunda öğrenci bilgileri, şifreler, oturum bilgileri ve veritabanı içeriği
        yer almaz.
      </p>

      {done && (
        <div className="border border-line rounded p-4 bg-card flex flex-wrap items-center justify-between gap-3" data-testid="genel-durum">
          <div>
            <div className="text-[12px] text-muted">Genel Durum</div>
            <HealthIndicator state={overall} large />
          </div>
          <div className="text-[13px] text-muted">
            {list.filter((r) => r.status === 'ok').length} sağlıklı · {list.filter((r) => r.status === 'warning').length} uyarı · {list.filter((r) => r.status === 'error').length} hata
            <br />
            Kontrol zamanı: {dt(finishedAt)}
          </div>
        </div>
      )}

      {defs.length > 0 &&
        groups.map(([title, desc, cat]) => {
          const items = defs.filter((d) => d.category === cat);
          return (
            <div key={cat} className="border border-line rounded bg-card" data-grup={cat}>
              <div className="px-4 pt-3 pb-2 border-b border-line">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="font-semibold text-[14.5px]">{title}</h3>
                  {done && (
                    <span className="text-[12.5px] text-muted">
                      {count(cat, 'error')} hata · {count(cat, 'warning')} uyarı
                    </span>
                  )}
                </div>
                <p className="text-[12.5px] text-muted">{desc}</p>
              </div>
              <ul className="px-4">
                {items.map((d) => (
                  <ResultRow key={d.id} def={d} state={states[d.id] || 'idle'} result={results[d.id]} />
                ))}
              </ul>
            </div>
          );
        })}
    </div>
  );
}
