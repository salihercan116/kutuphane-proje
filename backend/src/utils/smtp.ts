import crypto from 'crypto';
import net from 'net';
import tls from 'tls';

/**
 * Tek ekli e-posta gönderen küçük SMTP istemcisi (ek paket gerektirmez).
 * Bağlantı her zaman şifrelidir: ya baştan TLS (465) ya da STARTTLS (587). Sunucu STARTTLS sunmuyorsa
 * şifre açık gönderilmez, işlem durdurulur. Hata metinlerinde şifre ve oturum verisi yer almaz.
 */
export type SmtpServer = { host: string; port: number; security: 'tls' | 'starttls'; username: string; password: string };
export type Mail = { from: string; to: string; subject: string; text: string; attachment: { name: string; type: string; content: Buffer } };

/** Kullanıcıya gösterilebilecek açıklaması olan gönderim hatası */
export class MailError extends Error {
  /** passwordRejected: e-posta hesabının şifresi yeniden istenmeli */
  constructor(message: string, readonly passwordRejected = false, readonly reason = passwordRejected ? 'uygulama şifresi geçersiz' : 'e-posta sunucusu kabul etmedi') {
    super(message);
  }
}

const IDLE_MS = Number(process.env.SMTP_TIMEOUT_MS) || 60_000;

type Reply = { code: number; lines: string[] };

/** Sunucu yanıtlarını satır satır okur; bağlantı koparsa veya zaman aşımı olursa bekleyen okuma hata alır */
class Connection {
  private buffer = '';
  private lines: string[] = [];
  private waiting: { resolve: (r: Reply) => void; reject: (e: Error) => void } | null = null;
  private failure: Error | null = null;

  constructor(public socket: net.Socket) {
    this.attach(socket);
  }

  private attach(socket: net.Socket) {
    this.socket = socket;
    socket.setTimeout(IDLE_MS);
    socket.on('data', (d) => this.onData(d.toString('utf8')));
    socket.on('timeout', () => this.fail(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })));
    socket.on('error', (e) => this.fail(e));
    socket.on('close', () => this.fail(Object.assign(new Error('closed'), { code: 'ECONNRESET' })));
  }

  private onData(text: string) {
    this.buffer += text;
    const parts = this.buffer.split('\n');
    this.buffer = parts.pop() ?? '';
    this.lines.push(...parts.map((l) => l.replace(/\r$/, '')));
    this.flush();
  }

  private fail(e: Error) {
    this.failure ??= e;
    this.flush();
  }

  /** "250-..." devam satırı, "250 ..." yanıtın son satırıdır */
  private flush() {
    if (!this.waiting) return;
    const end = this.lines.findIndex((l) => /^\d{3}(?: |$)/.test(l));
    if (end >= 0) {
      const lines = this.lines.splice(0, end + 1);
      const { resolve } = this.waiting;
      this.waiting = null;
      resolve({ code: Number(lines[end].slice(0, 3)), lines: lines.map((l) => l.slice(4)) });
    } else if (this.failure) {
      const { reject } = this.waiting;
      this.waiting = null;
      reject(this.failure);
    }
  }

  read(): Promise<Reply> {
    return new Promise((resolve, reject) => {
      this.waiting = { resolve, reject };
      this.flush();
    });
  }

  send(line: string): Promise<Reply> {
    this.socket.write(line + '\r\n');
    return this.read();
  }

  /** STARTTLS: aynı bağlantı şifreli hale getirilir; öncesinde gelen veri kullanılmaz */
  async upgrade(host: string) {
    const plain = this.socket;
    plain.removeAllListeners();
    this.buffer = '';
    this.lines = [];
    const secure = tls.connect({ socket: plain, ...tlsOptions(host) });
    await connected(secure, 'secureConnect');
    this.attach(secure);
  }
}

const tlsOptions = (host: string): tls.ConnectionOptions => ({ minVersion: 'TLSv1.2', ...(net.isIP(host) ? { host } : { servername: host }) });

