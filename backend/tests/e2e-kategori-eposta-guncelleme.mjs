/**
 * Kitap türleri, e-postaya yedekleme ve GitHub güncelleme modülünün uçtan uca testleri.
 * Gerçek sunucuyu geçici klasörlerle başlatır; e-posta sunucusu ve GitHub yerel sahte sunuculardır, dışarıya istek gitmez.
 *
 * Çalıştırma (backend klasöründe, önce "npm run build"):  node tests/e2e-kategori-eposta-guncelleme.mjs [tur] [gecis] [eposta] [sade] [yillik] [guncelleme]
 */
import { execSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import { createRequire } from 'node:module';
import path from 'node:path';
import tls from 'node:tls';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import JSZip from 'jszip';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BACKEND = path.resolve(__dirname, '..');
const VERSION = JSON.parse(fs.readFileSync(path.join(BACKEND, 'package.json'), 'utf8')).version;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kutuphane-test2-'));
const KEY = fs.readFileSync(path.join(__dirname, 'fixtures', 'smtp-test.key'));
const CERT = fs.readFileSync(path.join(__dirname, 'fixtures', 'smtp-test.crt'));
const SMTP_PASSWORD = 'Çok-Gizli-Posta-9281';

let passed = 0;
const failed = [];
async function test(name, fn) {
  try {
    const info = await fn();
    passed++;
    console.log(`GEÇTİ  | ${name}${typeof info === 'string' ? ' — ' + info : ''}`);
  } catch (e) {
    failed.push(name);
    console.log(`KALDI  | ${name} — ${e.message}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 15000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('beklenen olmadı: ' + what);
    await sleep(150);
  }
}

// ---------------------------------------------------------------- Uygulama sunucusu
class App {
  constructor(name, port, extraEnv = {}, cwd = BACKEND) {
    this.dir = path.join(TMP, name);
    this.data = path.join(this.dir, 'data');
    this.backups = path.join(this.dir, 'backups');
    this.db = path.join(this.data, 'kutuphane.db');
    fs.mkdirSync(this.data, { recursive: true });
    fs.mkdirSync(this.backups, { recursive: true });
    this.port = port;
    this.cwd = cwd;
    this.extraEnv = extraEnv;
    this.cookies = {};
  }
  async start(extra = {}) {
    const env = {
      ...process.env,
      DATA_DIR: this.data,
      BACKUP_DIR: this.backups,
      KYS_LOG_DIR: path.join(this.dir, 'logs'),
      PORT: String(this.port),
      HOST: '127.0.0.1',
      OPEN_BROWSER: '0',
      AUTO_BACKUP_DELAY_MS: '3600000',
      NODE_EXTRA_CA_CERTS: path.join(__dirname, 'fixtures', 'smtp-test.crt'),
      SMTP_TIMEOUT_MS: '3000',
      ...this.extraEnv,
      ...extra,
    };
    delete env.DATABASE_URL;
    this.log = '';
    this.proc = spawn(process.execPath, ['dist/index.js'], { cwd: this.cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    this.proc.stdout.on('data', (d) => (this.log += d));
    this.proc.stderr.on('data', (d) => (this.log += d));
    await until(() => fetch(`http://127.0.0.1:${this.port}/api/auth/status`).then((r) => r.ok, () => false), 'sunucu açılışı ' + this.log, 60000);
  }
  async stop() {
    if (!this.proc || this.proc.exitCode !== null) return;
    const gone = new Promise((r) => this.proc.once('exit', r));
    this.proc.kill();
    await gone;
  }
  async call(method, url, body, who = 'admin') {
    const headers = { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' };
    if (this.cookies[who]) headers.Cookie = this.cookies[who];
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`http://127.0.0.1:${this.port}${url}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) this.cookies[who] = set.split(';')[0];
    const json = (res.headers.get('content-type') || '').includes('json');
    return { status: res.status, data: json ? await res.json() : Buffer.from(await res.arrayBuffer()) };
  }
  async setup() {
    const r = await this.call('POST', '/api/auth/setup', { schoolName: 'Çağdaş İlkokulu', username: 'yonetici', password: 'Gizli12345' });
    assert(r.status < 300, 'kurulum: ' + JSON.stringify(r.data));
  }
  /** Yeni tür ekler, numarasını döndürür */
  async type(name) {
    return (await this.call('POST', '/api/types', { name })).data.type.id;
  }
  async staff(username, permissions) {
    const r = await this.call('POST', '/api/staff', { username, password: 'Personel123', permissions });
    assert(r.status === 201, 'personel: ' + JSON.stringify(r.data));
    const l = await this.call('POST', '/api/auth/login', { username, password: 'Personel123' }, username);
    assert(l.status === 200, 'personel girişi');
  }
  sql(fn, readOnly = true) {
    const db = new DatabaseSync(this.db, { readOnly });
    db.exec('PRAGMA busy_timeout = 5000'); // sunucu aynı anda yazıyorsa beklenir
    try {
      return fn(db);
    } finally {
      db.close();
    }
  }
}

// ---------------------------------------------------------------- Sahte e-posta sunucusu
/** behaviour: noStarttls, rejectAuth, rejectTo, size, silent, loginOnly, only (kabul edilen tek şifre) */
function smtpServer(implicitTls) {
  const state = { behaviour: {}, mails: [], connections: 0, plainAuth: 0, auth: null };
  const serve = (socket, secure) => {
    state.connections++;
    let s = socket;
    let encrypted = secure;
    let buf = '';
    let data = null;
    let login = null;
    const b = state.behaviour;
    const say = (t) => s.write(t + '\r\n');
    const accept = () => say(b.only && state.auth[1] !== b.only ? '535 5.7.8 Username and Password not accepted' : '235 ok');
    const onLine = (line) => {
      if (login) {
        login.push(Buffer.from(line, 'base64').toString('utf8'));
        if (login.length === 1) return say('334 UGFzc3dvcmQ6');
        state.auth = login;
        login = null;
        return accept();
      }
      const cmd = line.split(/[ :]/)[0].toUpperCase();
      if (cmd === 'EHLO') {
        const ext = ['test'];
        if (!encrypted && !b.noStarttls) ext.push('STARTTLS');
        if (b.size) ext.push('SIZE ' + b.size);
        if (encrypted) ext.push(b.loginOnly ? 'AUTH LOGIN' : 'AUTH LOGIN PLAIN');
        return say(ext.map((e, i) => `250${i === ext.length - 1 ? ' ' : '-'}${e}`).join('\r\n'));
      }
      if (cmd === 'STARTTLS') {
        say('220 hazır');
        s.removeAllListeners('data');
        const t = new tls.TLSSocket(s, { isServer: true, key: KEY, cert: CERT });
        t.on('error', () => undefined);
        s = t;
        encrypted = true;
        t.on('data', onData);
        return;
      }
      if (cmd === 'AUTH') {
        if (!encrypted) state.plainAuth++;
        if (b.rejectAuth) return say(b.rejectAuth === true ? '535 5.7.8 Username and Password not accepted' : b.rejectAuth);
        if (/^AUTH LOGIN/i.test(line)) {
          login = [];
          return say('334 VXNlcm5hbWU6');
        }
        state.auth = Buffer.from(line.split(' ')[2], 'base64').toString('utf8').split('\0').slice(1);
        return accept();
      }
      if (cmd === 'RCPT' && b.rejectTo) return say('550 yok');
      if (cmd === 'DATA') {
        data = { from: state.from, to: state.to, raw: '' };
        return say('354 gönder');
      }
      if (cmd === 'MAIL') state.from = /<(.*)>/.exec(line)[1];
      if (cmd === 'RCPT') state.to = /<(.*)>/.exec(line)[1];
      if (cmd === 'QUIT') return s.end('221 hoşça kal\r\n');
      say('250 ok');
    };
    const onData = (d) => {
      buf += d.toString('latin1');
      if (data) {
        const end = buf.indexOf('\r\n.\r\n');
        if (end < 0) return;
        data.raw = buf.slice(0, end);
        buf = buf.slice(end + 5);
        state.mails.push(data);
        data = null;
        return say('250 alındı');
      }
      let i;
      while (!data && (i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        onLine(line);
      }
    };
    s.on('error', () => undefined);
    s.on('data', onData);
    if (!b.silent) say('220-test\r\n220 hazır');
  };
  const server = implicitTls ? tls.createServer({ key: KEY, cert: CERT }, (s) => serve(s, true)) : net.createServer((s) => serve(s, false));
  server.on('tlsClientError', () => undefined);
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => {
      state.port = server.address().port;
      state.close = () => server.close();
      resolve(state);
    }),
  );
}

function parseMail(raw) {
  const head = raw.slice(0, raw.indexOf('\r\n\r\n'));
  const encoded = /^Subject: ((?:.*)(?:\r\n .*)*)/m.exec(head)[1];
  const subject = Buffer.concat([...encoded.matchAll(/=\?UTF-8\?B\?(.*?)\?=/g)].map((m) => Buffer.from(m[1], 'base64'))).toString('utf8');
  const boundary = /boundary="(.*?)"/.exec(head)[1];
  const parts = raw.split(`--${boundary}`).slice(1, -1).map((p) => {
    const i = p.indexOf('\r\n\r\n');
    return { head: p.slice(0, i), body: Buffer.from(p.slice(i).replace(/\s/g, ''), 'base64') };
  });
  assert(raw.split('\r\n').every((l) => l.length <= 998), 'satır uzunluğu sınırı aşıldı');
  return { head, subject, text: parts[0].body.toString('utf8'), attachment: { name: /filename="(.*?)"/.exec(parts[1].head)[1], content: parts[1].body } };
}

// ---------------------------------------------------------------- Seçilen kitaplarla toplu silme ve durum belirleme
async function bulkTests() {
  const app = new App('toplu', 3989);
  await app.start();
  try {
    await app.setup();
    await app.staff('duzenleyici', { kitap_verme: true, kitap_alma: true, uye_yonetimi: true, kitap_ekleme: true, kitap_duzenleme: true });
    await app.staff('ekleyici', { kitap_ekleme: true });
    const typeId = (await app.call('POST', '/api/types', { name: 'Roman' })).data.type.id;
    const ids = [];
    for (let i = 1; i <= 6; i++) ids.push((await app.call('POST', '/api/books', { name: 'Kitap ' + i, author: 'Yazar', barcode: 'T-' + i, shelfNumber: 'A1', typeId })).data.book.id);
    const loan = await app.call('POST', '/api/loans', { studentFirstName: 'Ad', studentLastName: 'Soyad', studentSchoolNumber: '5', barcode: 'T-1' });
    assert(loan.status === 201, JSON.stringify(loan.data));
    const list = async () => (await app.call('GET', '/api/books')).data.items;
    const conds = async () => (await list()).map((b) => b.barcode + ':' + b.condition).sort().join();
    const cond = (body, who) => app.call('POST', '/api/books/bulk-condition', body, who);
    const del = (list, who) => app.call('POST', '/api/books/bulk-delete', { ids: list }, who);
    const logs = async (action) => (await app.call('GET', '/api/activity?action=' + action)).data.items;

    await test('Toplu durum: geçersiz istek ve yetkisiz personel reddedilir, hiçbir kitap değişmez', async () => {
      const before = JSON.stringify(await list());
      const r = [await cond({ ids: [], condition: 'LOST' }), await cond({ ids, condition: 'YOK' }), await cond({ ids }), await cond({ ids, condition: 'GOOD' }), await cond({ ids: [99999], condition: 'LOST' }), await cond({ ids, condition: 'LOST' }, 'ekleyici')];
      assert(r.map((x) => x.status).join() === '400,400,400,400,404,403', JSON.stringify(r.map((x) => x.data)));
      assert(JSON.stringify(await list()) === before, 'kitap değişti');
    });

    await test('Toplu durum: kitaplar hasarlı/kayıp olur, her kitabın geçmişine yazılır, ödünç kaydı açık kalır', async () => {
      const a = await cond({ ids: [ids[0], ids[1], ids[1]], condition: 'DAMAGED', note: ' Su aldı ' }, 'duzenleyici');
      assert(a.status === 200 && a.data.updated === 2 && a.data.message === '2 kitabın durumu "Hasarlı" olarak güncellendi.', JSON.stringify(a.data));
      const b = await cond({ ids: [ids[1], ids[2]], condition: 'LOST' });
      assert(b.status === 200 && b.data.updated === 2, JSON.stringify(b.data));
      const c = await cond({ ids: [ids[1], ids[2], ids[3]], condition: 'LOST' });
      assert(c.data.updated === 1 && c.data.unchanged === 2 && c.data.message.includes('2 kitap zaten bu durumdaydı'), JSON.stringify(c.data));
      assert((await conds()) === 'T-1:DAMAGED,T-2:LOST,T-3:LOST,T-4:LOST,T-5:GOOD,T-6:GOOD', await conds());
      const h = (await app.call('GET', '/api/books/' + ids[1] + '/history')).data.conditionLogs;
      assert(h.length === 2 && h.some((x) => x.fromCondition === 'GOOD' && x.toCondition === 'DAMAGED' && x.note === 'Su aldı' && x.username === 'duzenleyici') && h.some((x) => x.fromCondition === 'DAMAGED' && x.toCondition === 'LOST' && x.note === null), JSON.stringify(h));
      assert((await list()).find((x) => x.barcode === 'T-1').status === 'LOANED' && (await app.call('GET', '/api/loans')).data.items[0].status !== 'RETURNED', 'ödünç kaydı değişti');
      const l = await logs('BOOK_BULK_CONDITION');
      assert(l.length === 3 && l[0].details.length === 1 && l[0].details[0].before === 'Sağlam' && l[0].details[0].after === 'Kayıp', JSON.stringify(l[0]));
      assert((await cond({ ids: [ids[3]], condition: 'GOOD' })).status === 200, 'sağlam yapılamadı');
    });

    await test('Toplu silme: tüm yetkileri olan personel bile silemez (403), yalnızca yönetici siler', async () => {
      const r = await del(ids, 'duzenleyici');
      assert(r.status === 403 && (await list()).length === 6 && (await del([])).status === 400 && (await del([99999])).status === 404, JSON.stringify(r.data));
    });

    await test('Toplu silme: ödünçteki, hasarlı ve kayıp kitaplar atlanır, diğerleri Geri Dönüşüm Kutusuna gider ve geri yüklenebilir', async () => {
      await cond({ ids: [ids[0]], condition: 'GOOD' }); // yalnız ödünçte olduğu için atlanmalı
      const none = await del([ids[0], ids[1]]);
      assert(none.status === 409 && (await list()).length === 6, JSON.stringify(none.data));
      const r = await del([...ids, ids[5]]);
      assert(r.status === 200 && r.data.deleted === 3 && r.data.skipped.map((s) => s.barcode + ':' + s.reason).sort().join() === 'T-1:Ödünç verildi,T-2:Kayıp,T-3:Kayıp', JSON.stringify(r.data));
      assert(r.data.message === '3 kitap Geri Dönüşüm Kutusuna taşındı. 3 kitap ödünçte, hasarlı veya kayıp olduğu için silinmedi.', r.data.message);
      assert((await list()).map((b) => b.barcode).sort().join() === 'T-1,T-2,T-3', 'kalan kitaplar');
      const bin = (await app.call('GET', '/api/recycle-bin')).data.items;
      assert(bin.map((b) => b.barcode).sort().join() === 'T-4,T-5,T-6' && bin.every((b) => b.shelfNumber === 'A1' && b.type.name === 'Roman' && b.archivedBy && b.archivedAt), JSON.stringify(bin));
      const l = await logs('BOOK_BULK_DELETE');
      assert(l.length === 1 && l[0].details.length === 3, JSON.stringify(l));
      const back = await app.call('POST', '/api/recycle-bin/restore', { ids: bin.map((b) => b.id) });
      assert(back.data.restored === 3 && (await list()).length === 6, JSON.stringify(back.data));
    });

    await test('5.000 kitapta toplu durum ve toplu silme eksiksiz çalışır, fazlası reddedilir', async () => {
      const rows = Array.from({ length: 5000 }, (_, i) => ({ name: 'Çok ' + i, author: 'Yazar', barcode: 'C' + i, type: 'Roman', shelfNumber: 'B1' }));
      const imp = await app.call('POST', '/api/books/import/confirm', { rows });
      assert(imp.data.inserted === 5000, JSON.stringify(imp.data).slice(0, 300));
      const many = [];
      for (let p = 1; ; p++) {
        const d = (await app.call('GET', '/api/books?shelf=B1&pageSize=100&page=' + p)).data;
        many.push(...d.items.map((b) => b.id));
        if (p >= d.totalPages) break;
      }
      assert(many.length === 5000, String(many.length));
      const a = await cond({ ids: many, condition: 'DAMAGED' });
      const b = await cond({ ids: many, condition: 'GOOD' });
      assert(a.data.updated === 5000 && b.data.updated === 5000, JSON.stringify([a.data, b.data]).slice(0, 300));
      const over = await del([...many, ids[4]]);
      assert(over.status === 400, String(over.status));
      const d = await del(many);
      assert(d.status === 200 && d.data.deleted === 5000 && (await list()).length === 6, JSON.stringify(d.data).slice(0, 300));
    });
  } finally {
    await app.stop();
  }
}

// ---------------------------------------------------------------- Kitap türleri
async function typeTests() {
  const app = new App('tur', 3981);
  await app.start();
  try {
    await app.setup();
    await app.staff('duzenleyici', { kitap_duzenleme: true });
    await app.staff('ekleyici', { kitap_ekleme: true });
    const list = async () => (await app.call('GET', '/api/types')).data;
    const id = {};

    await test('Tür eklenir (düzenleyici personel de ekleyebilir), liste alfabetiktir; kategori ucu kalkmıştır', async () => {
      const r = [];
      for (const n of [' Roman ', 'Şiir', 'Tarih']) r.push(await app.call('POST', '/api/types', { name: n }));
      r.push(await app.call('POST', '/api/types', { name: 'Anı' }, 'duzenleyici'));
      assert(r.every((x) => x.status === 201), r.map((x) => x.status).join());
      const l = await list();
      assert(l.items.map((t) => t.name).join() === 'Anı,Roman,Şiir,Tarih', JSON.stringify(l));
      l.items.forEach((t) => (id[t.name] = t.id));
      assert((await app.call('GET', '/api/categories')).status === 404, 'kategori ucu duruyor');
    });

    await test('Yetkisiz personel tür ekleyemez/değiştiremez/silemez (403), listeyi okuyabilir', async () => {
      const r = await Promise.all([
        app.call('POST', '/api/types', { name: 'X' }, 'ekleyici'),
        app.call('PUT', '/api/types/' + id.Tarih, { name: 'X' }, 'ekleyici'),
        app.call('DELETE', '/api/types/' + id.Tarih, undefined, 'ekleyici'),
        app.call('GET', '/api/types', undefined, 'ekleyici'),
        app.call('GET', '/api/types', undefined, 'kimse'),
      ]);
      assert(r.map((x) => x.status).join() === '403,403,403,200,401', r.map((x) => x.status).join());
    });

    await test('Aynı ad (büyük/küçük harf farkıyla) ve boş ad reddedilir', async () => {
      const r = [
        await app.call('POST', '/api/types', { name: 'ŞİİR' }),
        await app.call('POST', '/api/types', { name: '  ' }),
        await app.call('PUT', '/api/types/' + id.Roman, { name: 'tarih' }),
      ].map((x) => x.status);
      assert(r.join() === '409,400,409' && (await list()).items.length === 4, r.join());
    });

    const add = (barcode, name, typeId, who) => app.call('POST', '/api/books', { name, author: 'Yazar', barcode, shelfNumber: 'A1', typeId }, who);
    let roman;
    await test('Kitap türle eklenir; türsüz ve rafsız kitap reddedilir', async () => {
      const a = await add('K-1', 'Çalıkuşu', id.Roman, 'ekleyici');
      await add('K-2', 'Nutuk', id.Tarih);
      await add('K-4', 'Safahat', id['Şiir']);
      roman = a.data.book;
      assert(roman.type.name === 'Roman' && !('category' in roman), JSON.stringify(a.data));
      const no = await add('K-9', 'X', null);
      const noShelf = await app.call('POST', '/api/books', { name: 'X', author: 'Y', barcode: 'K-9', typeId: id.Roman, shelfNumber: '' });
      assert(no.status === 400 && no.data.message === 'Tür seçimi zorunludur.', JSON.stringify(no.data));
      assert(noShelf.status === 400 && noShelf.data.message === 'Raf numarası zorunludur.', JSON.stringify(noShelf.data));
    });

    const names = async (qs) => (await app.call('GET', '/api/books?' + new URLSearchParams(qs))).data.items.map((b) => b.barcode).sort().join();
    await test('Listede tür filtresi ve araması çalışır', async () => {
      // K-3: tür zorunlu olmadan önce kaydedilmiş kitap
      const old = await add('K-3', 'Eski', id['Şiir']);
      app.sql((db) => db.prepare('UPDATE "Books" SET "typeId" = NULL WHERE "id" = ?').run(old.data.book.id), false);
      assert((await names({ bookType: id['Şiir'] })) === 'K-4', 'tür filtresi');
      assert((await names({ bookType: '__NONE__' })) === 'K-3' && (await list()).none === 1, 'türsüz filtresi');
      assert((await names({ q: 'siir' })) === 'K-4', 'genel arama');
      assert((await names({ q: 'roman calikusu' })) === 'K-1', 'genel arama (tür + ad)');
      assert((await names({ q: 'roman', field: 'type' })) === 'K-1', 'tür alanı');
      assert((await names({ q: 'roman', field: 'name' })) === '', 'ad alanı türü bulmamalı');
      assert((await names({ q: 'a1', field: 'shelf', bookType: id.Tarih })) === 'K-2', 'raf araması + tür filtresi');
      const p = (await app.call('GET', '/api/print/books?kind=filtered&bookType=' + id['Şiir'])).data;
      assert(p.total === 1 && p.filters.join() === 'Tür: Şiir', JSON.stringify(p.filters));
      const h = (await app.call('POST', '/api/system/health/check/requiredFields')).data;
      assert(h.status === 'warning' && h.affected === 1 && h.link.to === '/kitaplar?tur=__NONE__', JSON.stringify(h));
    });

    await test('Toplu tür verme: seçilen kitaplar değişir, zaten o türde olan sayılmaz, geçmişe tek kayıt yazılır; eksik ve olmayan tür reddedilir', async () => {
      const all = (await app.call('GET', '/api/books')).data.items;
      const ids = ['K-1', 'K-2', 'K-3'].map((bc) => all.find((b) => b.barcode === bc).id);
      const bulk = (ids, typeId, who) => app.call('POST', '/api/books/bulk-type', { ids, typeId }, who);
      const bad = [await bulk(ids, null), await bulk(ids, 9999), await bulk([], id.Tarih), await bulk([99999], id.Tarih), await bulk(ids, id.Tarih, 'ekleyici')];
      assert(bad.map((x) => x.status).join() === '400,400,400,404,403' && bad[0].data.message === 'Tür seçimi zorunludur.', JSON.stringify(bad.map((x) => x.data)));
      assert((await names({ bookType: id.Tarih })) === 'K-2', 'reddedilen istek kaydedildi');
      const r = await bulk([...ids, ids[0]], id.Tarih, 'duzenleyici');
      assert(r.status === 200 && r.data.updated === 2 && r.data.unchanged === 1 && r.data.message === '2 kitabın türü "Tarih" olarak güncellendi.', JSON.stringify(r.data));
      assert((await names({ bookType: id.Tarih })) === 'K-1,K-2,K-3' && (await list()).none === 0, 'türler');
      const after = (await app.call('GET', '/api/books')).data.items;
      const rest = (l) => JSON.stringify(l.map(({ type, updatedAt, ...b }) => b));
      assert(rest(after) === rest(all), 'kitabın başka bilgisi değişti');
      const log = (await app.call('GET', '/api/activity?action=BOOK_BULK_TYPE')).data.items;
      assert(log.length === 1 && log[0].details.length === 2 && log[0].details[1].before === 'Tür Belirtilmemiş', JSON.stringify(log));
      await bulk([ids[0]], id.Roman);
    });

    await test('Kitap düzenlemede tür değişir ve işlem geçmişine yazılır', async () => {
      const r = await app.call('PUT', '/api/books/' + roman.id, { name: 'Çalıkuşu', author: 'Yazar', barcode: 'K-1', shelfNumber: 'A1', typeId: id['Anı'] }, 'duzenleyici');
      assert(r.data.book.type.name === 'Anı', JSON.stringify(r.data));
      const log = (await app.call('GET', '/api/activity?action=BOOK_UPDATE&pageSize=1')).data.items[0];
      assert(JSON.stringify(log.details) === '[{"field":"Tür","before":"Roman","after":"Anı"}]', JSON.stringify(log.details));
    });

    await test('Kullanılan tür (kutudaki kitap dahil) silinemez, adı değişince kitapta da değişir; boş tür silinir', async () => {
      assert((await app.call('PUT', '/api/types/' + id['Anı'], { name: 'Hatıra' })).status === 200, 'ad değişmedi');
      assert((await app.call('GET', '/api/books/' + roman.id)).data.type.name === 'Hatıra', 'kitapta eski ad');
      await app.call('DELETE', '/api/books/' + roman.id);
      assert((await app.call('DELETE', '/api/types/' + id['Anı'])).status === 409, 'kullanılan tür silindi');
      assert((await app.call('DELETE', '/api/types/' + id.Roman)).status === 200, 'boş tür silinemedi');
      assert((await list()).items.map((t) => t.name).join() === 'Hatıra,Şiir,Tarih', 'liste');
    });
  } finally {
    await app.stop();
  }
}

/** Verilen geçişler uygulanmamış eski bir veritabanı kurar */
function oldDatabase(name, port, missing) {
  const app = new App(name, port);
  const old = path.join(app.dir, 'prisma');
  fs.cpSync(path.join(BACKEND, 'prisma'), old, { recursive: true });
  for (const m of missing) fs.rmSync(path.join(old, 'migrations', m), { recursive: true });
  execSync(`npx prisma migrate deploy --schema "${path.join(old, 'schema.prisma')}"`, {
    cwd: BACKEND,
    env: { ...process.env, DATABASE_URL: 'file:' + app.db.replace(/\\/g, '/') },
    stdio: 'ignore',
  });
  return app;
}

async function migrationTest() {
  await test('1.6 → güncel sürüm: mevcut kitaplar korunur, tür boş gelir, güncelleme öncesi yedek alınır', async () => {
    const app = oldDatabase('surum-16', 3982, ['20261229000000_kategori_eposta', '20261230000000_otomatik_eposta', '20261231000000_yillik_raporlar', '20270101000000_tek_tur']);
    app.sql((db) => {
      const add = db.prepare(`INSERT INTO "Books" ("name", "author", "barcode", "searchKey", "authorKey", "shelfNumber", "updatedAt") VALUES (?, 'Yazar', ?, 'x', 'yazar', 'A1', 0)`);
      for (let i = 0; i < 50; i++) add.run('Kitap ' + i, 'E-' + i);
    }, false);
    await app.start();
    try {
      const rows = app.sql((db) => db.prepare('SELECT "name", "barcode", "shelfNumber", "typeId" FROM "Books" ORDER BY "id"').all());
      assert(rows.length === 50 && rows.every((r, i) => r.name === 'Kitap ' + i && r.barcode === 'E-' + i && r.shelfNumber === 'A1' && r.typeId === null), 'kayıtlar');
      assert(fs.readdirSync(app.backups).some((f) => f.startsWith('migration_oncesi_')), 'yedek yok');
      assert(app.sql((db) => db.prepare(`SELECT COUNT(*) AS n FROM "ActivityLogs" WHERE "action" = 'TYPE_MERGE'`).get().n) === 0, 'boş taşıma kaydı');
    } finally {
      await app.stop();
    }
  });

  await test('1.7.7 → güncel sürüm: kategoriler Tür alanına taşınır/birleşir, hiçbir kitap ve ödünç kaydı değişmez', async () => {
    const app = oldDatabase('surum-177', 3988, ['20270101000000_tek_tur']);
    app.sql((db) => {
      db.exec(`
        INSERT INTO "Categories" ("id", "name", "nameKey", "updatedAt") VALUES (1, 'Edebiyat', 'edebiyat', 0), (2, 'Çocuk', 'cocuk', 0), (3, 'Tarih', 'tarih', 0), (4, 'Boş Kategori', 'bos kategori', 0), (5, 'ŞİİR', 'siir', 0);
        INSERT INTO "CategoryTypes" ("id", "categoryId", "name", "nameKey") VALUES (11, 1, 'Roman', 'roman'), (12, 1, 'Hikâye', 'hikaye'), (13, 2, 'HİKAYE', 'hikaye'), (14, 1, 'Şiir', 'siir'), (15, 3, 'Boş Tür', 'bos tur');`);
      const add = db.prepare(`INSERT INTO "Books" ("id", "name", "author", "barcode", "shelfNumber", "status", "isArchived", "categoryId", "typeId", "searchKey", "authorKey", "updatedAt") VALUES (?, ?, 'Yazar', ?, ?, ?, ?, ?, ?, ?, 'yazar', 777)`);
      const { bookSearchKey } = createRequire(import.meta.url)('../dist/utils/text.js');
      for (const [id, name, barcode, shelfNumber, status, archived, category, type] of [
        [1, 'Türlü "Tırnaklı"', 'T-1', 'A1', 'LOANED', 0, 1, 11],
        [2, 'Çocuk Hikâyesi', 'T-2', 'A1', 'AVAILABLE', 0, 2, 13],
        [3, 'Yalnız Kategori', 'T-3', null, 'AVAILABLE', 0, 3, null],
        [4, 'Kategorisiz', 'T-4', 'B2', 'AVAILABLE', 0, null, null],
        [5, 'Kutudaki', 'T-5', 'B2', 'AVAILABLE', 1, 5, null],
      ]) {
        add.run(id, name, barcode, shelfNumber, status, archived, category, type, bookSearchKey({ name, author: 'Yazar', barcode, shelfNumber }));
      }
      db.exec(`INSERT INTO "Loans" ("bookId", "studentFirstName", "studentLastName", "studentSchoolNumber", "dueDate", "updatedAt") VALUES (1, 'A', 'B', '1', 4102444800000, 0)`);
    }, false);
    const dump = 'SELECT "id", "name", "author", "barcode", "shelfNumber", "status", "condition", "isArchived", "createdAt", "updatedAt" FROM "Books" ORDER BY "id"';
    const loans = 'SELECT * FROM "Loans"';
    const read = (q) => JSON.stringify(app.sql((db) => db.prepare(q).all()));
    const before = [read(dump), read(loans)];
    await app.start();
    try {
      assert(read(dump) === before[0], 'kitap değişti: ' + before[0] + read(dump));
      assert(read(loans) === before[1], 'ödünç kaydı değişti');
      const got = app.sql((db) => db.prepare('SELECT t."name" AS n FROM "Books" b LEFT JOIN "BookTypes" t ON t."id" = b."typeId" ORDER BY b."id"').all()).map((r) => r.n);
      assert(got.map(String).join() === 'Roman,Hikâye,Tarih,null,Şiir', got.join());
      const types = app.sql((db) => db.prepare('SELECT "name" FROM "BookTypes" ORDER BY "id"').all()).map((r) => r.name).join();
      assert(types === 'Roman,Hikâye,Şiir,Boş Tür,Edebiyat,Çocuk,Tarih,Boş Kategori', types);
      const left = app.sql((db) => db.prepare(`SELECT COUNT(*) AS n FROM sqlite_master WHERE "name" LIKE 'Categor%'`).get().n);
      const problems = app.sql((db) => [...db.prepare('PRAGMA foreign_key_check').all(), ...db.prepare('PRAGMA integrity_check').all().filter((r) => r.integrity_check !== 'ok')]);
      assert(left === 0 && problems.length === 0, 'şema: ' + JSON.stringify(problems));
      await app.setup();
      const log = (await app.call('GET', '/api/activity?action=TYPE_MERGE')).data.items;
      assert(log.length === 1 && log[0].details.length === 4 && /^4 kitabın/.test(log[0].description), JSON.stringify(log));
      assert(JSON.stringify(log[0].details[0]) === JSON.stringify({ field: 'Türlü "Tırnaklı" (T-1)', before: 'Edebiyat → Roman', after: 'Roman' }), JSON.stringify(log[0].details));
      assert((await app.call('POST', '/api/system/health/check/migrations')).data.status === 'ok', 'sistem kontrolü');
      const edit = await app.call('PUT', '/api/books/4', { name: 'Kategorisiz', author: 'Yazar', barcode: 'T-4', shelfNumber: 'B2' });
      assert(edit.status === 400 && edit.data.message === 'Tür seçimi zorunludur.', 'türsüz eski kitap türsüz kaydedildi');
    } finally {
      await app.stop();
    }
  });
}

// ---------------------------------------------------------------- E-postaya yedekleme
async function simpleMailTests() {
  const smtp = await smtpServer(false);
  const app = new App('eposta-sade', 3996, { EPOSTA_SUNUCUSU: `localhost:${smtp.port}:starttls` });
  await app.start();
  const send = (o = {}) => app.call('POST', '/api/backup/mail/send', { fromAddress: 'ogrenci@gmail.com', toAddress: 'yedek@gmail.com', adminPassword: 'Gizli12345', ...o });
  const zips = () => fs.readdirSync(app.backups).filter((f) => f.endsWith('.zip'));
  const status = async () => (await app.call('GET', '/api/backup/mail')).data;
  try {
    await app.setup();
    await test('Yönetici şifresi yanlışsa "Yönetici şifresi hatalı": yedek alınmaz, e-posta sunucusuna bağlanılmaz', async () => {
      const r = await send({ adminPassword: 'yanlis', mailPassword: SMTP_PASSWORD });
      assert(r.status === 400 && r.data.message === 'Yönetici şifresi hatalı.' && !r.data.details, JSON.stringify(r.data));
      assert(!zips().length && !smtp.connections && !(await status()).hasPassword, 'işlem sürdü');
    });
    await test('Outlook/Hotmail gönderen şifre sorulmadan tek cümleyle reddedilir', async () => {
      for (const fromAddress of ['a@outlook.com', 'a@Hotmail.com', 'a@outlook.com.tr', 'a@live.com']) {
        const r = await send({ fromAddress });
        assert(r.status === 400 && /Microsoft/.test(r.data.message) && !r.data.details, JSON.stringify(r.data));
      }
    });
    await test('İlk gönderimde e-posta şifresi bir kez sorulur; yanlış şifre kaydedilmez, yedek dosyası birikmez', async () => {
      const first = await send();
      assert(first.status === 400 && first.data.details?.code === 'MAIL_PASSWORD' && !smtp.connections, JSON.stringify(first.data));
      smtp.behaviour = { only: SMTP_PASSWORD };
      const wrong = await send({ mailPassword: 'baska' });
      assert(wrong.status === 502 && wrong.data.details?.code === 'MAIL_PASSWORD' && /şifresi hatalı/.test(wrong.data.message), JSON.stringify(wrong.data));
      assert(!(await status()).hasPassword && !zips().length, 'yanlış şifre kaydedildi veya yedek alındı');
      smtp.behaviour = { only: 'abcdefghijklmnop' };
      const ok = await send({ mailPassword: 'abcd efgh ijkl mnop' });
      assert(ok.status === 200 && ok.data.message === 'Yedek başarıyla gönderildi.' && !JSON.stringify(ok.data).includes('abcdefgh'), JSON.stringify(ok.data));
      assert(smtp.mails.length === 1 && smtp.mails[0].from === 'ogrenci@gmail.com' && smtp.mails[0].to === 'yedek@gmail.com', 'ileti');
      assert(parseMail(smtp.mails[0].raw).attachment.content.equals(fs.readFileSync(path.join(app.backups, ok.data.name))), 'ek');
    });
    await test('Sonraki gönderimlerde yalnızca üç alan yeter; alıcı değişebilir', async () => {
      const r = await send({ toAddress: 'mudur@okul.test' });
      assert(r.status === 200 && smtp.mails.at(-1).to === 'mudur@okul.test', JSON.stringify(r.data));
    });
    await test('Başka gönderen adres için şifre yeniden istenir (kayıtlı şifre başka hesapta denenmez)', async () => {
      const before = smtp.connections;
      const r = await send({ fromAddress: 'baska@gmail.com' });
      assert(r.data.details?.code === 'MAIL_PASSWORD' && smtp.connections === before && (await status()).fromAddress === 'ogrenci@gmail.com', JSON.stringify(r.data));
    });
    await test('Sonradan iptal edilen e-posta şifresi yeniden sorulur', async () => {
      smtp.behaviour = { only: 'yeni sifre' };
      assert((await send()).data.details?.code === 'MAIL_PASSWORD', 'sorulmadı');
      assert((await send({ mailPassword: 'yeni sifre' })).status === 200 && (await send()).status === 200, 'yeni şifreyle gönderim');
    });
    await test('Yönetici şifresi denemeleri sınırlıdır (5 yanlıştan sonra kilit)', async () => {
      const codes = [];
      for (let i = 0; i < 6; i++) codes.push((await send({ adminPassword: 'yanlis' + i })).status);
      assert(codes.join() === '400,400,400,400,400,429' && (await send()).status === 429, codes.join());
    });
    await test('E-posta sunucusu adresin uzantısından bulunur', async () => {
      const m = await import(pathToFileURL(path.join(BACKEND, 'dist', 'utils', 'mailServer.js')).href);
      const host = (a) => m.default.knownMailHost(a)?.host;
      assert(host('a@gmail.com') === 'smtp.gmail.com' && host('a@Yandex.com.tr') === 'smtp.yandex.com' && host('a@yahoo.com') === 'smtp.mail.yahoo.com' && host('a@icloud.com') === 'smtp.mail.me.com', 'bilinen uzantı');
      assert(host('a@okul.test') === undefined && host('a@gmail.com.kotu.test') === undefined, 'bilinmeyen uzantı');
      const mx = (...e) => m.default.hostFromMx(e)?.host;
      assert(mx('ASPMX.L.GOOGLE.COM.') === 'smtp.gmail.com' && mx('mx.yandex.net') === 'smtp.yandex.com' && mx('okul-k12.mail.protection.outlook.com') === 'smtp.office365.com', 'posta kaydı');
      const clean = m.default.cleanAppPassword;
      assert(clean('smtp.gmail.com', ' abcd efgh  ijkl mnop ') === 'abcdefghijklmnop' && clean('mail.okul.test', 'abcd efgh ijkl mnop') === 'abcdefghijklmnop' && clean('mail.okul.test', 'iki kelime') === 'iki kelime', 'boşluk temizleme');
      assert(mx('mx.okul.test') === undefined && mx('sahtegoogle.com') === undefined, 'yanlış eşleşme');
    });
  } finally {
    await app.stop();
    smtp.close();
  }
}

async function mailTests() {
  const starttls = await smtpServer(false);
  const implicit = await smtpServer(true);
  const app = new App('eposta', 3983);
  await app.start();
  const settings = (o = {}) => ({
    host: 'localhost',
    port: starttls.port,
    security: 'starttls',
    username: 'kutuphane@okul.test',
    fromAddress: 'kutuphane@okul.test',
    toAddress: 'mudur@okul.test',
    ...o,
  });
  const save = (o) => app.call('PUT', '/api/backup/mail', settings(o));
  const auto = (frequencyDays, autoTime = '18:00', who) => app.call('PUT', '/api/backup/mail/auto', { frequencyDays, autoTime }, who);
  /** Sıradaki otomatik gönderimin zamanı bir dakika önce gelmiş gibi yapar */
  const makeDue = (ago = 60000) => app.sql((db) => db.prepare('UPDATE "MailSettings" SET "nextAutoAt" = ?').run(Date.now() - ago), false);
  const mailStatus = async () => (await app.call('GET', '/api/backup/mail')).data;
  const send = (o = {}, who) => app.call('POST', '/api/backup/mail/send', { fromAddress: 'kutuphane@okul.test', toAddress: 'mudur@okul.test', adminPassword: 'Gizli12345', ...o }, who);
  const zips = () => fs.readdirSync(app.backups).filter((f) => f.endsWith('.zip'));
  try {
    await app.setup();
    await app.staff('hepsi', { kitap_verme: true, kitap_alma: true, uye_yonetimi: true, kitap_ekleme: true, kitap_duzenleme: true });
    const typeId = await app.type('Roman');
    for (let i = 1; i <= 3; i++) await app.call('POST', '/api/books', { name: 'Kitap ' + i, author: 'Yazar', barcode: 'P-' + i, shelfNumber: 'A1', typeId });
    const loan = (barcode, no) => app.call('POST', '/api/loans', { studentFirstName: 'Ayşe', studentLastName: 'Işık', studentSchoolNumber: no, barcode });
    assert((await loan('P-1', '10')).status === 201 && (await loan('P-2', '10')).status === 201, 'ödünç verilemedi');

    await test('E-posta yedekleme uçları yalnızca yöneticiye açık (bütün yetkiler verilmiş personel: 403)', async () => {
      const r = [
        await app.call('GET', '/api/backup/mail', undefined, 'hepsi'),
        await app.call('PUT', '/api/backup/mail', settings({ password: 'x' }), 'hepsi'),
        await auto(1, '18:00', 'hepsi'),
        await send({}, 'hepsi'),
        await send({}, 'kimse'),
      ].map((x) => x.status);
      assert(r.join() === '403,403,403,403,401', r.join());
    });

    await test('Adres veya yönetici şifresi eksikken gönderim başlamaz; geçersiz adres ve başlık ekleme denemesi reddedilir', async () => {
      for (const o of [{ fromAddress: '' }, { toAddress: 'yanlis' }, { fromAddress: 'a@b.test\r\nBcc: x@y.test' }, { adminPassword: '' }]) assert((await send(o)).status === 400, 'eksik bilgiyle gönderim');
      assert(zips().length === 0, 'yedek alındı');
      const r = [];
      for (const o of [{ toAddress: 'yanlis' }, { toAddress: 'a@b.test\r\nBcc: x@y.test' }, { host: 'smtp test' }, { port: 0 }, { security: 'none' }]) r.push((await save(o)).status);
      for (const a of [auto(3), auto(1, '25:00'), auto(1)]) r.push((await a).status);
      assert(r.every((s) => s === 400), r.join());
    });

    await test('Şifre şifreli saklanır; yanıtlarda, veritabanında ve işlem geçmişinde açık yer almaz', async () => {
      const r = await save({ password: SMTP_PASSWORD });
      assert(r.status === 200 && r.data.status.hasPassword && r.data.status.configured, JSON.stringify(r.data));
      const all = JSON.stringify([r.data, (await app.call('GET', '/api/backup/mail')).data, (await app.call('GET', '/api/settings', undefined, 'hepsi')).data, (await app.call('GET', '/api/activity?pageSize=50')).data]);
      assert(!all.includes(SMTP_PASSWORD) && !all.includes('passwordEnc'), 'yanıtta şifre var');
      assert(!fs.readFileSync(app.db).includes(Buffer.from(SMTP_PASSWORD)), 'veritabanında açık şifre');
      assert(!JSON.stringify((await app.call('GET', '/api/settings', undefined, 'hepsi')).data).includes('okul.test'), 'personel e-posta ayarını görüyor');
    });

    await test('Şimdi Yedekle ve Gönder (STARTTLS): konu ve gövdede tarih ve özet, ekte geçerli yedek', async () => {
      const r = await send();
      assert(r.status === 200 && r.data.message === 'Yedek başarıyla gönderildi.', JSON.stringify(r.data));
      const m = starttls.mails.at(-1);
      const mail = parseMail(m.raw);
      assert(m.from === 'kutuphane@okul.test' && m.to === 'mudur@okul.test', 'adresler');
      assert(starttls.auth.join('|') === `kutuphane@okul.test|${SMTP_PASSWORD}`, 'oturum açma');
      const today = new Date().toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric' });
      assert(mail.subject === `[Manuel Yedek] Kütüphane Veritabanı - ${today}`, mail.subject);
      assert(mail.text.includes(today) && /\d{2}[:.]\d{2}/.test(mail.text), 'tarih/saat yok: ' + mail.text);
      assert(/Toplam kitap\s+: 3/.test(mail.text) && /Toplam üye \(öğrenci\)\s+: 1/.test(mail.text) && /Aktif ödünç\s+: 2/.test(mail.text), mail.text);
      assert(mail.text.includes('Çağdaş İlkokulu'), 'Türkçe karakter');
      assert(mail.attachment.name === r.data.name && zips().includes(r.data.name), 'yedek adı');
      assert(mail.attachment.content.equals(fs.readFileSync(path.join(app.backups, r.data.name))), 'ek dosya yedekle aynı değil');
      const zip = await JSZip.loadAsync(mail.attachment.content);
      const dbEntry = Object.values(zip.files).find((f) => f.name.endsWith('.db'));
      const copy = path.join(app.dir, 'ek.db');
      fs.writeFileSync(copy, await dbEntry.async('nodebuffer'));
      const db = new DatabaseSync(copy, { readOnly: true });
      const n = db.prepare('SELECT COUNT(*) AS n FROM "Books"').get().n;
      db.close();
      assert(n === 3, 'yedekteki kitap: ' + n);
      return mail.subject;
    });

    await test('SSL/TLS (465 türü) ve yalnızca AUTH LOGIN sunan sunucu', async () => {
      implicit.behaviour = { loginOnly: true };
      assert((await save({ port: implicit.port, security: 'tls' })).status === 200, 'ayar');
      const r = await send();
      assert(r.status === 200 && implicit.mails.length === 1, JSON.stringify(r.data));
      assert(implicit.auth.join('|') === `kutuphane@okul.test|${SMTP_PASSWORD}`, 'oturum açma');
      await save();
    });

    await test('Gönderim hatalarında anlaşılır mesaj; yedek bilgisayarda kalır, şifre açık bağlantıdan gönderilmez', async () => {
      const cases = [
        [{ rejectAuth: true }, /şifresi hatalı, lütfen uygulama şifresini kontrol edin/],
        [{ rejectAuth: '534-5.7.9 Application-specific password required.\r\n534 5.7.9 yardım' }, /Normal e-posta şifresi kabul edilmiyor/],
        [{ rejectAuth: '535 5.7.139 Authentication unsuccessful, basic authentication is disabled.' }, /Microsoft bu adresten/],
        [{ rejectAuth: '454 4.7.0 Too many login attempts' }, /biraz sonra yeniden deneyin/],
        [{ rejectTo: true }, /alıcı adresini kabul etmedi/],
        [{ size: 1000 }, /boyuttan büyük/],
        [{ noStarttls: true }, /güvenli bağlantı kurulamadı/],
        [{ silent: true }, /ulaşılamadı/],
      ];
      for (const [behaviour, expected] of cases) {
        starttls.behaviour = behaviour;
        const before = zips().length;
        const r = await send();
        assert(r.status === 502 && expected.test(r.data.message), JSON.stringify([behaviour, r.data]));
        assert(zips().length === before + 1 && !r.data.message.includes(SMTP_PASSWORD), 'yedek kalmadı');
        assert((r.data.details?.code === 'MAIL_PASSWORD') === /şifresi/.test(r.data.message), 'şifre yalnızca reddedildiğinde yeniden sorulur');
      }
      starttls.behaviour = {};
      assert(starttls.plainAuth === 0, 'şifre açık bağlantıdan gönderildi');
      await save({ port: 9 });
      assert(/ulaşılamadı/.test((await send()).data.message), 'kapalı bağlantı noktası');
      await save({ port: implicit.port });
      assert((await send()).status === 502, 'yanlış güvenlik türü');
      await save({ host: '127.0.0.1', password: SMTP_PASSWORD });
      assert(/sertifikası/.test((await send()).data.message), 'başka ada verilmiş sertifika kabul edildi');
      const s = (await app.call('GET', '/api/backup/mail')).data;
      assert(s.lastError && s.lastErrorAt, 'son hata görünmüyor');
      assert((await app.call('GET', '/api/activity?action=MAIL_BACKUP_FAILED&pageSize=50')).data.total === 11, 'işlem geçmişi');
      await save({ password: SMTP_PASSWORD });
      assert((await send()).status === 200, 'hatadan sonra gönderim');
      assert((await app.call('GET', '/api/backup/mail')).data.lastError === null, 'hata temizlenmedi');
    });

    await test('Sunucu değişince şifre yeniden istenir (kayıtlı şifre başka sunucuya gönderilmez)', async () => {
      assert((await save({ host: 'baska.test' })).status === 400, 'şifresiz kabul edildi');
    });

    await test('Otomatik gönderim zamanı gelince bir kez gider: şifre istenmez, konu [Otomatik Yedek], klasörde dosya birikmez', async () => {
      const on = await auto(1);
      assert(on.status === 200 && on.data.status.frequencyDays === 1 && on.data.status.lastAutoSentAt === null, JSON.stringify(on.data));
      const next = new Date(on.data.status.nextAutoAt);
      assert(next > new Date() && next.getHours() === 18 && next - Date.now() <= 86400000, 'sıradaki: ' + next);
      const fast = { AUTO_BACKUP_DELAY_MS: '300', AUTO_BACKUP_INTERVAL_MS: '1000', MAIL_RETRY_MS: '500' };
      app.sql((db) => db.exec(`UPDATE "Settings" SET "backupFrequencyDays" = 0`), false);
      await app.stop();
      const mails = starttls.mails.length;
      const files = fs.readdirSync(app.backups).sort().join();
      await app.start(fast);
      await sleep(2500);
      assert(starttls.mails.length === mails, 'zamanı gelmeden gönderildi');
      makeDue();
      await until(() => starttls.mails.length > mails, 'otomatik gönderim');
      await sleep(2000);
      assert(starttls.mails.length === mails + 1, 'birden fazla gönderildi');
      const today = new Date().toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric' });
      const mail = parseMail(starttls.mails.at(-1).raw);
      assert(mail.subject === `[Otomatik Yedek] Kütüphane Veritabanı - ${today}`, mail.subject);
      assert(fs.readdirSync(app.backups).sort().join() === files, 'yedek klasöründe dosya kaldı');
      const s = await mailStatus();
      assert(s.lastAutoSentAt && new Date(s.nextAutoAt) > new Date() && s.autoError === null, JSON.stringify(s));
      const log = (await app.call('GET', '/api/activity?action=MAIL_BACKUP&pageSize=1')).data.items[0];
      assert(log.username === 'Sistem', JSON.stringify(log));
      return mail.subject;
    });

    await test('Bilgisayar kapalıyken kaçan yedek açılışta bir kez gönderilir (kaç gün geçtiği fark etmez)', async () => {
      await auto(7);
      await app.stop();
      const mails = starttls.mails.length;
      makeDue(20 * 86400000);
      await app.start({ AUTO_BACKUP_DELAY_MS: '300', AUTO_BACKUP_INTERVAL_MS: '1000', MAIL_RETRY_MS: '500' });
      await until(() => starttls.mails.length > mails, 'açılışta gönderim');
      await sleep(2000);
      const s = await mailStatus();
      const left = (new Date(s.nextAutoAt) - Date.now()) / 86400000;
      assert(starttls.mails.length === mails + 1 && left > 0 && left <= 7, JSON.stringify([starttls.mails.length - mails, s]));
    });

    await test('Önceki sürümde açılmış otomatik gönderim yükseltmeden sonra sürer', async () => {
      app.sql((db) => db.prepare('UPDATE "MailSettings" SET "nextAutoAt" = NULL, "lastAutoSentAt" = NULL, "frequencyDays" = 7, "lastSentAt" = ?').run(Date.now() - 2 * 86400000), false);
      const s = await until(async () => { const x = await mailStatus(); return x.nextAutoAt && x; }, 'zaman hesaplanmadı');
      const left = (new Date(s.nextAutoAt) - Date.now()) / 86400000;
      assert(left > 3.9 && left < 6.1, 'kalan gün: ' + left);
    });

    await test('Otomatik gönderim hatası uygulamayı durdurmaz; durum satırına kısa neden yazılır, geçmişe bir kez düşer', async () => {
      starttls.behaviour = { rejectAuth: true };
      const count = async () => (await app.call('GET', '/api/activity?action=MAIL_BACKUP_FAILED&pageSize=1')).data.total;
      const before = await count();
      const connections = starttls.connections;
      makeDue();
      try {
        await until(() => starttls.connections >= connections + 3, 'yeniden deneme', 25000);
        assert((await count()) === before + 1, 'aynı hata yinelendi');
        assert((await app.call('GET', '/api/books')).status === 200, 'uygulama yanıt vermiyor');
        assert((await mailStatus()).autoError === 'uygulama şifresi geçersiz', 'kısa neden');
      } finally {
        starttls.behaviour = {};
      }
      const mails = starttls.mails.length;
      await until(() => starttls.mails.length > mails, 'düzelince gönderim');
      await until(async () => (await mailStatus()).autoError === null, 'hata silinmedi');
    });

    await test('İnternet yoksa "internet bağlantısı yok" yazar; bağlantı gelince yedek kendiliğinden gider', async () => {
      await save({ host: 'sunucu.invalid', password: SMTP_PASSWORD });
      makeDue();
      await until(async () => (await mailStatus()).autoError === 'internet bağlantısı yok', 'kısa neden');
      const mails = starttls.mails.length;
      await save({ password: SMTP_PASSWORD });
      await until(() => starttls.mails.length > mails, 'bağlantı gelince gönderim');
      assert((await auto(0)).data.status.nextAutoAt === null, 'kapatılmadı');
      makeDue();
      await sleep(2000);
      assert(starttls.mails.length === mails + 1, 'kapalıyken gönderildi');
    });

    await test('Sıradaki zaman: her gün / haftada bir / ayda bir, geç gönderim sırayı kaydırmaz', async () => {
      const m = (await import(pathToFileURL(path.join(BACKEND, 'dist', 'utils', 'autoSchedule.js')).href)).default;
      const d = (g, s) => new Date(`2026-${g}T${s}:00`);
      const same = (x, y, what) => assert(+x === +y, `${what}: ${x}`);
      same(m.firstAutoAt(null, 1, '18:00', d('12-29', '14:00')), d('12-29', '18:00'), 'bugün');
      same(m.firstAutoAt(null, 7, '18:00', d('12-29', '18:00')), d('12-30', '18:00'), 'saati geçmişse yarın');
      same(m.firstAutoAt(d('12-27', '18:01'), 7, '17:00', d('12-29', '14:00')), new Date('2027-01-03T17:00:00'), 'son yedekten 7 gün sonra');
      same(m.firstAutoAt(d('10-01', '18:01'), 30, '18:00', d('12-29', '14:00')), d('12-29', '18:00'), 'süre çoktan geçmiş');
      // 18.00'de kapalı olan bilgisayar ertesi sabah açılınca gönderir; o günün 18.00 yedeği de sırada kalır
      same(m.followingAutoAt(d('12-28', '18:00'), 1, '18:00', d('12-29', '08:05')), d('12-29', '18:00'), 'her gün');
      same(m.followingAutoAt(d('12-01', '18:00'), 7, '18:00', d('12-18', '08:00')), d('12-22', '18:00'), 'haftada bir');
      same(m.followingAutoAt(d('11-01', '18:00'), 30, '18:00', d('11-01', '18:01')), d('12-01', '18:00'), 'ayda bir');
    });

    await test('Şifreleme anahtarı yoksa (yedek başka bilgisayarda) şifre yeniden istenir, uygulama çalışır', async () => {
      await app.stop();
      fs.rmSync(path.join(app.data, 'sifreleme.anahtar'));
      await app.start();
      const s = (await app.call('GET', '/api/backup/mail')).data;
      assert(s.passwordLost && !s.configured, JSON.stringify(s));
      assert((await send()).status === 400, 'gönderim denendi');
      assert((await save({ password: SMTP_PASSWORD })).status === 200 && (await send()).status === 200, 'yeni şifreyle gönderim');
    });
  } finally {
    await app.stop();
    starttls.close();
    implicit.close();
  }
}

// ---------------------------------------------------------------- Güncelleme
/** GitHub yerine geçen yerel sunucu; mode: ok | limit | broken | missing | garbage */
function githubServer() {
  const gh = { mode: 'ok', tag: 'v99.1.0', assets: [], files: {}, requests: [], notes: '## Yenilikler\n- Kitap türleri' };
  const server = http.createServer((req, res) => {
    gh.requests.push(req);
    const file = gh.files[req.url];
    if (file) return res.end(file);
    const json = (code, body) => {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(typeof body === 'string' ? body : JSON.stringify(body));
    };
    if (req.url !== '/repos/ornek/kutuphane/releases/latest' || gh.mode === 'missing') return json(404, { message: 'Not Found' });
    if (gh.mode === 'limit') return json(403, { message: 'API rate limit exceeded' });
    if (gh.mode === 'broken') return json(502, 'x');
    if (gh.mode === 'garbage') return json(200, '<html>giriş yapın</html>');
    json(200, { tag_name: gh.tag, body: gh.notes, published_at: '2027-01-05T10:00:00Z', assets: gh.assets });
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => {
      gh.url = `http://127.0.0.1:${server.address().port}`;
      gh.close = () => server.close();
      gh.add = (name, content, digest = 'sha256:' + crypto.createHash('sha256').update(content).digest('hex'), size = content.length) => {
        gh.files = { ['/' + name]: content };
        gh.assets = [{ name, size, browser_download_url: `${gh.url}/${name}`, digest }];
      };
      resolve(gh);
    }),
  );
}

/** Setup.exe ile kurulmuş gibi görünen klasör düzeni (uygulama dosyaları gerçek derlemenin kopyasıdır) */
function installedLayout() {
  const root = path.join(TMP, 'kurulu');
  const backend = path.join(root, 'app', 'backend');
  fs.mkdirSync(path.join(root, 'runtime'), { recursive: true });
  fs.writeFileSync(path.join(root, 'runtime', 'node.exe'), '');
  fs.writeFileSync(path.join(root, 'KutuphaneUygulamasi.exe'), '');
  fs.cpSync(path.join(BACKEND, 'dist'), path.join(backend, 'dist'), { recursive: true });
  fs.cpSync(path.join(BACKEND, 'prisma'), path.join(backend, 'prisma'), { recursive: true });
  fs.copyFileSync(path.join(BACKEND, 'package.json'), path.join(backend, 'package.json'));
  fs.symlinkSync(path.join(BACKEND, 'node_modules'), path.join(backend, 'node_modules'), 'junction');
  return backend;
}

// ---------------------------------------------------------------- Yıllık rapor ve arşiv
/** Sunucunun saatini verilen ana kaydıran ön yükleme dosyası */
function clockAt(when) {
  const file = path.join(TMP, 'saat.cjs');
  fs.writeFileSync(file, `const real = Date, now = real.now.bind(real), off = Number(process.env.TEST_SAATI) - now();
globalThis.Date = new Proxy(real, { construct: (t, a) => (a.length ? new t(...a) : new t(now() + off)), get: (t, k) => (k === 'now' ? () => now() + off : Reflect.get(t, k)) });`);
  return { NODE_OPTIONS: `--require "${file.replace(/\\/g, '/')}"`, TEST_SAATI: String(new Date(when).getTime()) };
}

async function yearReportTests() {
  const smtp = await smtpServer(false);
  const app = new App('yillik', 3994);
  const fast = { AUTO_BACKUP_DELAY_MS: '300', AUTO_BACKUP_INTERVAL_MS: '1000', MAIL_RETRY_MS: '500' };
  const report = async (year, who) => app.call('GET', '/api/reports/school-year?year=' + year, undefined, who);
  const options = async () => (await app.call('GET', '/api/reports/school-year/options')).data;
  const year = async (y) => (await options()).years.find((x) => x.startYear === y);
  const row = (y) => app.sql((db) => db.prepare('SELECT * FROM "yillik_raporlar" WHERE "startYear" = ?').get(y));
  const reports = () => smtp.mails.map((m) => parseMail(m.raw)).filter((m) => m.subject.startsWith('[Yıllık Rapor]'));
  /** Sunucuyu verilen tarihte açar; oturum süresi dolmuş olabileceğinden yeniden giriş yapılır */
  const at = async (when) => {
    await app.stop();
    await app.start({ ...fast, ...clockAt(when) });
    assert((await app.call('POST', '/api/auth/login', { username: 'yonetici', password: 'Gizli12345' })).status === 200, 'giriş');
  };
  const lend = async (barcode, first, no) => {
    const r = await app.call('POST', '/api/loans', { studentFirstName: first, studentLastName: 'Işık', studentSchoolNumber: no, barcode });
    assert(r.status === 201, 'ödünç: ' + JSON.stringify(r.data));
    await app.call('POST', '/api/loans/return', { barcode });
  };
  try {
    // 2025-2026 yılı içinde kayıtlar
    await app.start(clockAt('2026-03-10T10:00:00'));
    await app.setup();
    const types = { Roman: await app.type('Roman'), Şiir: await app.type('Şiir') };
    const ids = {};
    for (const [barcode, name, t] of [['Y-1', 'Çalıkuşu', 'Roman'], ['Y-2', 'Safahat', 'Şiir'], ['Y-3', 'Atlas', 'Şiir']]) {
      ids[barcode] = (await app.call('POST', '/api/books', { name, author: 'Yazar', barcode, shelfNumber: 'A1', typeId: types[t] })).data.book.id;
    }
    // Y-3: tür zorunlu olmadan önce kaydedilmiş kitap
    app.sql((db) => db.exec(`UPDATE "Books" SET "typeId" = NULL WHERE "barcode" = 'Y-3'`), false);
    // Kayıt tarihini veritabanı motoru gerçek saatle yazar; sunucunun saatine getirilir
    app.sql((db) => db.prepare('UPDATE "Books" SET "createdAt" = ?').run(new Date('2026-03-10T10:00:00').getTime()), false);
    await lend('Y-1', 'Ayşe', '10');
    await lend('Y-1', 'Ali', '20');
    await lend('Y-2', 'Ayşe', '10');
    await lend('Y-3', 'Ayşe', '10');

    await test('Yıllık rapor: yalnızca yönetici görür ve kaydeder', async () => {
      await app.staff('hepsi', { kitap_verme: true, kitap_alma: true, uye_yonetimi: true, kitap_ekleme: true, kitap_duzenleme: true });
      const r = [await report(2025, 'hepsi'), await app.call('POST', '/api/reports/school-year/save', undefined, 'hepsi'), await app.call('POST', '/api/reports/school-year/save', undefined, 'kimse')];
      assert(r.map((x) => x.status).join() === '403,403,401', r.map((x) => x.status).join());
    });

    await test('Yıllık rapor: süren yıl en üstte ve seçili; toplamlar, tür dağılımı ve en aktif okuyucular doğru', async () => {
      const o = await options();
      assert(o.current === 2025 && o.years[0].label === '2025-2026' && o.years[0].ongoing && !o.years[0].locked && o.years[0].savedAt === null, JSON.stringify(o));
      const r = (await report(2025)).data;
      const s = r.summary;
      assert([s.totalBooks, s.totalMembers, s.loans, s.returns].join() === '3,2,4,4', JSON.stringify(s));
      assert(r.types.map((t) => t.name + t.count).join() === 'Roman2,Şiir1,Tür Belirtilmemiş1', JSON.stringify(r.types));
      assert(r.topReaders.map((x) => x.name + x.count).join() === 'Ayşe Işık3,Ali Işık1' && r.topBooks[0].name === 'Çalıkuşu', JSON.stringify(r.topReaders));
    });

    await test('Yıllık rapor: Güncelle / Kaydet arşivdeki kaydı yeniler, ikinci kayıt oluşmaz', async () => {
      const save = () => app.call('POST', '/api/reports/school-year/save');
      const first = await save();
      assert(first.status === 200 && row(2025).loanCount === 4, JSON.stringify(first.data).slice(0, 200));
      await lend('Y-2', 'Ali', '20');
      assert((await report(2025)).data.summary.loans === 5 && row(2025).loanCount === 4, 'kaydetmeden arşiv değişti');
      assert((await save()).status === 200 && row(2025).loanCount === 5, 'güncellenmedi');
      const r = row(2025);
      assert([r.label, r.totalBooks, r.totalMembers, r.returnCount, r.eposta_gonderildi].join() === '2025-2026,3,2,5,', JSON.stringify({ ...r, report: '' }));
      assert(app.sql((db) => db.prepare('SELECT COUNT(*) AS n FROM "yillik_raporlar"').get().n) === 1, 'birden fazla kayıt');
    });

    const mail = { host: 'localhost', port: smtp.port, security: 'starttls', username: 'kutuphane@okul.test', fromAddress: 'kutuphane@okul.test', toAddress: 'mudur@okul.test', password: SMTP_PASSWORD };
    assert((await app.call('PUT', '/api/backup/mail', mail)).status === 200, 'e-posta ayarı');

    await test('Yıl sonu e-postası: otomatik yedekleme kapalıyken ve 15 Haziran 18:00 öncesinde gönderilmez', async () => {
      await at('2026-06-16T19:00:00');
      await sleep(2500);
      assert(smtp.mails.length === 0, 'kapalıyken gönderildi');
      assert((await app.call('PUT', '/api/backup/mail/auto', { frequencyDays: 30, autoTime: '18:00' })).status === 200, 'açma');
      await at('2026-06-15T17:30:00');
      await sleep(2500);
      assert(reports().length === 0, 'erken gönderildi');
    });

    await test('Yıl sonu e-postası: hata uygulamayı durdurmaz, geçmişe bir kez yazılır, düzelince bir kez gönderilir', async () => {
      smtp.behaviour = { rejectTo: true };
      await at('2026-06-17T09:00:00');
      const failures = async () => (await app.call('GET', '/api/activity?action=MAIL_REPORT_FAILED&pageSize=5')).data.total;
      await until(async () => (await failures()) === 1, 'hata kaydı');
      const n = smtp.connections;
      await until(() => smtp.connections >= n + 3, 'yeniden deneme');
      assert((await failures()) === 1 && row(2025).eposta_gonderildi === null && (await app.call('GET', '/api/books')).status === 200, 'hata durumu');
      smtp.behaviour = {};
      await until(() => reports().length > 0, 'gönderim');
      await sleep(2500);
      assert(reports().length === 1, 'yinelendi: ' + reports().length);
      const m = reports()[0];
      assert(m.subject === '[Yıllık Rapor] 2025-2026 Eğitim-Öğretim Yılı Kütüphane Raporu', m.subject);
      assert(m.attachment.name === 'Kutuphane_Faaliyet_Raporu_2025-2026.pdf' && m.attachment.content.subarray(0, 5).toString() === '%PDF-', 'PDF eki');
      assert(row(2025).eposta_gonderildi && (await year(2025)).mailedAt, 'gönderildi işareti');
      return m.subject;
    });

    await test('Yıl sonu e-postası: yeniden açılışta ve rapor güncellenince aynı yıl için ikinci kez gitmez', async () => {
      assert((await app.call('POST', '/api/reports/school-year/save')).status === 200, 'güncelleme');
      await at('2026-06-20T09:00:00');
      await sleep(2500);
      assert(reports().length === 1 && row(2025).eposta_gonderildi, 'yeniden gönderildi');
    });

    let final;
    await test('Yıl bitince rapor kendiliğinden arşivlenir ve kilitlenir; Güncelle reddedilir', async () => {
      await at('2026-07-02T09:00:00');
      await until(async () => (await year(2025)).locked, 'arşivlenmedi');
      final = (await report(2025)).data;
      assert(!final.period.ongoing && /^02\.07\.2026/.test(final.generatedAt) && final.summary.loans === 5, JSON.stringify(final.period));
      const r = await app.call('POST', '/api/reports/school-year/save');
      assert(r.status === 409 && /tamamlandı/.test(r.data.message ?? r.data.error?.message ?? JSON.stringify(r.data)), JSON.stringify(r.data));
      assert(row(2025).eposta_gonderildi, 'gönderildi işareti silindi');
    });

    await test('Kilitli yıl: kayıtlar silinse ve yıl tarihleri değişse de aynı görünür; PDF ve Excel indirilebilir', async () => {
      await at('2026-10-05T09:00:00');
      app.sql((db) => db.exec('DELETE FROM "Loans"; DELETE FROM "Books";'), false);
      await app.call('PUT', '/api/settings/school-year', { schoolYearStart: '09-15', schoolYearEnd: '06-20' });
      await app.call('POST', '/api/books', { name: 'Yeni', author: 'Yazar', barcode: 'Y-9', shelfNumber: 'A1', typeId: types.Roman });
      const o = await options();
      assert(o.current === 2026 && o.years.map((y) => y.label + y.locked).join() === '2026-2027false,2025-2026true', JSON.stringify(o.years));
      assert(JSON.stringify((await report(2025)).data) === JSON.stringify(final), 'arşiv değişti');
      const pdf = await app.call('GET', '/api/reports/school-year.pdf?year=2025');
      const xlsx = await app.call('GET', '/api/reports/school-year.xlsx?year=2025');
      assert(pdf.data.subarray(0, 5).toString() === '%PDF-' && xlsx.data.subarray(0, 2).toString() === 'PK', 'indirme');
      const sheet = await JSZip.loadAsync(xlsx.data).then((z) => z.file('xl/sharedStrings.xml').async('string'));
      assert(sheet.includes('Ayşe Işık') && sheet.includes('Roman') && sheet.includes('Çalıkuşu'), 'Excel içeriği');
      assert((await app.call('POST', '/api/reports/school-year/save')).status === 200 && row(2026).loanCount === 0, 'yeni yıl kaydı');
      assert(JSON.stringify((await report(2025)).data) === JSON.stringify(final), 'yeni yıl kaydı arşivi bozdu');
    });

    await test('Ertesi yıl haziranında yeni yılın raporu ayrıca gönderilir', async () => {
      await at('2027-06-15T18:05:00');
      await until(() => reports().length === 2, 'ikinci yıl');
      assert(reports()[1].subject === '[Yıllık Rapor] 2026-2027 Eğitim-Öğretim Yılı Kütüphane Raporu', reports()[1].subject);
    });
  } finally {
    await app.stop();
  }
}

async function updateTests() {
  const gh = await githubServer();
  const env = { GUNCELLEME_API: gh.url, GUNCELLEME_DEPOSU: 'ornek/kutuphane' };
  const app = new App('guncelleme', 3984, env, installedLayout());
  const source = new App('guncelleme-kaynak', 3985, env);
  const none = new App('guncelleme-yok', 3986, { GUNCELLEME_API: gh.url, GUNCELLEME_DEPOSU: 'gecersiz' });
  await Promise.all([app.start(), source.start(), none.start()]);
  const check = async (a = app) => (await a.call('POST', '/api/update/check')).data;
  const UNREACHABLE = 'Güncelleme sunucusuna şu an ulaşılamıyor.';
  try {
    await Promise.all([app.setup(), source.setup(), none.setup()]);
    await app.staff('hepsi', { kitap_verme: true, kitap_alma: true, uye_yonetimi: true, kitap_ekleme: true, kitap_duzenleme: true });

    await test('Güncelleme uçları yalnızca yöneticiye açık', async () => {
      const r = [
        await app.call('GET', '/api/update', undefined, 'hepsi'),
        await app.call('POST', '/api/update/check', undefined, 'hepsi'),
        await app.call('POST', '/api/update/install', undefined, 'hepsi'),
        await app.call('GET', '/api/update', undefined, 'kimse'),
      ].map((x) => x.status);
      assert(r.join() === '403,403,403,401' && gh.requests.length === 0, r.join());
    });

    await test('Yeni sürüm: numara, yenilikler ve paket bilgisi gelir; sessiz denetim sonucu yeniden kullanır', async () => {
      gh.add('Setup.exe', Buffer.from('MZ-deneme'));
      const s = (await app.call('GET', '/api/update')).data;
      assert(s.current === VERSION && s.available && s.installed && s.release.version === '99.1.0', JSON.stringify(s));
      assert(s.release.notes.includes('Kitap türleri') && s.release.package.name === 'Setup.exe', JSON.stringify(s.release));
      await app.call('GET', '/api/update');
      assert(gh.requests.length === 1, `GitHub isteği: ${gh.requests.length}`);
      const h = gh.requests[0].headers;
      assert(h['user-agent'] === 'KutuphaneUygulamasi' && !h.cookie && !h.authorization, 'istek başlıkları');
    });

    await test('Sürüm karşılaştırması: aynı ve eski sürüm "güncel", 1.10 > 1.9', async () => {
      gh.tag = 'v' + VERSION;
      assert((await check()).available === false, 'aynı sürüm');
      gh.tag = '1.0';
      assert((await check()).available === false, 'eski sürüm');
      const [a, b] = VERSION.split('.').map(Number);
      gh.tag = `v${a}.${b + 10}.0`;
      assert((await check()).available === true, gh.tag);
      gh.tag = 'v99.1.0';
    });

    await test('İnternet yok, GitHub sınırı, arıza veya bozuk yanıtta uygulama çalışır ve bilgi verir', async () => {
      for (const mode of ['limit', 'broken']) {
        gh.mode = mode;
        const s = await check();
        assert(s.error === UNREACHABLE && !s.available, `${mode}: ${JSON.stringify(s)}`);
      }
      gh.mode = 'garbage';
      assert((await check()).error, 'bozuk yanıt');
      gh.mode = 'missing';
      assert(/yayımlanmış/.test((await check()).error), 'yayın yok');
      gh.mode = 'ok';
      const offline = new App('guncelleme-kapali', 3987, { GUNCELLEME_API: 'http://127.0.0.1:9', GUNCELLEME_DEPOSU: 'ornek/kutuphane' });
      await offline.start();
      try {
        await offline.setup();
        const r = await offline.call('GET', '/api/update');
        assert(r.status === 200 && r.data.error === UNREACHABLE, JSON.stringify(r.data));
        assert((await offline.call('GET', '/api/books')).status === 200, 'uygulama yanıt vermiyor');
      } finally {
        await offline.stop();
      }
    });

    await test('Depo tanımlı değilse GitHub\'a istek gitmez; kaynak klasöründen çalışırken kurulum başlamaz', async () => {
      const before = gh.requests.length;
      const s = await check(none);
      assert(!s.configured && !s.available && gh.requests.length === before, JSON.stringify(s));
      assert((await check(source)).installed === false, 'kaynak klasörü kurulu sayıldı');
      assert((await source.call('POST', '/api/update/install')).status === 400, 'kaynak klasöründe kurulum');
    });

    const install = async () => {
      const r = await app.call('POST', '/api/update/install');
      assert(r.status === 202, JSON.stringify(r.data));
      return until(async () => {
        const { job } = (await app.call('GET', '/api/update')).data;
        return job.phase === 'error' && job;
      }, 'güncelleme sonucu');
    };
    const zips = () => fs.readdirSync(app.backups).filter((f) => f.endsWith('.zip')).length;

    await test('Bozuk veya değiştirilmiş paket kurulmaz; özeti olmayan paket hiç indirilmez', async () => {
      gh.add('Setup.exe', Buffer.from('MZ-gercek'));
      gh.files['/Setup.exe'] = Buffer.from('MZ-sahtee');
      assert(/doğrulanamadı/.test((await install()).error), 'değişmiş paket');
      gh.add('Setup.exe', Buffer.from('MZ-gercek'), undefined, 500);
      assert(/doğrulanamadı/.test((await install()).error), 'eksik paket');
      gh.add('Setup.exe', Buffer.from('kurulum degil'));
      assert(/geçerli bir kurulum dosyası değil/.test((await install()).error), 'exe olmayan dosya');
      gh.add('Kurulum.zip', await new JSZip().file('benioku.txt', 'x').generateAsync({ type: 'nodebuffer' }));
      assert(/Setup.exe bulunamadı/.test((await install()).error), 'Setup.exe içermeyen ZIP');
      gh.add('Setup.exe', Buffer.from('MZ-gercek'), null);
      assert((await app.call('POST', '/api/update/install')).status === 400, 'özetsiz paket');
      gh.add('Setup.exe', Buffer.from('MZ-gercek'));
      gh.assets[0].browser_download_url = 'http://localhost:9/Setup.exe';
      assert((await install()).error, 'başka adresten indirme');
      assert(zips() === 0, 'kurulum aşamasına geçildi');
    });

    await test('Geçerli paket (ZIP içinde Setup.exe): önce yedek alınır, sonra kurulum başlatılır; vazgeçilirse uygulama çalışır', async () => {
      // Parametreleri tanımayıp hemen hata koduyla kapanan zararsız bir Windows programı, onay verilmeyen kurulumun yerini tutar
      const exe = fs.readFileSync(path.join(process.env.WINDIR, 'System32', 'whoami.exe'));
      gh.add('Kurulum.zip', await new JSZip().file('Kurulum/Setup.exe', exe).generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
      const job = await install();
      assert(/tamamlanmadı/.test(job.error), job.error);
      assert(zips() === 1, 'güncelleme öncesi yedek yok');
      const log = (await app.call('GET', '/api/activity?action=APP_UPDATE&pageSize=1')).data.items[0];
      assert(log.description.includes(`${VERSION} → 99.1.0`), JSON.stringify(log));
      assert(fs.readFileSync(path.join(app.data, 'guncelleme', 'Setup.exe')).equals(exe), 'çıkarılan dosya');
      await app.stop();
      await app.start();
      assert(!fs.existsSync(path.join(app.data, 'guncelleme')), 'kurulum dosyası temizlenmedi');
      assert((await app.call('GET', '/api/books')).status === 200, 'uygulama yanıt vermiyor');
    });
  } finally {
    await Promise.all([app.stop(), source.stop(), none.stop()]);
    gh.close();
  }
}

console.log('Geçici test klasörü:', TMP);
const ALL = { toplu: bulkTests, tur: typeTests, gecis: migrationTest, eposta: mailTests, sade: simpleMailTests, yillik: yearReportTests, guncelleme: updateTests };
const wanted = process.argv.slice(2);
const groups = Object.keys(ALL).filter((k) => !wanted.length || wanted.includes(k)).map((k) => ALL[k]);
const results = await Promise.allSettled(groups.map((g) => g()));
results.forEach((r, i) => {
  if (r.status === 'rejected') {
    failed.push(groups[i].name);
    console.log(`KALDI  | ${groups[i].name} tamamlanamadı — ${r.reason?.stack}`);
  }
});
try {
  fs.rmSync(TMP, { recursive: true, force: true });
} catch {
  /* geçici klasör sonra temizlenir */
}
console.log(`\nToplam: ${passed + failed.length}, Geçti: ${passed}, Kaldı: ${failed.length}`);
process.exit(failed.length ? 1 : 0);
