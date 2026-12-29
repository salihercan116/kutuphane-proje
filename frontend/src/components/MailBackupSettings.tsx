import { useCallback, useEffect, useState } from 'react';
import { Loader2, Mail, Save } from 'lucide-react';
import { api } from '../services/api';
import { fmtDateTime } from '../services/format';
import type { MailBackupStatus } from '../types';
import { PasswordInput } from './PasswordInput';
import { useToast } from './Toast';
import { Notice, Spinner } from './ui';

/** Güvenlik türünün alışılmış bağlantı noktası; tür değişince alan buna göre dolar */
const DEFAULT_PORT = { starttls: '587', tls: '465' } as const;

const EMPTY_FORM = { host: '', port: '587', security: 'starttls' as 'starttls' | 'tls', username: '', password: '', fromAddress: '', toAddress: '', frequencyDays: '0' };
type Form = typeof EMPTY_FORM;

const toForm = (s: MailBackupStatus): Form => ({
  host: s.host,
  port: String(s.port),
  security: s.security,
  username: s.username,
  password: '',
  fromAddress: s.fromAddress,
  toAddress: s.toAddress,
  frequencyDays: String(s.frequencyDays),
});

/** Ayarlar > E-Postaya Yedek Gönder (yalnızca yönetici). onSent: yeni yedek listede görünsün diye çağrılır. */
export function MailBackupSettings({ onSent }: { onSent: () => void }) {
  const [status, setStatus] = useState<MailBackupStatus | null>(null);
  const [form, setForm] = useState<Form>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [loadError, setLoadError] = useState('');
  const toast = useToast();

  const load = useCallback(async (fillForm: boolean) => {
    const s = await api.get<MailBackupStatus>('/api/backup/mail');
    setStatus(s);
    if (fillForm) setForm(toForm(s));
  }, []);
  useEffect(() => {
    load(true).catch((e) => setLoadError((e as Error).message));
  }, [load]);

  if (loadError) return <Notice kind="error">{loadError}</Notice>;
  if (!status) return <Spinner />;

  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));
  const dirty = JSON.stringify(form) !== JSON.stringify(toForm(status));

  const save = async () => {
    setResult(null);
    setSaving(true);
    try {
      const { password, ...rest } = form;
      const r = await api.put<{ status: MailBackupStatus; message: string }>('/api/backup/mail', {
        ...rest,
        port: Number(form.port),
        frequencyDays: Number(form.frequencyDays),
        // Kullanıcı adı gönderen adresiyle aynıysa ayrıca yazılması gerekmez
        username: form.username.trim() || form.fromAddress.trim(),
        ...(password ? { password } : {}),
      });
      setStatus(r.status);
      setForm(toForm(r.status));
      toast.success(r.message);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const send = async () => {
    setResult(null);
    setSending(true);
    try {
      const r = await api.post<{ message: string }>('/api/backup/mail/send');
      setResult({ ok: true, text: r.message });
      toast.success(r.message);
    } catch (e) {
      setResult({ ok: false, text: (e as Error).message });
      toast.error((e as Error).message);
    } finally {
      setSending(false);
      load(false).catch(() => undefined);
      // E-posta gönderilemese bile yedek bilgisayara kaydedilmiş olabilir
      onSent();
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="label" htmlFor="m-from">Gönderen E-Posta Adresi</label>
          <input id="m-from" className="input" value={form.fromAddress} onChange={(e) => set({ fromAddress: e.target.value })} placeholder="Ör. kutuphane@gmail.com" autoComplete="off" />
        </div>
        <div>
          <label className="label" htmlFor="m-to">Yedeğin Gönderileceği Adres</label>
          <input id="m-to" className="input" value={form.toAddress} onChange={(e) => set({ toAddress: e.target.value })} autoComplete="off" />
        </div>
        <div>
          <label className="label" htmlFor="m-host">E-Posta Sunucusu (SMTP)</label>
          <input id="m-host" className="input" value={form.host} onChange={(e) => set({ host: e.target.value })} placeholder="Ör. smtp.gmail.com" autoComplete="off" spellCheck={false} />
        </div>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(calc(110px*var(--genislik)),1fr))] gap-3">
          <div>
            <label className="label" htmlFor="m-sec">Güvenlik</label>
            <select
              id="m-sec"
              className="input"
              value={form.security}
              onChange={(e) => {
                const security = e.target.value as Form['security'];
                set({ security, port: DEFAULT_PORT[security] });
              }}
            >
              <option value="starttls">STARTTLS</option>
              <option value="tls">SSL/TLS</option>
            </select>
          </div>
          <div>
            <label className="label" htmlFor="m-port">Port</label>
            <input id="m-port" type="number" min={1} max={65535} className="input" value={form.port} onChange={(e) => set({ port: e.target.value })} />
          </div>
        </div>
        <div>
          <label className="label" htmlFor="m-user">Kullanıcı Adı</label>
          <input id="m-user" className="input" value={form.username} onChange={(e) => set({ username: e.target.value })} placeholder="Boşsa gönderen adresi kullanılır" autoComplete="off" />
        </div>
        <div>
          <label className="label" htmlFor="m-pass">E-Posta Şifresi</label>
          <PasswordInput
            id="m-pass"
            value={form.password}
            onChange={(e) => set({ password: e.target.value })}
            placeholder={status.hasPassword ? 'Kayıtlı (değiştirmek için yazın)' : ''}
            autoComplete="new-password"
          />
        </div>
      </div>
      <p className="text-12 text-muted">
        Gmail gibi servislerde hesabın normal şifresi yerine hesap ayarlarından oluşturulan "uygulama şifresi" kullanılır. Şifre bu bilgisayarda şifreli saklanır,
        ekranda gösterilmez ve yedeklere okunabilir biçimde girmez.
      </p>
      <div className="max-w-xs">
        <label className="label" htmlFor="m-freq">Otomatik E-Posta Yedeği</label>
        <select id="m-freq" className="input" value={form.frequencyDays} onChange={(e) => set({ frequencyDays: e.target.value })}>
          <option value="0">Kapalı</option>
          <option value="1">Günlük</option>
          <option value="7">Haftalık</option>
        </select>
        <p className="text-12 text-muted mt-1">Uygulama açıkken, günü geldiğinde kendiliğinden gönderilir.</p>
      </div>

      {status.passwordLost && <Notice kind="warning">Kayıtlı e-posta şifresi bu bilgisayarda okunamıyor. Şifreyi yeniden girip kaydedin.</Notice>}
      <Notice kind="info">Yedek dosyası ödünç alan öğrencilerin ad, soyad ve okul numaralarını içerir. Yalnızca yetkili bir kişinin adresini yazın.</Notice>

      <div className="flex flex-wrap gap-2">
        <button className="btn-secondary" onClick={save} disabled={saving || sending || !dirty}>
          {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} E-Posta Ayarlarını Kaydet
        </button>
        <button
          className="btn-primary"
          onClick={send}
          disabled={sending || saving || dirty || !status.configured}
          title={dirty || !status.configured ? 'Önce e-posta ayarlarını kaydedin' : undefined}
        >
          {sending ? <Loader2 size={16} className="animate-spin" /> : <Mail size={16} />} {sending ? 'Yedekleniyor ve gönderiliyor...' : 'Şimdi Yedekle ve Maile Gönder'}
        </button>
      </div>
      {result && <Notice kind={result.ok ? 'success' : 'error'}>{result.text}</Notice>}
      {!result && status.lastError && (
        <Notice kind="error">
          Son gönderim başarısız oldu ({fmtDateTime(status.lastErrorAt)}): {status.lastError}
        </Notice>
      )}
      <p className="text-13 text-muted">Son başarılı gönderim: {status.lastSentAt ? fmtDateTime(status.lastSentAt) : 'Henüz gönderilmedi'}</p>
    </div>
  );
}