function connected(socket: net.Socket, event: 'connect' | 'secureConnect'): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (e: Error) => reject(e);
    const onTimeout = () => {
      socket.destroy();
      reject(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }));
    };
    socket.setTimeout(Math.min(IDLE_MS, 20_000));
    socket.once('error', onError);
    socket.once('timeout', onTimeout);
    socket.once(event, () => {
      socket.removeListener('error', onError);
      socket.removeListener('timeout', onTimeout);
      resolve();
    });
  });
}

const INSECURE = 'E-posta sunucusuyla güvenli bağlantı kurulamadı.';

/** Oturum açma reddi: sağlayıcıların bilinen yanıtları kullanıcının yapacağı işe çevrilir */
function authRejected(r: Reply): MailError {
  const text = r.lines.join(' ');
  // Outlook.com: "535 5.7.139 Authentication unsuccessful, basic authentication is disabled"
  if (/5\.7\.139|basic authentication is disabled|SmtpClientAuthentication is disabled/i.test(text)) {
    return new MailError('Microsoft bu adresten göndermeye izin vermiyor; gönderen olarak Gmail veya Yandex adresi yazın.');
  }
  // Gmail: "534 5.7.9 Application-specific password required"
  if (r.code === 534 || /application-specific password/i.test(text)) {
    return new MailError('Normal e-posta şifresi kabul edilmiyor, uygulama şifresini girin.', true);
  }
  if (r.code === 535) return new MailError('Gönderen adresin şifresi hatalı, lütfen uygulama şifresini kontrol edin.', true);
  if (r.code >= 400 && r.code < 500) return new MailError('E-posta sunucusu şu anda oturum açmaya izin vermiyor, biraz sonra yeniden deneyin.');
  return rejected('oturum açmayı', r);
}

function describe(e: unknown): MailError {
  if (e instanceof MailError) return e;
  const code = (e as NodeJS.ErrnoException)?.code ?? '';
  if (['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH', 'ECONNRESET', 'EPIPE'].includes(code)) {
    const offline = ['ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH'].includes(code);
    return new MailError('E-posta sunucusuna ulaşılamadı, internet bağlantınızı kontrol edin.', false, offline ? 'internet bağlantısı yok' : 'e-posta sunucusuna ulaşılamadı');
  }
  if (/CERT|SELF_SIGNED|ISSUER|ALTNAME/.test(code)) return new MailError('E-posta sunucusunun güvenlik sertifikası doğrulanamadı.');
  if (/SSL|TLS/.test(code)) return new MailError(INSECURE);
  return new MailError('E-posta gönderilirken beklenmeyen bir hata oluştu.');
}

function rejected(step: string, r: Reply): MailError {
  if (r.code === 552 || /size|too large/i.test(r.lines.join(' '))) return new MailError('Yedek dosyası e-posta sunucusunun kabul ettiği boyuttan büyük.', false, 'yedek dosyası çok büyük');
  return new MailError(`E-posta sunucusu ${step} kabul etmedi (kod ${r.code}).`);
}

const expect = async (reply: Promise<Reply>, code: number, step: string) => {
  const r = await reply;
  if (r.code !== code) throw rejected(step, r);
  return r;
};

/** Şifreli bağlantıyı kurup işi yapar; sonuç ne olursa olsun bağlantı kapatılır */
async function session<T>(server: Pick<SmtpServer, 'host' | 'port' | 'security'>, work: (c: Connection, hello: Reply) => Promise<T>): Promise<T> {
  let conn: Connection | null = null;
  let socket: net.Socket | null = null;
  try {
    const { host, port } = server;
    socket = server.security === 'tls' ? tls.connect({ port, ...tlsOptions(host), host }) : net.connect({ host, port });
    await connected(socket, server.security === 'tls' ? 'secureConnect' : 'connect');
    const c = (conn = new Connection(socket));
    await expect(c.read(), 220, 'bağlantıyı');
    let hello = await expect(c.send('EHLO [127.0.0.1]'), 250, 'bağlantıyı');
    if (server.security === 'starttls') {
      if (!hello.lines.some((l) => /^STARTTLS$/i.test(l.trim()))) throw new MailError(INSECURE);
      await expect(c.send('STARTTLS'), 220, 'güvenli bağlantıyı');
      await c.upgrade(host);
      hello = await expect(c.send('EHLO [127.0.0.1]'), 250, 'bağlantıyı');
    }
    return await work(c, hello);
  } catch (e) {
    throw describe(e);
  } finally {
    const s = conn?.socket ?? socket;
    s?.on('error', () => undefined);
    s?.end();
    setTimeout(() => s?.destroy(), 2000).unref();
  }
}

