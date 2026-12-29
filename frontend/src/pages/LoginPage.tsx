import { useState, type FormEvent } from 'react';
import { Loader2, LogIn, ShieldCheck } from 'lucide-react';
import { useAuth } from '../components/AuthProvider';
import { AppLogo } from '../components/AppLogo';
import { Notice } from '../components/ui';
import { ThemeToggle } from '../components/ThemeToggle';
import { PasswordInput } from '../components/PasswordInput';

export default function LoginPage() {
  const { info, login, setup } = useAuth();
  const needsSetup = info?.needsSetup;
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [schoolName, setSchoolName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (needsSetup && password !== password2) {
      setError('Şifreler birbiriyle eşleşmiyor.');
      return;
    }
    setBusy(true);
    try {
      if (needsSetup) await setup({ schoolName, username, password });
      else await login(username, password);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative min-h-full bg-subtle flex items-center justify-center p-4 pt-16 sm:pt-4">
      <div className="absolute top-4 right-4">
        <ThemeToggle />
      </div>
      <div className="w-full max-w-[calc(440px*var(--genislik))] bg-card border border-line rounded shadow-soft">
        <div className="px-8 pt-8 pb-6 text-center border-b border-line">
          <AppLogo src={info?.schoolLogo} className="mx-auto h-24 w-24 mb-4" alt="Uygulama logosu" />
          <div className="text-17 font-semibold">{info?.schoolName || 'Okul Adı'}</div>
          <div className="text-13.5 text-muted mt-1">Kütüphane Yönetim Sistemi</div>
        </div>

        <form onSubmit={submit} className="px-8 py-7 space-y-4" noValidate>
          {needsSetup && (
            <Notice kind="info">
              <div className="flex gap-2">
                <ShieldCheck size={18} className="shrink-0 mt-0.5" />
                <span>
                  <b>İlk kurulum.</b> Lütfen okul adını girin ve yönetici hesabını oluşturun. Bu ekran yalnızca bir kez gösterilir.
                </span>
              </div>
            </Notice>
          )}
          {needsSetup && (
            <div>
              <label className="label" htmlFor="schoolName">Okul Adı</label>
              <input id="schoolName" className="input" value={schoolName} onChange={(e) => setSchoolName(e.target.value)} required />
            </div>
          )}
          <div>
            <label className="label" htmlFor="username">Kullanıcı Adı</label>
            <input id="username" className="input" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} autoFocus required />
          </div>
          <div>
            <label className="label" htmlFor="password">Şifre</label>
            <PasswordInput
              id="password"
              autoComplete={needsSetup ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            {needsSetup && <p className="text-12 text-muted mt-1">En az 8 karakter, en az bir harf ve bir rakam.</p>}
          </div>
          {needsSetup && (
            <div>
              <label className="label" htmlFor="password2">Şifre (Tekrar)</label>
              <PasswordInput id="password2" autoComplete="new-password" value={password2} onChange={(e) => setPassword2(e.target.value)} required />
            </div>
          )}
          {error && <Notice kind="error">{error}</Notice>}
          <button type="submit" className="btn-primary w-full min-h-11" disabled={busy}>
            {busy ? <Loader2 size={18} className="animate-spin" /> : <LogIn size={18} />}
            {needsSetup ? 'Yönetici Hesabını Oluştur' : 'Giriş Yap'}
          </button>
        </form>
        <div className="px-8 py-3 border-t border-line text-center text-12 text-muted">
          Bu sistem yalnızca yetkili okul personeli tarafından kullanılabilir.
        </div>
      </div>
    </div>
  );
}
