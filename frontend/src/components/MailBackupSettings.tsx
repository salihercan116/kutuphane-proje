import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Loader2, Send } from 'lucide-react';
import { api, ApiError } from '../services/api';
import { fmtDateTime } from '../services/format';
import type { MailBackupStatus } from '../types';
import { PasswordInput } from './PasswordInput';
import { Switch } from './Switch';
import { useToast } from './Toast';
import { Notice, Spinner } from './ui';

type Form = { fromAddress: string; toAddress: string; adminPassword: string; mailPassword: string };

const PERIODS = [
  { days: 1, label: 'Her gün' },
  { days: 7, label: 'Haftada bir' },
  { days: 30, label: 'Ayda bir' },
];
const HOURS = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}:00`);

const EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;

function Field({ id, label, error, children }: { id: string; label: string; error?: string; children: ReactNode }) {
  return (
    <div>
      <label className="label" htmlFor={id}>
        {label}
      </label>
      {children}
      {error && (
        <p id={`${id}-hata`} role="alert" className="text-13 text-danger font-medium mt-1.5">
          {error}
        </p>
      )}
    </div>
  );
}

/** Ayarlar > E-Posta Yedeği (yalnızca yönetici). onSent: yeni yedek listede görünsün diye çağrılır. */
export function MailBackupSettings({ onSent }: { onSent: () => void }) {
  const [status, setStatus] = useState<MailBackupStatus | null>(null);
  const [form, setForm] = useState<Form>({ fromAddress: '', toAddress: '', adminPassword: '', mailPassword: '' });
  const [errors, setErrors] = useState<Partial<Form>>({});
  const [mailPasswordWrong, setMailPasswordWrong] = useState(false);
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  /** Anahtar kapalıyken seçilen periyot; açılınca kullanılır */
  const [period, setPeriod] = useState(1);
  const [savingAuto, setSavingAuto] = useState(false);
  const toast = useToast();
  const resultRef = useRef<HTMLDivElement>(null);

  // Küçük ekranda düğmenin altındaki sonuç görünür alana getirilir
  useEffect(() => {
    if (result) resultRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [result]);

  const load = async () => {
    const s = await api.get<MailBackupStatus>('/api/backup/mail');
    setStatus(s);
    if (s.frequencyDays) setPeriod(s.frequencyDays);
    return s;
  };
  useEffect(() => {
    load()
      .then((s) => setForm((f) => ({ ...f, fromAddress: s.fromAddress, toAddress: s.toAddress })))
      .catch((e) => setResult({ ok: false, text: (e as Error).message }));
  }, []);

  // Ekran açıkken giden otomatik yedek durum satırında görünsün
  const automatic = !!status?.frequencyDays;
  useEffect(() => {
    if (!automatic) return;
    const t = setInterval(() => load().catch(() => undefined), 60_000);
    return () => clearInterval(t);
  }, [automatic]);

  if (!status) return result ? <Notice kind="error">{result.text}</Notice> : <Spinner />;

  const field = (key: keyof Form) => ({
    id: `m-${key}`,
    className: 'input',
    value: form[key],
    disabled: sending,
    'aria-invalid': errors[key] ? true : undefined,
    'aria-describedby': errors[key] ? `m-${key}-hata` : undefined,
    onChange: (e: { target: { value: string } }) => {
      setForm({ ...form, [key]: e.target.value });
      setErrors({ ...errors, [key]: undefined });
      if (key === 'mailPassword' || key === 'fromAddress') setMailPasswordWrong(false);
    },
  });

  const send = async () => {
    const { mailPassword, ...rest } = form;
    const body = { ...rest, fromAddress: form.fromAddress.trim(), toAddress: form.toAddress.trim() };
    setSending(true);
    setResult(null);
    try {
      const r = await api.post<{ message: string }>('/api/backup/mail/send', mailPassword.trim() ? { ...body, mailPassword } : body);
      setForm({ ...body, adminPassword: '', mailPassword: '' });
      setResult({ ok: true, text: r.message });
    } catch (e) {
      const err = e as ApiError;
      setResult({ ok: false, text: err.message });
      // Uygulama şifresi eksik veya reddedildi: kutu da işaretlenir
      if ((err.details as { code?: string } | undefined)?.code === 'MAIL_PASSWORD') setMailPasswordWrong(true);
    } finally {
      setSending(false);
      load().catch(() => undefined);
      onSent();
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const found: Partial<Form> = {};
    if (!EMAIL.test(form.fromAddress.trim())) found.fromAddress = 'Geçerli bir e-posta adresi yazın.';
    if (!EMAIL.test(form.toAddress.trim())) found.toAddress = 'Geçerli bir e-posta adresi yazın.';
    if (!form.adminPassword) found.adminPassword = 'Yönetici şifresini yazın.';
    setErrors(found);
    if (!Object.keys(found).length) send();
  };

  /** Anahtar, periyot ve saat değişince hemen kaydedilir */
  const saveAuto = async (frequencyDays: number, autoTime: string) => {
    setSavingAuto(true);
    try {
      const r = await api.put<{ status: MailBackupStatus; message: string }>('/api/backup/mail/auto', { frequencyDays, autoTime });
      setStatus(r.status);
      toast.success(r.message);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSavingAuto(false);
    }
  };

  // Şifre sunucuda şifreli durur, ekrana gelmez; yalnızca kayıtlı olduğu yazılır
  const passwordSaved = status.hasPassword && status.fromAddress.toLowerCase() === form.fromAddress.trim().toLowerCase();

  return (
    <form onSubmit={submit} noValidate className="space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <Field id="m-fromAddress" label="Gönderen E-Posta Adresi" error={errors.fromAddress}>
          <input {...field('fromAddress')} type="email" placeholder="ornek@gmail.com" autoComplete="off" />
        </Field>
        <Field id="m-toAddress" label="Gönderilecek E-Posta Adresi" error={errors.toAddress}>
          <input {...field('toAddress')} type="email" placeholder="yedek@gmail.com" autoComplete="off" />
        </Field>
      </div>
      <Field id="m-adminPassword" label="Yönetici Hesabının Şifresi" error={errors.adminPassword}>
        <PasswordInput {...field('adminPassword')} placeholder="Bu programa girerken yazdığınız şifre" autoComplete="new-password" />
      </Field>

      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <button type="submit" className="btn-primary" disabled={sending}>
          {sending ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />} {sending ? 'Gönderiliyor...' : 'Yedek Al ve Gönder'}
        </button>
        <div className="w-56 max-w-full">
          <label className="block text-12 text-muted mb-1" htmlFor="m-mailPassword">
            Uygulama Şifresi (16 hane)
          </label>
          <PasswordInput
            {...field('mailPassword')}
            className={`h-8 text-13 ${mailPasswordWrong ? 'border-danger' : ''}`}
            aria-invalid={mailPasswordWrong || undefined}
            placeholder={passwordSaved ? 'Kayıtlı' : 'abcd efgh ijkl mnop'}
            autoComplete="new-password"
          />
        </div>
      </div>

      <div ref={resultRef} aria-live="polite">
        {result && <Notice kind={result.ok ? 'success' : 'error'}>{result.text}</Notice>}
      </div>

      <div className="border-t border-line pt-5 space-y-2">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <Switch checked={automatic} disabled={savingAuto} onChange={(on) => saveAuto(on ? period : 0, status.autoTime)} label="Otomatik e-posta yedekleme">
            Otomatik e-posta yedekleme
          </Switch>
          <div className="flex items-center gap-2">
            <select
              className="input h-8 w-auto text-13"
              aria-label="Otomatik yedek periyodu"
              value={period}
              disabled={!automatic || savingAuto}
              onChange={(e) => {
                setPeriod(Number(e.target.value));
                saveAuto(Number(e.target.value), status.autoTime);
              }}
            >
              {PERIODS.map((p) => (
                <option key={p.days} value={p.days}>
                  {p.label}
                </option>
              ))}
            </select>
            <select
              className="input h-8 w-auto text-13"
              aria-label="Otomatik yedek saati"
              value={status.autoTime}
              disabled={!automatic || savingAuto}
              onChange={(e) => saveAuto(period, e.target.value)}
            >
              {(HOURS.includes(status.autoTime) ? HOURS : [status.autoTime, ...HOURS]).map((h) => (
                <option key={h}>{h}</option>
              ))}
            </select>
          </div>
        </div>
        <p className="text-12 text-muted" data-testid="otomatik-durum">
          Son otomatik yedek: {status.lastAutoSentAt ? fmtDateTime(status.lastAutoSentAt) : 'Henüz gönderilmedi'}
          {status.autoError && <span className="text-danger"> · Son deneme başarısız ({status.autoError})</span>}
        </p>
      </div>
    </form>
  );
}