async function login(c: Connection, hello: Reply, { username, password }: SmtpServer) {
  const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');
  const methods = /^AUTH[ =](.*)$/im.exec(hello.lines.join('\n'))?.[1].toUpperCase() ?? '';
  let auth: Reply;
  if (/\bPLAIN\b/.test(methods)) auth = await c.send(`AUTH PLAIN ${b64(`\0${username}\0${password}`)}`);
  else {
    auth = await c.send('AUTH LOGIN');
    if (auth.code === 334) auth = await c.send(b64(username));
    if (auth.code === 334) auth = await c.send(b64(password));
  }
  if (auth.code !== 235) throw authRejected(auth);
}

/** Sunucu var mı ve şifreli bağlantı sunuyor mu? Şifre gönderilmez. */
export const canConnect = (server: Pick<SmtpServer, 'host' | 'port' | 'security'>) => session(server, async () => true).catch(() => false);

/** İleti göndermeden e-posta hesabının şifresini dener */
export const checkLogin = (server: SmtpServer) => session(server, (c, hello) => login(c, hello, server));

export const sendMail = (server: SmtpServer, mail: Mail) =>
  session(server, async (c, hello) => {
    const message = buildMessage(mail);
    const limit = Number(/^SIZE\s+(\d+)/im.exec(hello.lines.join('\n'))?.[1] ?? 0);
    if (limit && message.length > limit) {
      throw new MailError(`Yedek dosyası e-posta sunucusunun kabul ettiği boyuttan büyük (en fazla ${Math.floor(limit / 1024 / 1024)} MB).`, false, 'yedek dosyası çok büyük');
    }
    await login(c, hello, server);
    await expect(c.send(`MAIL FROM:<${mail.from}>`), 250, 'gönderici adresini');
    await expect(c.send(`RCPT TO:<${mail.to}>`), 250, 'alıcı adresini');
    await expect(c.send('DATA'), 354, 'iletiyi');
    c.socket.write(message);
    await expect(c.send('\r\n.'), 250, 'iletiyi');
    // İleti kabul edildi; vedalaşma yanıtı beklenmez
    c.socket.write('QUIT\r\n');
  });

/** Türkçe karakterli başlık (RFC 2047); 75 karakter sınırı için parçalara bölünür */
function encodeHeader(text: string): string {
  const words: string[] = [];
  let part = '';
  for (const ch of text.replace(/[\r\n]+/g, ' ')) {
    if (Buffer.byteLength(part + ch) > 45) {
      words.push(part);
      part = '';
    }
    part += ch;
  }
  if (part) words.push(part);
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w, 'utf8').toString('base64')}?=`).join('\r\n ');
}

const base64Lines = (content: Buffer) => content.toString('base64').replace(/.{76}(?=.)/g, '$&\r\n');

function buildMessage({ from, to, subject, text, attachment }: Mail): Buffer {
  const boundary = `kys-${crypto.randomBytes(12).toString('hex')}`;
  return Buffer.from(
    [
      `From: <${from}>`,
      `To: <${to}>`,
      `Subject: ${encodeHeader(subject)}`,
      `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
      `Message-ID: <${crypto.randomUUID()}@${from.split('@')[1]}>`,
      'MIME-Version: 1.0',
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset=utf-8',
      'Content-Transfer-Encoding: base64',
      '',
      base64Lines(Buffer.from(text, 'utf8')),
      `--${boundary}`,
      `Content-Type: ${attachment.type}; name="${attachment.name}"`,
      `Content-Disposition: attachment; filename="${attachment.name}"`,
      'Content-Transfer-Encoding: base64',
      '',
      base64Lines(attachment.content),
      `--${boundary}--`,
    ].join('\r\n'),
    'latin1',
  );
}
