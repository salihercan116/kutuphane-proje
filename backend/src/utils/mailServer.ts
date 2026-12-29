import dns from 'dns/promises';
import { config } from '../config';
import { canConnect, MailError, type SmtpServer } from './smtp';

/**
 * Gönderen adresin uzantısından e-posta sunucusunu bulur; kullanıcıya teknik ayar sorulmaz.
 * Bilinmeyen uzantılarda (ör. okulun kendi adresi) alan adının posta kaydına bakılır, oradan da
 * anlaşılmazsa alışılmış sunucu adları denenir.
 */
export type MailHost = Pick<SmtpServer, 'host' | 'port' | 'security'>;

const GOOGLE: MailHost = { host: 'smtp.gmail.com', port: 587, security: 'starttls' };
const YANDEX: MailHost = { host: 'smtp.yandex.com', port: 465, security: 'tls' };
const MICROSOFT_365: MailHost = { host: 'smtp.office365.com', port: 587, security: 'starttls' };
const YAHOO: MailHost = { host: 'smtp.mail.yahoo.com', port: 465, security: 'tls' };
const ICLOUD: MailHost = { host: 'smtp.mail.me.com', port: 587, security: 'starttls' };

const domainOf = (address: string) => address.split('@')[1].toLowerCase();

/** Microsoft bu kişisel adreslerde şifreyle göndermeyi kapattı (yalnızca OAuth); şifre sormanın yararı yok */
export const isPersonalMicrosoft = (address: string) => /^(outlook|hotmail|live|msn|windowslive)\.[a-z.]+$/.test(domainOf(address));

export function knownMailHost(address: string): MailHost | null {
  if (config.mailServer) return config.mailServer;
  const d = domainOf(address);
  if (/^(gmail|googlemail)\.com$/.test(d)) return GOOGLE;
  if (/^(yandex\.[a-z.]+|ya\.ru)$/.test(d)) return YANDEX;
  if (/^(yahoo\.[a-z.]+|ymail\.com)$/.test(d)) return YAHOO;
  if (/^(icloud|me|mac)\.com$/.test(d)) return ICLOUD;
  return null;
}

/** Alan adının postasını yürüten hizmet (ör. Google Workspace kullanan okul) */
export function hostFromMx(exchanges: string[]): MailHost | null {
  const has = (suffix: string) => exchanges.some((e) => `.${e.toLowerCase().replace(/\.$/, '')}`.endsWith(`.${suffix}`));
  if (has('google.com') || has('googlemail.com')) return GOOGLE;
  if (has('yandex.net') || has('yandex.ru') || has('yandex.com')) return YANDEX;
  if (has('protection.outlook.com') || has('mx.microsoft')) return MICROSOFT_365;
  return null;
}

export async function findMailHost(address: string): Promise<MailHost> {
  const known = knownMailHost(address);
  if (known) return known;
  const domain = domainOf(address);
  const mx = await dns.resolveMx(domain).catch(() => []);
  const byMx = hostFromMx(mx.map((r) => r.exchange));
  if (byMx) return byMx;
  const guesses: MailHost[] = ['smtp', 'mail'].flatMap((name) => [
    { host: `${name}.${domain}`, port: 465, security: 'tls' as const },
    { host: `${name}.${domain}`, port: 587, security: 'starttls' as const },
  ]);
  const works = await Promise.all(guesses.map(canConnect));
  const found = guesses.find((_, i) => works[i]);
  if (!found) throw new MailError('Gönderen adresin e-posta hizmeti bulunamadı; adresi kontrol edin veya bir Gmail adresi kullanın.');
  return found;
}

/** Uygulama şifresinin biçimi hizmete göre değişir */
export const providerOf = (host: string) => (host === GOOGLE.host ? 'google' : host === YANDEX.host ? 'yandex' : 'other');

/** Google ve Yandex uygulama şifresini dörderli gruplar hâlinde gösterir; yapıştırılan boşluklar atılır */
export const cleanAppPassword = (host: string, password: string) =>
  providerOf(host) !== 'other' || /^\s*[a-z]{4}(\s+[a-z]{4}){3}\s*$/i.test(password) ? password.replace(/\s+/g, '') : password;
