import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Loader2, Send } from 'lucide-react';
import { api, ApiError } from '../services/api';
import type { MailBackupStatus } from '../types';
import { PasswordInput } from './PasswordInput';
import { Notice, Spinner } from './ui';

type Form = { fromAddress: string; toAddress: string; adminPassword: string; mailPassword: string };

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
  const resultRef = useRef<HTMLDivElement>(null);

  // Küçük ekranda düğmenin altındaki sonuç görünür alana getirilir
  useEffect(() => {
    if (result) resultRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [result]);

  const load = async () => {
    const s = await api.get<MailBackupStatus>('/api/backup/mail');
    setStatus(s);
    return s;
  };
  useEffect(() => {
    load()
      .then((s) => setForm((f) => ({ ...f, fromAddress: s.fromAddress, toAddress: s.toAddress })))
      .catch((e) => setResult({ ok: false, text: (e as Error).message }));
  }, []);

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

  /** Önceki sürümde açılmış otomatik gönderim yalnızca kapatılabilir */
  const stopAutomatic = async () => {
    try {
      const { host, port, security, username, fromAddress, toAddress } = status;
      const r = await api.put<{ status: MailBackupStatus }>('/api/backup/mail', { host, port, security, username, fromAddress, toAddress, frequencyDays: 0 });
      setStatus(r.status);
      setResult({ ok: true, text: 'Otomatik gönderim kapatıldı.' });
    } catch (e) {
      setResult({ ok: false, text: (e as Error).message });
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

      {status.frequencyDays > 0 && (
        <p className="text-13 text-muted">
          {status.frequencyDays === 1 ? 'Günlük' : 'Haftalık'} otomatik gönderim açık.{' '}
          <button type="button" className="font-medium text-info hover:underline" onClick={stopAutomatic}>
            Kapat
          </button>
        </p>
      )}
    </form>
  );
}
