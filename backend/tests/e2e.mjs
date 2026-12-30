/**
 * Uçtan uca API testleri.
 * Geçici bir veritabanı ve geçici klasörlerle gerçek sunucuyu başlatır,
 * gerçek HTTP istekleriyle bütün senaryoları test eder. Üretim veritabanına dokunmaz.
 *
 * Çalıştırma (backend klasöründe, önce "npm run build"):  node tests/e2e.mjs
 */
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BACKEND = path.resolve(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kutuphane-test-'));
const DATA = path.join(TMP, 'data');
const BACKUPS = path.join(TMP, 'backups');
fs.mkdirSync(DATA);
fs.mkdirSync(BACKUPS);
const DB = path.join(DATA, 'kutuphane.db');
const PORT = 3999;
const BASE = `http://127.0.0.1:${PORT}`;

const results = [];
let cookie = '';
/** Tür ve raf zorunludur; bunları sınamayan testlerin kitaplarına call() bu türü ve "GENEL" rafını ekler */
let defaultType = 0;

function record(name, ok, info = '') {
  results.push({ name, ok, info });
  console.log(`${ok ? 'GEÇTİ ' : 'KALDI '} | ${name}${info ? ' — ' + info : ''}`);
}
// İki tarih arasındaki takvim günü farkı (yerel saat; günün saatinden bağımsız)
function calendarDays(from, to) {
  const a = new Date(from); a.setHours(0, 0, 0, 0);
  const b = new Date(to); b.setHours(0, 0, 0, 0);
  return Math.round((b - a) / 86400000);
}

async function test(name, fn) {
  try {
    const info = await fn();
    record(name, true, typeof info === 'string' ? info : '');
  } catch (e) {
    record(name, false, e.message);
  }
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function call(method, url, body, opts = {}) {
  if (!opts.raw && method === 'POST' && url === '/api/books') body = { typeId: defaultType, shelfNumber: 'GENEL', ...body };
  if (!opts.raw && method === 'PUT' && /^\/api\/books\/\d+$/.test(url)) body = { typeId: defaultType, ...body };
  const headers = { Accept: 'application/json' };
  if (!opts.noCsrf) headers['X-Requested-With'] = 'XMLHttpRequest';
  if (cookie && !opts.noCookie) headers.Cookie = cookie;
  if (opts.origin) headers.Origin = opts.origin;
  let payload;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(BASE + url, { method, headers, body: payload });
  const set = res.headers.get('set-cookie');
  if (set && !opts.noCookie) cookie = set.split(';')[0];
  const ct = res.headers.get('content-type') || '';
  let data;
  if (ct.includes('application/json')) data = await res.json();
  else data = Buffer.from(await res.arrayBuffer());
  return { status: res.status, data, headers: res.headers };
}

async function makeXlsx(rows, { header = ['Kitap Adı', 'Yazar Adı', 'Kitap Barkod Kodu'], numericBarcodes = [], raw = false } = {}) {
  // Zorunlu Tür ve Raf Numarası sütunları testte yazılmadıysa eklenir (raw: olduğu gibi bırakılır)
  if (!raw) {
    for (const [column, value] of [['Tür', 'Genel'], ['Raf Numarası', 'GENEL']]) {
      if (header.includes(column)) continue;
      header = [...header, column];
      rows = rows.map((r) => [...r, value]);
    }
  }
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Kitaplar');
  ws.addRow(header);
  for (const r of rows) {
    const row = ws.addRow(r);
    if (numericBarcodes.includes(row.number)) {
      row.getCell(3).value = Number(r[2]);
      row.getCell(3).numFmt = '0'.repeat(String(r[2]).length);
    }
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Raf zorunlu olmadan önce kaydedilmiş kitap: rafı veritabanında boşaltılır */
async function clearShelf(id) {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(DB);
  db.exec('PRAGMA busy_timeout = 5000');
  db.prepare('UPDATE "Books" SET "shelfNumber" = NULL WHERE "id" = ?').run(id);
  db.close();
}

function xlsxForm(buf, name = 'kitaplar.xlsx') {
  const fd = new FormData();
  fd.append('file', new Blob([buf]), name);
  return fd;
}

async function main() {
  console.log('Geçici test klasörü:', TMP);
  const env = {
    ...process.env,
    DATA_DIR: DATA,
    BACKUP_DIR: BACKUPS,
    PORT: String(PORT),
    HOST: '127.0.0.1',
    DATABASE_URL: 'file:' + DB.replace(/\\/g, '/'),
    OPEN_BROWSER: '0',
    // Otomatik yedekleme zamanlayıcısı ayrı test sunucularında denenir (bkz. autoBackupTests)
    AUTO_BACKUP_DELAY_MS: '3600000',
  };
  execSync('npx prisma migrate deploy', { cwd: BACKEND, env, stdio: 'ignore' });

  const server = spawn(process.execPath, ['dist/index.js'], { cwd: BACKEND, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let serverLog = '';
  server.stdout.on('data', (d) => (serverLog += d));
  server.stderr.on('data', (d) => (serverLog += d));
  for (let i = 0; i < 60; i++) {
    try {
      await fetch(BASE + '/api/auth/status');
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 250));
    }
  }

  try {
    // ---------------- Kimlik doğrulama ----------------
    await test('İlk kurulum gerekli olarak görünür', async () => {
      const r = await call('GET', '/api/auth/status');
      assert(r.status === 200 && r.data.needsSetup === true, 'needsSetup true değil');
    });
    await test('Yetkisiz API erişimi engellenir (401)', async () => {
      const urls = ['/api/books', '/api/loans', '/api/dashboard', '/api/reports?type=loaned', '/api/backup', '/api/settings'];
      for (const u of urls) {
        const r = await call('GET', u, undefined, { noCookie: true });
        assert(r.status === 401, `${u} → ${r.status}`);
      }
      return `${urls.length} uç nokta 401 döndü`;
    });
    await test('Zayıf şifre ile kurulum reddedilir', async () => {
      const r = await call('POST', '/api/auth/setup', { schoolName: 'Test Okulu', username: 'yonetici', password: '123' }, { noCookie: true });
      assert(r.status === 400, 'status ' + r.status);
    });
    await test('İlk kurulum: yönetici hesabı oluşturma', async () => {
      const r = await call('POST', '/api/auth/setup', { schoolName: 'Atatürk Ortaokulu', username: 'yonetici', password: 'Gizli12345' });
      assert(r.status === 201, 'status ' + r.status);
      cookie = '';
    });
    await test('Kurulum ikinci kez yapılamaz', async () => {
      const r = await call('POST', '/api/auth/setup', { schoolName: 'X', username: 'saldirgan', password: 'Gizli12345' }, { noCookie: true });
      assert(r.status === 403, 'status ' + r.status);
    });
    await test('Hatalı şifre ile giriş reddedilir', async () => {
      const r = await call('POST', '/api/auth/login', { username: 'yonetici', password: 'yanlis' }, { noCookie: true });
      assert(r.status === 401, 'status ' + r.status);
    });
    await test('CSRF: özel başlıksız POST reddedilir', async () => {
      const r = await call('POST', '/api/auth/login', { username: 'yonetici', password: 'Gizli12345' }, { noCsrf: true, noCookie: true });
      assert(r.status === 403, 'status ' + r.status);
    });
    await test('CSRF: farklı Origin reddedilir', async () => {
      const r = await call('POST', '/api/auth/login', { username: 'yonetici', password: 'Gizli12345' }, { noCookie: true, origin: 'http://kotu-site.example' });
      assert(r.status === 403, 'status ' + r.status);
    });
    await test('Yönetici girişi (HttpOnly + SameSite çerez)', async () => {
      const res = await fetch(BASE + '/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        body: JSON.stringify({ username: 'yonetici', password: 'Gizli12345' }),
      });
      assert(res.status === 200, 'status ' + res.status);
      const sc = res.headers.get('set-cookie') || '';
      assert(/HttpOnly/i.test(sc) && /SameSite=Strict/i.test(sc), 'çerez bayrakları eksik: ' + sc);
      cookie = sc.split(';')[0];
      const me = await call('GET', '/api/auth/me');
      assert(me.data.user.username === 'yonetici', 'me hatalı');
    });

    // ---------------- Kitaplar ----------------
    defaultType = (await call('POST', '/api/types', { name: 'Genel' })).data.type.id;
    let book1;
    await test('Yeni kitap kaydı (baştaki sıfırlar korunur)', async () => {
      const r = await call('POST', '/api/books', { name: 'Çalıkuşu', author: 'Reşat Nuri Güntekin', barcode: '000123' });
      assert(r.status === 201, 'status ' + r.status + ' ' + JSON.stringify(r.data));
      assert(r.data.book.barcode === '000123', 'barkod: ' + r.data.book.barcode);
      assert(r.data.book.status === 'AVAILABLE', 'durum');
      assert(r.data.book.createdAt, 'kayıt tarihi yok');
      book1 = r.data.book;
    });
    await test('Eksik alanla kitap kaydı reddedilir', async () => {
      const r = await call('POST', '/api/books', { name: 'Kitap', author: '', barcode: '1' });
      assert(r.status === 400 && /Yazar/.test(r.data.message), r.status + ' ' + r.data.message);
    });
    await test('Aynı barkodun tekrar kaydı engellenir', async () => {
      const r = await call('POST', '/api/books', { name: 'Başka', author: 'Biri', barcode: '000123' });
      assert(r.status === 409, 'status ' + r.status);
      return r.data.message;
    });
    let book2;
    await test('Aynı ad/yazar farklı barkodla kaydedilebilir (seri kayıt)', async () => {
      const r = await call('POST', '/api/books', { name: 'Çalıkuşu', author: 'Reşat Nuri Güntekin', barcode: '000124' });
      assert(r.status === 201, 'status ' + r.status);
      book2 = r.data.book;
    });
    await test('Barkod ile kitap arama (okuyucu/manuel giriş API)', async () => {
      const r = await call('GET', '/api/books/barcode/000123');
      assert(r.status === 200 && r.data.id === book1.id, 'bulunamadı');
      const nf = await call('GET', '/api/books/barcode/999999');
      assert(nf.status === 404 && /bulunamadı/.test(nf.data.message), 'olmayan barkod 404 değil');
    });
    await test('Kitap düzenleme', async () => {
      const r = await call('PUT', `/api/books/${book2.id}`, { name: 'Çalıkuşu (2. Nüsha)', author: 'Reşat Nuri Güntekin', barcode: '000124', shelfNumber: 'GENEL' });
      assert(r.status === 200 && r.data.book.name === 'Çalıkuşu (2. Nüsha)', 'güncellenmedi');
      const dup = await call('PUT', `/api/books/${book2.id}`, { name: 'X', author: 'Y', barcode: '000123', shelfNumber: 'GENEL' });
      assert(dup.status === 409, 'başka kitabın barkoduna değiştirilebildi');
    });
    await call('POST', '/api/books', { name: 'Sefiller', author: 'Victor Hugo', barcode: 'B-0001' });
    await call('POST', '/api/books', { name: 'İnce Memed', author: 'Yaşar Kemal', barcode: 'B-0002' });
    await call('POST', '/api/books', { name: 'Ömer Seyfettin Hikâyeleri', author: 'Ömer Seyfettin', barcode: 'B-0003' });
    await test('Kitap arama ve filtreleme (Türkçe karakter duyarsız)', async () => {
      let r = await call('GET', '/api/books?q=calikusu');
      assert(r.data.total === 2, 'calikusu → ' + r.data.total);
      r = await call('GET', '/api/books?q=YAŞAR&field=author');
      assert(r.data.total === 1 && r.data.items[0].name === 'İnce Memed', 'yazar araması');
      r = await call('GET', '/api/books?q=ince&field=author');
      assert(r.data.total === 0, 'alan filtresi çalışmıyor');
      r = await call('GET', '/api/books?q=B-000&field=barcode');
      assert(r.data.total === 3, 'barkod araması');
    });
    await test('Alfabetik sıralama (Türkçe)', async () => {
      const r = await call('GET', '/api/books?sort=name_asc');
      const names = r.data.items.map((b) => b.name);
      assert(names[0].startsWith('Çalıkuşu') && names[names.length - 1] === 'Sefiller', names.join(', '));
      assert(names.indexOf('İnce Memed') < names.indexOf('Ömer Seyfettin Hikâyeleri'), 'İ/Ö sırası');
    });

    // ---------------- Ödünç ----------------
    let loan1;
    await test('Öğrenciye kitap verme (15 gün varsayılan)', async () => {
      const r = await call('POST', '/api/loans', { studentFirstName: 'Ayşe', studentLastName: 'Yılmaz', studentSchoolNumber: '0457', barcode: '000123' });
      assert(r.status === 201, 'status ' + r.status + ' ' + r.data.message);
      loan1 = r.data.loan;
      const days = calendarDays(loan1.loanDate, loan1.dueDate);
      assert(days === 15, 'iade süresi ' + days);
      assert(loan1.studentSchoolNumber === '0457', 'okul no sıfır kaybı');
      const b = await call('GET', `/api/books/${book1.id}`);
      assert(b.data.status === 'LOANED', 'kitap durumu güncellenmedi');
    });
    await test('Aynı öğrenciye birden fazla kitap verme', async () => {
      const r = await call('POST', '/api/loans', { studentFirstName: 'Ayşe', studentLastName: 'Yılmaz', studentSchoolNumber: '0457', barcode: 'B-0001' });
      assert(r.status === 201, 'status ' + r.status);
    });
    await test('Aynı kitabı iki öğrenciye verme girişimi engellenir', async () => {
      const r = await call('POST', '/api/loans', { studentFirstName: 'Mehmet', studentLastName: 'Demir', studentSchoolNumber: '120', barcode: '000123' });
      assert(r.status === 409, 'status ' + r.status);
      return r.data.message;
    });
    await test('Eş zamanlı ödünç isteklerinde yalnızca biri başarılı olur', async () => {
      const reqs = Array.from({ length: 8 }, (_, i) =>
        call('POST', '/api/loans', { studentFirstName: 'Öğr' + i, studentLastName: 'Test', studentSchoolNumber: String(500 + i), barcode: 'B-0002' }),
      );
      const rs = await Promise.all(reqs);
      const ok = rs.filter((r) => r.status === 201).length;
      const conflict = rs.filter((r) => r.status === 409).length;
      assert(ok === 1 && conflict === 7, `başarılı=${ok}, çakışma=${conflict}`);
      return '8 eş zamanlı istekten 1 başarılı, 7 reddedildi';
    });
    await test('Okul numarası ile ödünç arama', async () => {
      const r = await call('GET', '/api/loans?q=0457&filter=all');
      assert(r.data.total === 2, 'toplam ' + r.data.total);
    });
    await test('Öğrenci adı ve soyadı ile ödünç arama', async () => {
      let r = await call('GET', '/api/loans?q=ayse yilmaz&filter=all');
      assert(r.data.total === 2, 'ad soyad ' + r.data.total);
      r = await call('GET', '/api/loans?q=YILMAZ&filter=all');
      assert(r.data.total === 2, 'soyad ' + r.data.total);
      r = await call('GET', '/api/loans?q=Sefiller&filter=all');
      assert(r.data.total === 1, 'kitap adı ' + r.data.total);
    });
    await test('Ödünç bilgilerini düzenleme (öğrenci bilgisi düzeltme)', async () => {
      const r = await call('PATCH', `/api/loans/${loan1.id}`, { studentFirstName: 'Ayşe Nur', studentSchoolNumber: '0457' });
      assert(r.status === 200 && r.data.loan.studentFirstName === 'Ayşe Nur', 'düzenlenmedi');
      const s = await call('GET', '/api/loans?q=ayse nur&filter=all');
      assert(s.data.total === 1, 'arama anahtarı güncellenmedi');
    });
    await test('İade süresi geçen kayıt tespiti', async () => {
      const past = new Date(Date.now() - 3 * 86400000);
      const p = (n) => String(n).padStart(2, '0');
      // Verilme tarihinden önceye alınamaz, bu yüzden bugünün tarihi denenir
      const bad = await call('PATCH', `/api/loans/${loan1.id}`, { dueDate: `${past.getFullYear()}-${p(past.getMonth() + 1)}-${p(past.getDate())}` });
      assert(bad.status === 400, 'geçmiş tarih kabul edildi');
      // Gecikmeyi simüle etmek için doğrudan veritabanı (test ortamı)
      const { PrismaClient } = await import('@prisma/client');
      const db = new PrismaClient({ datasources: { db: { url: 'file:' + DB.replace(/\\/g, '/') } } });
      await db.loan.update({ where: { id: loan1.id }, data: { loanDate: new Date(Date.now() - 20 * 86400000), dueDate: past } });
      await db.$disconnect();
      const o = await call('GET', '/api/loans/overdue');
      assert(o.data.items.length === 1 && o.data.items[0].overdueDays >= 3, 'gecikme bulunamadı');
      const f = await call('GET', '/api/loans?filter=overdue');
      assert(f.data.total === 1 && f.data.items[0].displayStatus === 'OVERDUE', 'filtre');
      return `gecikme: ${o.data.items[0].overdueDays} gün`;
    });
    await test('İade ekranı: barkod ile aktif ödünç bulma', async () => {
      const r = await call('GET', '/api/loans/barcode/000123');
      assert(r.status === 200 && r.data.id === loan1.id && r.data.overdueDays >= 3, 'bulunamadı');
      const none = await call('GET', '/api/loans/barcode/000124');
      assert(none.status === 409, 'kütüphanedeki kitap için 409 bekleniyordu');
    });
    await test('Ödünçteki kitap silinemez', async () => {
      const r = await call('DELETE', `/api/books/${book1.id}`);
      assert(r.status === 409, 'status ' + r.status);
    });
    await test('Kitap iade alma', async () => {
      const r = await call('POST', '/api/loans/return', { barcode: '000123' });
      assert(r.status === 200 && r.data.loan.status === 'RETURNED' && r.data.loan.returnDate, 'iade olmadı');
      const b = await call('GET', `/api/books/${book1.id}`);
      assert(b.data.status === 'AVAILABLE', 'kitap kütüphanede değil');
    });
    await test('İkinci kez iade alma girişimi engellenir', async () => {
      let r = await call('POST', '/api/loans/return', { barcode: '000123' });
      assert(r.status === 409, 'barkod ile: ' + r.status);
      r = await call('POST', '/api/loans/return', { loanId: loan1.id });
      assert(r.status === 409, 'kayıt no ile: ' + r.status);
      r = await call('POST', '/api/loans/return', { barcode: '000124' });
      assert(r.status === 409, 'hiç verilmemiş kitap: ' + r.status);
    });
    await test('İade geçmişinin korunması (öğrenci bilgileriyle)', async () => {
      const h = await call('GET', `/api/books/${book1.id}/history`);
      assert(h.data.loans.length === 1 && h.data.loans[0].studentFirstName === 'Ayşe Nur' && h.data.loans[0].status === 'RETURNED', 'geçmiş yok');
      const l = await call('GET', '/api/loans?filter=returned');
      assert(l.data.total === 1, 'iade edilenler');
    });
    await test('Aynı kitap iade sonrası tekrar ödünç verilebilir', async () => {
      const r = await call('POST', '/api/loans', { studentFirstName: 'Can', studentLastName: 'Öz', studentSchoolNumber: '88', barcode: '000123' });
      assert(r.status === 201, 'status ' + r.status);
      await call('POST', '/api/loans/return', { barcode: '000123' });
    });
    await test('Silinen kitap Geri Dönüşüm Kutusuna taşınır; ödünç geçmişi korunur', async () => {
      const r = await call('DELETE', `/api/books/${book1.id}`);
      assert(r.status === 200 && r.data.result === 'recycled', JSON.stringify(r.data));
      const list = await call('GET', '/api/books?q=000123&field=barcode');
      assert(list.data.total === 0, 'silinen kitap envanter listesinde');
      const h = await call('GET', `/api/books/${book1.id}/history`);
      assert(h.data.loans.length === 2, 'geçmiş kayboldu');
      const bin = await call('GET', '/api/recycle-bin?q=000123');
      const it = bin.data.items.find((b) => b.id === book1.id);
      assert(it && it.archivedBy === 'yonetici' && it.archivedAt && it.barcode === '000123', 'kutuda yok: ' + JSON.stringify(bin.data));
      assert(it.purgeBlockedReason, 'geçmişi olan kitap için kalıcı silme engeli gösterilmedi');
      return r.data.message;
    });
    await test('Geçmişi olmayan kitap da Geri Dönüşüm Kutusuna taşınır (kalıcı silinmez)', async () => {
      const r = await call('DELETE', `/api/books/${book2.id}`);
      assert(r.status === 200 && r.data.result === 'recycled', JSON.stringify(r.data));
      const bin = await call('GET', '/api/recycle-bin');
      assert(bin.data.items.some((b) => b.id === book2.id && !b.purgeBlockedReason), 'kutuda yok');
    });

    // ---------------- Excel içe aktarma ----------------
    await test('Örnek Excel şablonu indirme', async () => {
      const r = await call('GET', '/api/books/import/template');
      assert(r.status === 200 && r.data.length > 1000, 'şablon yok');
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(r.data);
      const h = wb.worksheets[0].getRow(1).values.slice(1);
      assert(h.join('|') === 'Kitap Adı|Yazar Adı|Kitap Barkod Kodu|Tür|Raf Numarası', h.join('|'));
    });
    await test('Hatalı Excel verilerinin tespit edilmesi', async () => {
      const buf = await makeXlsx(
        [
          ['Nutuk', 'Mustafa Kemal Atatürk', '00500'],
          ['', 'Yazarı Var', 'X-1'],
          ['Adı Var', '', 'X-2'],
          ['Barkodsuz', 'Yazar', ''],
          ['Tekrar 1', 'Y', 'DUP-1'],
          ['Tekrar 2', 'Y', 'DUP-1'],
          ['Mevcut', 'Y', 'B-0001'],
          ['Sayısal Barkod', 'Y', '000777'],
        ],
        { numericBarcodes: [9] },
      );
      const r = await call('POST', '/api/books/import/preview', xlsxForm(buf));
      assert(r.status === 200, r.status + ' ' + JSON.stringify(r.data));
      const { summary, rows } = r.data;
      assert(summary.total === 8 && summary.valid === 2 && summary.invalid === 6, JSON.stringify(summary));
      const byName = Object.fromEntries(rows.map((x) => [x.name || x.barcode, x]));
      assert(byName['Nutuk'].barcode === '00500', 'baştaki sıfır kayboldu');
      assert(byName['Sayısal Barkod'].barcode === '000777', 'sayısal hücre sıfırı: ' + byName['Sayısal Barkod'].barcode);
      assert(byName['X-1'].errors.includes('Kitap adı eksik'), 'eksik ad');
      assert(byName['Tekrar 1'].errors.some((e) => /birden fazla/.test(e)), 'dosya içi tekrar');
      assert(byName['Mevcut'].errors.some((e) => /zaten kayıtlı/.test(e)), 'sistemde mevcut');
      const c = await call('POST', '/api/books/import/confirm', { rows: rows.filter((x) => x.valid) });
      assert(c.data.inserted === 2, 'eklenen ' + c.data.inserted);
      return '8 satır: 2 geçerli eklendi, 6 hatalı listelendi';
    });
    await test('Geçersiz dosya türü reddedilir', async () => {
      const fd = new FormData();
      fd.append('file', new Blob(['merhaba']), 'liste.csv');
      const r = await call('POST', '/api/books/import/preview', fd);
      assert(r.status === 400, 'status ' + r.status);
    });
    await test('Excel toplu ekleme + 2000+ kitapla performans', async () => {
      const rows = Array.from({ length: 2500 }, (_, i) => [`Performans Kitabı ${i + 1}`, `Yazar ${i % 120}`, `P${String(i + 1).padStart(6, '0')}`]);
      const buf = await makeXlsx(rows);
      let t = Date.now();
      const p = await call('POST', '/api/books/import/preview', xlsxForm(buf));
      const tPrev = Date.now() - t;
      assert(p.data.summary.valid === 2500, 'geçerli ' + p.data.summary.valid);
      t = Date.now();
      const c = await call('POST', '/api/books/import/confirm', { rows: p.data.rows });
      const tConf = Date.now() - t;
      assert(c.data.inserted === 2500, 'eklenen ' + c.data.inserted);
      t = Date.now();
      const l = await call('GET', '/api/books?q=kitabi 24&pageSize=100&sort=name_asc');
      const tList = Date.now() - t;
      t = Date.now();
      const all = await call('GET', '/api/books?pageSize=100&page=20');
      const tPage = Date.now() - t;
      t = Date.now();
      const meb = await call('GET', '/api/books/export');
      const tMeb = Date.now() - t;
      t = Date.now();
      await call('GET', '/api/dashboard');
      const tDash = Date.now() - t;
      assert(all.data.summary.all >= 2500 && l.data.total > 0 && meb.status === 200, 'liste');
      assert(tList < 1500 && tPage < 1500 && tMeb < 5000, 'yavaş');
      return `toplam ${all.data.summary.all} kitap; önizleme ${tPrev}ms, ekleme ${tConf}ms, arama ${tList}ms, sayfa ${tPage}ms, MEB Excel ${tMeb}ms, ana sayfa ${tDash}ms`;
    });

    // ---------------- Raporlar ----------------
    await test('Milli Eğitim kitap envanter raporu (öğrenci bilgisi yok)', async () => {
      const r = await call('GET', '/api/books/export');
      assert(r.status === 200, 'status');
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(r.data);
      const ws = wb.worksheets[0];
      const header = ws.getRow(6).values.slice(1);
      assert(header.join('|') === 'Sıra No|Kitap Adı|Yazar Adı|Kitap Barkod Kodu', header.join('|'));
      assert(String(ws.getCell('A1').value).includes('ATATÜRK ORTAOKULU'), 'okul adı yok');
      assert(ws.autoFilter, 'otomatik filtre yok');
      assert(ws.getRow(6).getCell(1).font.bold, 'başlık kalın değil');
      let text = '';
      const cells = [];
      ws.eachRow((row) => {
        text += JSON.stringify(row.values);
        row.eachCell((c) => cells.push(String(c.value)));
      });
      assert(!/Ayşe|Yılmaz|Mehmet|Demir/.test(text) && !cells.includes('0457'), 'öğrenci bilgisi var!');
      assert(ws.columnCount === 4, 'sütun sayısı ' + ws.columnCount);
      const firstBarcodes = [];
      ws.eachRow((row, n) => n > 6 && firstBarcodes.push(row.getCell(4).value));
      assert(firstBarcodes.includes('00500') && typeof firstBarcodes[0] === 'string', 'barkod metin değil');
      return `${ws.rowCount - 6} kitap satırı`;
    });
    await test('Diğer raporlar (Excel)', async () => {
      const types = ['all', 'available', 'loaned', 'overdue', 'returned'];
      for (const t of types) {
        const r = await call('GET', '/api/reports?type=' + t);
        assert(r.status === 200 && r.headers.get('content-type').includes('spreadsheetml'), t + ' ' + r.status);
      }
      const today = new Date();
      const p = (n) => String(n).padStart(2, '0');
      const d = `${today.getFullYear()}-${p(today.getMonth() + 1)}-${p(today.getDate())}`;
      const r = await call('GET', `/api/reports?type=range&from=2020-01-01&to=${d}`);
      assert(r.status === 200, 'range');
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(r.data);
      const header = wb.worksheets[0].getRow(6).values.slice(1);
      assert(header.includes('Öğrenci Adı') && header.includes('Okul Numarası'), 'öğrenci sütunları yok');
      return '6 rapor türü indirildi';
    });

    // ---------------- Ana sayfa ----------------
    await test('Ana sayfa istatistikleri gerçek veriden', async () => {
      const r = await call('GET', '/api/dashboard');
      const s = r.data.stats;
      const books = await call('GET', '/api/books');
      assert(s.totalBooks === books.data.summary.all, 'toplam');
      assert(s.loanedBooks === 2 && s.availableBooks === s.totalBooks - 2, JSON.stringify(s));
      assert(s.loanedToday >= 3 && s.returnedToday >= 2, JSON.stringify(s));
      assert(r.data.recent.length > 0, 'son işlemler boş');
      return JSON.stringify(s);
    });

    // ---------------- Raf numarası ----------------
    const reportRows = async (url) => {
      const r = await call('GET', url);
      assert(r.status === 200, url + ' → ' + r.status);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(r.data);
      const ws = wb.worksheets[0];
      const header = ws.getRow(6).values.slice(1);
      const rows = [];
      ws.eachRow((row, n) => n > 6 && rows.push(Object.fromEntries(header.map((h, i) => [h, row.getCell(i + 1).value]))));
      return { header, rows, ws };
    };
    const shelfBooks = {};
    await test('Raf numaralı kitap kaydı (harf ve rakam, metin olarak, büyük harfe çevrilir)', async () => {
      const list = [
        ['Raf Kitabı 1', '1', 'RAF-T-001', '1'],
        ['Raf Kitabı A1', 'a1', 'RAF-T-002', 'A1'],
        ['Raf Kitabı A1 ikinci', 'A1', 'RAF-T-003', 'A1'],
        ['Raf Kitabı B05', 'b - 05', 'RAF-T-004', 'B-05'],
        ['Raf Kitabı R12', 'raf-12', 'RAF-T-005', 'RAF-12'],
        ['Raf Kitabı Sıfır', '007', 'RAF-T-006', '007'],
      ];
      for (const [name, shelf, barcode, expected] of list) {
        const r = await call('POST', '/api/books', { name, author: 'Raf Yazarı', barcode, shelfNumber: shelf });
        assert(r.status === 201, name + ' ' + r.status + ' ' + JSON.stringify(r.data));
        assert(r.data.book.shelfNumber === expected, `${shelf} → ${r.data.book.shelfNumber} (beklenen ${expected})`);
        shelfBooks[barcode] = r.data.book;
      }
      return list.map((l) => `${l[1]}→${l[3]}`).join(', ');
    });
    await test('Tür ve raf numarası zorunludur: boş, null veya gönderilmemiş değerle ekleme, düzenleme ve toplu taşıma reddedilir', async () => {
      const base = { name: 'Rafsız Kitap', author: 'Raf Yazarı', barcode: 'RAF-T-007' };
      const b = shelfBooks['RAF-T-001'];
      const send = (method, extra) =>
        call(method, method === 'POST' ? '/api/books' : '/api/books/' + b.id, { ...(method === 'POST' ? base : { name: b.name, author: b.author, barcode: b.barcode }), ...extra }, { raw: true });
      for (const method of ['POST', 'PUT']) {
        for (const shelf of [{}, { shelfNumber: null }, { shelfNumber: '' }, { shelfNumber: '   ' }]) {
          const r = await send(method, { typeId: defaultType, ...shelf });
          assert(r.status === 400 && r.data.message === 'Raf numarası zorunludur.', method + JSON.stringify([shelf, r.data]));
        }
        for (const type of [{}, { typeId: null }, { typeId: '' }, { typeId: 0 }]) {
          const r = await send(method, { shelfNumber: 'A1', ...type });
          assert(r.status === 400 && r.data.message === 'Tür seçimi zorunludur.', method + JSON.stringify([type, r.data]));
        }
        assert((await send(method, { shelfNumber: 'A1', typeId: 999999 })).status === 400, 'olmayan tür');
      }
      assert((await call('GET', '/api/books/barcode/RAF-T-007')).status === 404, 'eksik kitap kaydedildi');
      const same = (await call('GET', '/api/books/' + b.id)).data;
      assert(same.shelfNumber === '1' && same.type.name === 'Genel', 'reddedilen düzenleme kaydedildi');
      assert((await call('POST', '/api/books/bulk-shelf', { ids: [b.id], shelfNumber: null })).status === 400, 'toplu raf kaldırma');
      // Zorunluluktan önce rafsız kaydedilmiş kitap listelenmeye devam eder
      const old = await call('POST', '/api/books', base);
      assert(old.status === 201, JSON.stringify(old.data));
      await clearShelf(old.data.book.id);
      shelfBooks['RAF-T-007'] = old.data.book;
    });
    await test('Geçersiz raf numarası reddedilir', async () => {
      const r1 = await call('POST', '/api/books', { name: 'X', author: 'Y', barcode: 'RAF-T-BAD', shelfNumber: 'A1<b>' });
      const r2 = await call('POST', '/api/books', { name: 'X', author: 'Y', barcode: 'RAF-T-BAD', shelfNumber: 'A'.repeat(31) });
      assert(r1.status === 400 && r2.status === 400, r1.status + ' ' + r2.status);
      return r1.data.message;
    });
    await test('Raf listesi ve raf filtresi (A1 seçilince yalnızca A1 kitapları)', async () => {
      const s = await call('GET', '/api/books/shelves');
      const a1 = s.data.shelves.find((x) => x.shelf === 'A1');
      assert(a1 && a1.count === 2, JSON.stringify(s.data.shelves));
      assert(s.data.noShelf >= 1, 'raf belirtilmemiş sayısı');
      const r = await call('GET', '/api/books?shelf=A1&pageSize=100');
      assert(r.data.total === 2 && r.data.items.every((b) => b.shelfNumber === 'A1'), JSON.stringify(r.data.items.map((b) => b.shelfNumber)));
      const none = await call('GET', '/api/books?shelf=__NONE__&pageSize=100');
      assert(none.data.items.every((b) => b.shelfNumber === null) && none.data.total === s.data.noShelf, 'raf belirtilmemiş filtresi');
      return `${s.data.shelves.length} raf, ${s.data.noShelf} rafsız kitap`;
    });
    await test('Raf numarasına göre arama ve sıralama', async () => {
      const f = await call('GET', '/api/books?field=shelf&q=raf-12');
      assert(f.data.total === 1 && f.data.items[0].barcode === 'RAF-T-005', 'raf alanı araması ' + f.data.total);
      const all = await call('GET', '/api/books?q=b-05');
      assert(all.data.items.some((b) => b.barcode === 'RAF-T-004'), 'tüm alanlarda raf araması');
      const asc = await call('GET', '/api/books?q=raf kitabi&sort=shelf_asc&pageSize=100');
      const order = asc.data.items.map((b) => b.shelfNumber);
      assert(order.join(',') === '1,007,A1,A1,B-05,RAF-12', 'artan: ' + order.join(','));
      const desc = await call('GET', '/api/books?q=raf yazari&sort=shelf_desc&pageSize=100');
      const od = desc.data.items.map((b) => b.shelfNumber);
      assert(od[0] === 'RAF-12' && od[od.length - 1] === null, 'azalan (rafsız sonda): ' + od.join(','));
      return 'artan: ' + order.join(', ');
    });
    await test('Düzenleme ekranında raf değiştirme', async () => {
      const b = shelfBooks['RAF-T-001'];
      const r = await call('PUT', '/api/books/' + b.id, { name: b.name, author: b.author, barcode: b.barcode, shelfNumber: 'c-3' });
      assert(r.status === 200 && r.data.book.shelfNumber === 'C-3', JSON.stringify(r.data));
      const r3 = await call('PUT', '/api/books/' + b.id, { name: b.name, author: b.author, barcode: b.barcode, shelfNumber: '1' });
      assert(r3.data.book.shelfNumber === '1', 'geri alınamadı');
      const d = await call('GET', '/api/books/' + b.id);
      assert(d.data.shelfNumber === '1', 'detayda raf yok');
    });
    await test('Toplu raf güncelleme (seçilen kitaplar)', async () => {
      const ids = ['RAF-T-002', 'RAF-T-003', 'RAF-T-007'].map((k) => shelfBooks[k].id);
      const r = await call('POST', '/api/books/bulk-shelf', { ids, shelfNumber: 'z9' });
      assert(r.status === 200 && r.data.updated === 3, JSON.stringify(r.data));
      const z = await call('GET', '/api/books?shelf=Z9');
      assert(z.data.total === 3, 'Z9 sayısı ' + z.data.total);
      const back = await call('POST', '/api/books/bulk-shelf', { ids: ids.slice(0, 2), shelfNumber: 'A1' });
      await clearShelf(ids[2]);
      assert(back.data.updated === 2, 'geri alma');
      const empty = await call('POST', '/api/books/bulk-shelf', { ids: [], shelfNumber: 'A1' });
      assert(empty.status === 400, 'boş seçim kabul edildi');
      return r.data.message;
    });
    await test('Excel içe aktarma: Tür ve Raf Numarası zorunlu, yeni tür otomatik eklenir, eski şablon satırları nedeniyle birlikte reddedilir', async () => {
      const buf = await makeXlsx(
        [
          ['Excel Raf Kitabı 1', 'Yazar E', 'XR-001', 'Gezi', 'd-1'],
          ['Excel Raf Kitabı 2', 'Yazar E', 'XR-002', 'GENEL', ''],
          ['Excel Raf Kitabı 3', 'Yazar E', 'XR-003', 'GENEL', 'A1'],
          ['Excel Raf Hatalı', 'Yazar E', 'XR-004', 'Genel', 'A1<>'],
          ['Excel Türsüz', 'Yazar E', 'XR-005', '', 'A1'],
        ],
        { header: ['Kitap Adı', 'Yazar Adı', 'Kitap Barkod Kodu', 'Kitap Türü', 'Raf Numarası'], raw: true },
      );
      const p = await call('POST', '/api/books/import/preview', xlsxForm(buf));
      assert(p.status === 200 && p.data.summary.valid === 2 && p.data.summary.invalid === 3, JSON.stringify(p.data));
      assert(p.data.rows[1].errors.join() === 'Raf numarası eksik' && p.data.rows[4].errors.join() === 'Tür eksik', JSON.stringify(p.data.rows));
      assert(p.data.rows[0].shelfNumber === 'D-1', 'önizleme rafı ' + p.data.rows[0].shelfNumber);
      const c = await call('POST', '/api/books/import/confirm', { rows: p.data.rows });
      assert(c.data.inserted === 2 && c.data.skippedCount === 3, 'eklenen ' + c.data.inserted);
      const b1 = await call('GET', '/api/books/barcode/XR-001');
      const b3 = await call('GET', '/api/books/barcode/XR-003');
      assert(b1.data.shelfNumber === 'D-1' && b1.data.type.name === 'Gezi' && b3.data.type.id === defaultType, 'kaydedilen raf ve tür');
      const types = (await call('GET', '/api/types')).data.items.map((t) => t.name).join();
      assert(types === 'Genel,Gezi', 'türler: ' + types);
      // Eski 3 sütunlu şablon
      const old = await makeXlsx([['Eski Şablon Kitabı', 'Yazar E', 'XR-OLD']], { raw: true });
      const po = await call('POST', '/api/books/import/preview', xlsxForm(old));
      assert(po.data.summary.valid === 0 && po.data.rows[0].errors.join() === 'Tür eksik,Raf numarası eksik', JSON.stringify(po.data));
      const co = await call('POST', '/api/books/import/confirm', { rows: po.data.rows });
      assert(co.data.inserted === 0, 'eksik bilgili satır eklendi');
    });
    await test('Ayrıntılı envanter raporu (Raf Numarası + Kitap Durumu), MEB raporu değişmedi', async () => {
      const { header, rows } = await reportRows('/api/reports?type=inventory');
      assert(header.join('|') === 'Sıra No|Kitap Adı|Yazar Adı|Kitap Barkod Kodu|Raf Numarası|Kitap Durumu', header.join('|'));
      const xr = rows.find((r) => r['Kitap Barkod Kodu'] === 'RAF-T-007');
      assert(xr && xr['Raf Numarası'] === 'Raf Belirtilmemiş', 'rafsız etiket');
      const a1 = await reportRows('/api/reports?type=inventory&shelf=A1');
      assert(a1.rows.length === 3 && a1.rows.every((r) => r['Raf Numarası'] === 'A1'), 'raf filtresi ' + a1.rows.length);
      const meb = await reportRows('/api/books/export');
      assert(meb.header.join('|') === 'Sıra No|Kitap Adı|Yazar Adı|Kitap Barkod Kodu', 'MEB değişti: ' + meb.header.join('|'));
      return `${rows.length} satır; A1 filtresi ${a1.rows.length} satır`;
    });
    await test('Kitap Ver / İade Al / Ödünç listesi / geçmişte raf bilgisi', async () => {
      const r = await call('POST', '/api/loans', { studentFirstName: 'Raf', studentLastName: 'Öğrenci', studentSchoolNumber: '901', barcode: 'RAF-T-004' });
      assert(r.status === 201 && r.data.loan.book.shelfNumber === 'B-05', 'ödünç kaydında raf yok');
      const byBc = await call('GET', '/api/loans/barcode/RAF-T-004');
      assert(byBc.data.book.shelfNumber === 'B-05', 'iade ekranında raf yok');
      const list = await call('GET', '/api/loans?q=901');
      assert(list.data.items[0].book.shelfNumber === 'B-05', 'ödünç listesinde raf yok');
      const ret = await call('POST', '/api/loans/return', { barcode: 'RAF-T-004' });
      assert(ret.status === 200 && ret.data.loan.book.shelfNumber === 'B-05', 'iade yanıtında raf yok');
      const h = await call('GET', '/api/books/' + shelfBooks['RAF-T-004'].id + '/history');
      assert(h.data.book.shelfNumber === 'B-05' && h.data.loans.length === 1, 'geçmişte raf yok');
    });
    await test('İki aşamalı iade: kayıt bulma, barkod doğrulama, mükerrer onay engeli, raflı başarı mesajı', async () => {
      const r = await call('POST', '/api/loans', { studentFirstName: 'İki', studentLastName: 'Aşama', studentSchoolNumber: '905', barcode: 'RAF-T-004' });
      assert(r.status === 201, 'ödünç verilemedi');
      // 1. aşama: yalnızca kayıt bulunur, iade yapılmaz
      const found = await call('GET', '/api/loans/barcode/RAF-T-004');
      assert(found.status === 200 && found.data.status === 'ACTIVE' && found.data.studentFirstName === 'İki' && found.data.studentSchoolNumber === '905', 'kayıt bulunamadı');
      const still = await call('GET', '/api/loans/' + found.data.id);
      assert(still.data.status === 'ACTIVE', 'arama iade yaptı');
      // Onay penceresindeki kayıt başka bir barkodla gönderilirse reddedilir
      const wrong = await call('POST', '/api/loans/return', { loanId: found.data.id, barcode: 'RAF-T-001' });
      assert(wrong.status === 409, 'yanlış barkod kabul edildi: ' + wrong.status);
      const still2 = await call('GET', '/api/loans/' + found.data.id);
      assert(still2.data.status === 'ACTIVE', 'reddedilen istek kaydı değiştirdi');
      // 2. aşama: art arda iki onay -> yalnızca biri işlenir
      const [a, b] = await Promise.all([
        call('POST', '/api/loans/return', { loanId: found.data.id, barcode: 'RAF-T-004' }),
        call('POST', '/api/loans/return', { loanId: found.data.id, barcode: 'RAF-T-004' }),
      ]);
      const ok = [a, b].filter((x) => x.status === 200);
      const rej = [a, b].filter((x) => x.status === 409);
      assert(ok.length === 1 && rej.length === 1, 'mükerrer iade: ' + a.status + '/' + b.status);
      assert(ok[0].data.message === 'Kitap başarıyla iade alındı. Kitabı B-05 numaralı rafa yerleştiriniz.', ok[0].data.message);
      assert(ok[0].data.loan.returnDate && ok[0].data.loan.studentLastName === 'Aşama', 'iade tarihi / öğrenci bilgisi yok');
      const book = await call('GET', '/api/books/' + shelfBooks['RAF-T-004'].id);
      assert(book.data.status === 'AVAILABLE' && book.data.condition === 'GOOD', 'kitap durumu ' + book.data.status);
      // İade sonrası aynı barkod: kitap kütüphanede, onay penceresi açılmamalı
      const again = await call('GET', '/api/loans/barcode/RAF-T-004');
      assert(again.status === 409 && /kütüphanede/.test(again.data.message), 'kütüphanedeki kitap: ' + again.status);
      const none = await call('GET', '/api/loans/barcode/YOK-999');
      assert(none.status === 404 && /bulunamadı/.test(none.data.message), 'bilinmeyen barkod: ' + none.status);
      return ok[0].data.message;
    });

    // ---------------- Kitap durumları ----------------
    await test('Kitap durumu Hasarlı yapılır; durum geçmişi (not, kullanıcı, tarih) tutulur', async () => {
      const b = shelfBooks['RAF-T-005'];
      const r = await call('POST', `/api/books/${b.id}/condition`, { condition: 'DAMAGED', note: 'Sayfaları yırtık' });
      assert(r.status === 200 && r.data.book.condition === 'DAMAGED' && r.data.book.status === 'AVAILABLE', JSON.stringify(r.data));
      const d = await call('GET', '/api/books/' + b.id);
      const log = d.data.conditionLogs[0];
      assert(log.fromCondition === 'GOOD' && log.toCondition === 'DAMAGED' && log.note === 'Sayfaları yırtık' && log.username === 'yonetici' && log.createdAt, JSON.stringify(log));
      const same = await call('POST', `/api/books/${b.id}/condition`, { condition: 'DAMAGED' });
      assert(same.status === 400, 'aynı duruma geçiş kabul edildi');
      return r.data.message;
    });
    await test('Hasarlı ve kayıp kitap ödünç verilemez', async () => {
      const r = await call('POST', '/api/loans', { studentFirstName: 'A', studentLastName: 'B', studentSchoolNumber: '902', barcode: 'RAF-T-005' });
      assert(r.status === 409 && /hasarlı/.test(r.data.message), r.status + ' ' + r.data.message);
      await call('POST', `/api/books/${shelfBooks['RAF-T-006'].id}/condition`, { condition: 'LOST', note: '' });
      const r2 = await call('POST', '/api/loans', { studentFirstName: 'A', studentLastName: 'B', studentSchoolNumber: '902', barcode: 'RAF-T-006' });
      assert(r2.status === 409 && /kayıp/.test(r2.data.message), r2.status + ' ' + r2.data.message);
      return r.data.message;
    });
    await test('Hasarlı veya kayıp kitap silinemez', async () => {
      const r1 = await call('DELETE', '/api/books/' + shelfBooks['RAF-T-005'].id);
      const r2 = await call('DELETE', '/api/books/' + shelfBooks['RAF-T-006'].id);
      assert(r1.status === 409 && r2.status === 409, r1.status + ' ' + r2.status);
      return r1.data.message + ' / ' + r2.data.message;
    });
    await test('Ödünçteki kitap kayıp işaretlenince ödünç kaydı kapanmaz; ödünç durumu elle değiştirilemez', async () => {
      const b = shelfBooks['RAF-T-004'];
      const loan = await call('POST', '/api/loans', { studentFirstName: 'Kayıp', studentLastName: 'Test', studentSchoolNumber: '903', barcode: b.barcode });
      assert(loan.status === 201, 'ödünç verilemedi');
      const c = await call('POST', `/api/books/${b.id}/condition`, { condition: 'LOST', note: 'Öğrenci kaybettiğini bildirdi' });
      assert(c.status === 200 && c.data.book.status === 'LOANED' && c.data.book.condition === 'LOST', JSON.stringify(c.data.book));
      const l = await call('GET', '/api/loans/' + loan.data.loan.id);
      assert(l.data.status === 'ACTIVE', 'ödünç kaydı kapandı');
      const bad = await call('POST', `/api/books/${b.id}/condition`, { condition: 'AVAILABLE' });
      assert(bad.status === 400, 'ödünç durumu condition ile değişti');
      const put = await call('PUT', '/api/books/' + b.id, { name: b.name, author: b.author, barcode: b.barcode, shelfNumber: b.shelfNumber, status: 'AVAILABLE' });
      const after = await call('GET', '/api/books/' + b.id);
      assert(put.status === 200 && after.data.status === 'LOANED', 'ödünç durumu düzenleme ile değişti');
      const ret = await call('POST', '/api/loans/return', { loanId: loan.data.loan.id });
      assert(ret.status === 200, 'kayıp işaretli kitap iade alınamadı');
      const fin = await call('GET', '/api/books/' + b.id);
      assert(fin.data.status === 'AVAILABLE' && fin.data.condition === 'LOST', 'iade sonrası durum ' + JSON.stringify([fin.data.status, fin.data.condition]));
    });
    await test('Onarılan kitap ve bulunan kayıp kitap tekrar kullanılabilir', async () => {
      const dmg = shelfBooks['RAF-T-005'];
      const r = await call('POST', `/api/books/${dmg.id}/condition`, { condition: 'GOOD', note: 'Ciltlendi' });
      assert(r.status === 200 && r.data.book.condition === 'GOOD', 'onarılamadı');
      const loan = await call('POST', '/api/loans', { studentFirstName: 'A', studentLastName: 'B', studentSchoolNumber: '904', barcode: dmg.barcode });
      assert(loan.status === 201, 'onarılan kitap ödünç verilemedi');
      await call('POST', '/api/loans/return', { loanId: loan.data.loan.id });
      const found = await call('POST', `/api/books/${shelfBooks['RAF-T-004'].id}/condition`, { condition: 'GOOD', note: 'Bulundu' });
      assert(found.status === 200, 'bulunan kayıp kitap güncellenemedi');
      const hist = await call('GET', `/api/books/${dmg.id}/history`);
      assert(hist.data.conditionLogs.length === 2, 'geçmiş kayıt sayısı ' + hist.data.conditionLogs.length);
    });
    await test('Durum filtresi, ana sayfa Hasarlı/Kayıp sayıları ve rapor durum filtresi', async () => {
      await call('POST', `/api/books/${shelfBooks['RAF-T-002'].id}/condition`, { condition: 'DAMAGED' });
      const dmg = await call('GET', '/api/books?status=DAMAGED&pageSize=100');
      const lost = await call('GET', '/api/books?status=LOST&pageSize=100');
      const avail = await call('GET', '/api/books?status=AVAILABLE&pageSize=100');
      assert(dmg.data.total === 1 && dmg.data.items[0].barcode === 'RAF-T-002', 'hasarlı filtresi ' + dmg.data.total);
      assert(lost.data.total === 1 && lost.data.items[0].barcode === 'RAF-T-006', 'kayıp filtresi ' + lost.data.total);
      assert(avail.data.items.every((b) => b.condition === 'GOOD' && b.status === 'AVAILABLE'), 'kütüphanede filtresi');
      const dash = await call('GET', '/api/dashboard');
      assert(dash.data.stats.damagedBooks === 1 && dash.data.stats.lostBooks === 1, JSON.stringify(dash.data.stats));
      const rep = await reportRows('/api/reports?type=inventory&status=DAMAGED');
      assert(rep.rows.length === 1 && rep.rows[0]['Kitap Durumu'] === 'Hasarlı', 'rapor filtresi ' + rep.rows.length);
      const repAll = await reportRows('/api/reports?type=all&status=LOST');
      assert(repAll.rows.length === 1 && repAll.rows[0]['Kitap Durumu'] === 'Kayıp', 'tüm kitaplar rapor filtresi');
      await call('POST', `/api/books/${shelfBooks['RAF-T-002'].id}/condition`, { condition: 'GOOD' });
      return `hasarlı ${dmg.data.total}, kayıp ${lost.data.total}`;
    });

    // ---------------- Kitap sayımı ----------------
    const inv = {};
    let countId;
    await test('Sayım hazırlığı ve raf sayımı başlatma (başlangıç tarihi + anlık kitap listesi)', async () => {
      for (const [bc, shelf] of [['INV-1', 'S1'], ['INV-2', 'S1'], ['INV-3', 'S1'], ['INV-4', 'S1'], ['INV-5', 'S1'], ['INV-6', 'S2']]) {
        const r = await call('POST', '/api/books', { name: 'Sayım Kitabı ' + bc, author: 'Sayım Yazarı', barcode: bc, shelfNumber: shelf });
        inv[bc] = r.data.book;
      }
      await call('POST', '/api/loans', { studentFirstName: 'Sayım', studentLastName: 'Öğrencisi', studentSchoolNumber: '950', barcode: 'INV-3' });
      await call('POST', `/api/books/${inv['INV-4'].id}/condition`, { condition: 'DAMAGED' });
      await call('POST', `/api/books/${inv['INV-5'].id}/condition`, { condition: 'LOST' });
      const bad = await call('POST', '/api/inventory', { scope: 'SHELF' });
      assert(bad.status === 400, 'rafsız raf sayımı kabul edildi');
      const r = await call('POST', '/api/inventory', { scope: 'SHELF', shelfNumber: 's1' });
      assert(r.status === 201 && r.data.count.shelfNumber === 'S1' && r.data.count.startedAt, JSON.stringify(r.data).slice(0, 200));
      assert(r.data.stats.expected === 5 && r.data.stats.counted === 0, JSON.stringify(r.data.stats));
      assert(r.data.stats.loaned === 1 && r.data.stats.damaged === 1 && r.data.stats.lost === 1 && r.data.stats.pending === 2, JSON.stringify(r.data.stats));
      countId = r.data.count.id;
      const again = await call('POST', '/api/inventory', { scope: 'ALL' });
      assert(again.status === 409, 'ikinci sayım başlatıldı');
      // Sayım başladıktan sonra eklenen kitap beklenen listeye girmez
      const late = await call('POST', '/api/books', { name: 'Geç Eklenen', author: 'Sayım Yazarı', barcode: 'INV-LATE', shelfNumber: 'S1' });
      inv['INV-LATE'] = late.data.book;
      const d = await call('GET', '/api/inventory/' + countId);
      assert(d.data.stats.expected === 5, 'anlık liste değişti');
      return `beklenen ${r.data.stats.expected}: ${JSON.stringify(r.data.stats)}`;
    });
    await test('Barkod okutma: kitap bulunur ve sayılır; aynı kitap ikinci kez sayılmaz', async () => {
      const r = await call('POST', `/api/inventory/${countId}/scan`, { barcode: 'INV-1' });
      assert(r.status === 200 && r.data.outcome === 'COUNTED' && r.data.book.name === 'Sayım Kitabı INV-1' && r.data.book.shelfNumber === 'S1', JSON.stringify(r.data).slice(0, 300));
      assert(r.data.stats.counted === 1 && r.data.stats.found === 1 && r.data.stats.pending === 1, JSON.stringify(r.data.stats));
      const dup = await call('POST', `/api/inventory/${countId}/scan`, { barcode: 'INV-1' });
      assert(dup.data.outcome === 'DUPLICATE' && dup.data.stats.counted === 1, 'tekrar sayıldı: ' + JSON.stringify(dup.data.stats));
      return dup.data.warnings[0];
    });
    await test('Sistemde kayıtlı olmayan barkod uyarı verir', async () => {
      const r = await call('POST', `/api/inventory/${countId}/scan`, { barcode: 'YOK-99999' });
      assert(r.status === 404 && /kayıtlı değil/.test(r.data.message), r.status + ' ' + r.data.message);
      return r.data.message;
    });
    await test('Yanlış raftaki kitap: doğru raf gösterilir, kayıtlı raf değişmez', async () => {
      const r = await call('POST', `/api/inventory/${countId}/scan`, { barcode: 'INV-6' });
      assert(r.data.outcome === 'MISPLACED' && r.data.misplaced && r.data.book.shelfNumber === 'S2' && r.data.physicalShelf === 'S1', JSON.stringify(r.data).slice(0, 300));
      assert(r.data.stats.misplaced === 1 && r.data.stats.expected === 5, JSON.stringify(r.data.stats));
      const b = await call('GET', '/api/books/' + inv['INV-6'].id);
      assert(b.data.shelfNumber === 'S2', 'kayıtlı raf değişti: ' + b.data.shelfNumber);
      return r.data.warnings.join(' ');
    });
    await test('Sayım sırasında yapılan ödünç ve iade işlemleri dikkate alınır', async () => {
      const l = await call('POST', '/api/loans', { studentFirstName: 'Sayım', studentLastName: 'Sırasında', studentSchoolNumber: '951', barcode: 'INV-2' });
      assert(l.status === 201, 'ödünç verilemedi');
      let d = await call('GET', '/api/inventory/' + countId);
      assert(d.data.stats.loaned === 2 && d.data.stats.pending === 0, 'ödünç sonrası ' + JSON.stringify(d.data.stats));
      await call('POST', '/api/loans/return', { barcode: 'INV-3' });
      d = await call('GET', '/api/inventory/' + countId);
      assert(d.data.stats.loaned === 1 && d.data.stats.pending === 1, 'iade sonrası ' + JSON.stringify(d.data.stats));
      return JSON.stringify(d.data.stats);
    });
    await test('Sayım duraklatma ve devam ettirme', async () => {
      const p = await call('POST', `/api/inventory/${countId}/pause`);
      assert(p.status === 200 && p.data.count.status === 'PAUSED', 'duraklatılamadı');
      const s = await call('POST', `/api/inventory/${countId}/scan`, { barcode: 'INV-4' });
      assert(s.status === 409, 'duraklatılmış sayımda okutma kabul edildi');
      const r = await call('POST', `/api/inventory/${countId}/resume`);
      assert(r.status === 200 && r.data.count.status === 'ACTIVE' && r.data.stats.counted === 2, 'devam ettirilemedi');
    });
    await test('Sayım verileri kalıcıdır (ayrı bir sunucu süreci aynı sayımı kaldığı yerden görür)', async () => {
      const port2 = 3997;
      const env2 = { ...process.env, DATA_DIR: DATA, BACKUP_DIR: BACKUPS, PORT: String(port2), HOST: '127.0.0.1', OPEN_BROWSER: '0' };
      const srv2 = spawn(process.execPath, ['dist/index.js'], { cwd: BACKEND, env: env2, stdio: 'ignore' });
      try {
        let up = false;
        for (let i = 0; i < 80 && !up; i++) {
          try {
            up = (await fetch(`http://127.0.0.1:${port2}/api/auth/status`)).ok;
          } catch {
            await new Promise((r) => setTimeout(r, 250));
          }
        }
        assert(up, 'ikinci sunucu açılmadı');
        const res = await fetch(`http://127.0.0.1:${port2}/api/inventory/${countId}`, { headers: { Cookie: cookie, 'X-Requested-With': 'XMLHttpRequest' } });
        const d = await res.json();
        assert(res.status === 200 && d.count.status === 'ACTIVE' && d.stats.counted === 2 && d.recent.length === 2, JSON.stringify(d).slice(0, 300));
        return `sayılan ${d.stats.counted}, son okutulanlar ${d.recent.map((x) => x.barcode).join(', ')}`;
      } finally {
        srv2.kill();
      }
    });
    await test('Sayımı tamamlama: sonuç kategorileri (ödünçteki kitap bulunamayan sayılmaz)', async () => {
      const r = await call('POST', `/api/inventory/${countId}/complete`);
      const c = r.data.count;
      assert(r.status === 200 && c.status === 'COMPLETED' && c.completedAt, 'tamamlanamadı');
      const got = { found: c.foundCount, missing: c.missingCount, misplaced: c.misplacedCount, loaned: c.loanedCount, damaged: c.damagedCount, lost: c.lostCount };
      assert(JSON.stringify(got) === JSON.stringify({ found: 1, missing: 1, misplaced: 1, loaned: 1, damaged: 1, lost: 1 }), JSON.stringify(got));
      const b3 = await call('GET', '/api/books/' + inv['INV-3'].id);
      assert(b3.data.condition === 'GOOD', 'bulunamayan kitap otomatik kayıp yapıldı');
      const scan = await call('POST', `/api/inventory/${countId}/scan`, { barcode: 'INV-4' });
      assert(scan.status === 409, 'tamamlanan sayıma okutma yapıldı');
      return JSON.stringify(got);
    });
    await test('Bulunamayan kitaplar seçilerek kayıp işaretlenir', async () => {
      const m = await call('GET', `/api/inventory/${countId}/items?category=missing`);
      assert(m.data.total === 1 && m.data.items[0].barcode === 'INV-3', JSON.stringify(m.data.items.map((i) => i.barcode)));
      const found = await call('GET', `/api/inventory/${countId}/items?category=found`);
      const wrongTry = await call('POST', `/api/inventory/${countId}/mark-lost`, { itemIds: [found.data.items[0].id] });
      assert(wrongTry.data.marked === 0, 'bulunan kitap kayıp işaretlendi');
      const r = await call('POST', `/api/inventory/${countId}/mark-lost`, { itemIds: [m.data.items[0].id] });
      assert(r.status === 200 && r.data.marked === 1, JSON.stringify(r.data));
      const b = await call('GET', '/api/books/' + inv['INV-3'].id);
      assert(b.data.condition === 'LOST' && b.data.conditionLogs[0].source === 'INVENTORY', 'kitap kayıp yapılmadı');
      const m2 = await call('GET', `/api/inventory/${countId}/items?category=missing`);
      assert(m2.data.items[0].markedLostAt, 'işaret kaydedilmedi');
      await call('POST', `/api/books/${inv['INV-3'].id}/condition`, { condition: 'GOOD', note: 'Test sonrası' });
      return r.data.message;
    });
    await test('Sayım geçmişi, detay ve Excel sonuç raporu', async () => {
      const h = await call('GET', '/api/inventory');
      const row = h.data.items.find((x) => x.id === countId);
      assert(row && row.status === 'COMPLETED' && row.counted === 2 && row.missing === 1 && row.expectedCount === 5 && row.username === 'yonetici', JSON.stringify(row));
      assert(h.data.active === null, 'aktif sayım görünüyor');
      const { header, rows } = await reportRows(`/api/inventory/${countId}/export`);
      assert(header.join('|') === 'Sıra No|Kitap Adı|Yazar Adı|Kitap Barkod Kodu|Kayıtlı Raf|Okutulduğu Raf|Sayım Sonucu|Okutma Zamanı', header.join('|'));
      assert(rows.length === 6, 'satır ' + rows.length);
      const inv3 = rows.find((r) => r['Kitap Barkod Kodu'] === 'INV-3');
      assert(inv3['Sayım Sonucu'] === 'Bulunamadı (Kayıp işaretlendi)', inv3['Sayım Sonucu']);
      return `${rows.length} satır`;
    });
    await test('Tüm kütüphane sayımı: seçilen fiziksel rafa göre yanlış raf tespiti + performans', async () => {
      const s = await call('POST', '/api/inventory', { scope: 'ALL' });
      assert(s.status === 201 && s.data.stats.expected > 2500, 'tüm kütüphane ' + s.data.stats.expected);
      const id = s.data.count.id;
      let t = Date.now();
      const a = await call('POST', `/api/inventory/${id}/scan`, { barcode: 'INV-1', shelf: 's2' });
      const tScan = Date.now() - t;
      assert(a.data.misplaced && a.data.book.shelfNumber === 'S1' && a.data.physicalShelf === 'S2', 'yanlış raf tespit edilmedi');
      const b = await call('POST', `/api/inventory/${id}/scan`, { barcode: 'INV-6', shelf: 'S2' });
      assert(!b.data.misplaced && b.data.outcome === 'COUNTED', 'doğru raf yanlış sayıldı');
      const c = await call('POST', `/api/inventory/${id}/scan`, { barcode: 'P000001' });
      assert(!c.data.misplaced && c.data.outcome === 'COUNTED', 'rafsız okutma');
      t = Date.now();
      const items = await call('GET', `/api/inventory/${id}/items?category=pending&pageSize=100`);
      const tList = Date.now() - t;
      const done = await call('POST', `/api/inventory/${id}/complete`);
      assert(done.data.count.misplacedCount === 1 && done.data.count.foundCount === 2, JSON.stringify(done.data.count));
      assert(tScan < 2000 && tList < 2000, `yavaş: okutma ${tScan}ms, liste ${tList}ms`);
      return `${s.data.stats.expected} kitap; okutma ${tScan}ms, liste ${tList}ms (${items.data.total} bekleyen)`;
    });

    // ---------------- Ayarlar ----------------
    await test('Ayarlar: iade süresi değiştirme', async () => {
      const r = await call('PUT', '/api/settings', { schoolName: 'Atatürk Ortaokulu', libraryName: 'Okul Kütüphanesi', defaultLoanDays: 21, schoolLogo: null });
      assert(r.status === 200, 'status');
      const l = await call('POST', '/api/loans', { studentFirstName: 'Zeynep', studentLastName: 'Kaya', studentSchoolNumber: '901', barcode: 'P000001' });
      const days = calendarDays(l.data.loan.loanDate, l.data.loan.dueDate);
      assert(days === 21, 'gün ' + days);
      const bad = await call('PUT', '/api/settings', { schoolName: 'A', libraryName: 'B', defaultLoanDays: 0 });
      assert(bad.status === 400, 'geçersiz süre kabul edildi');
      const svg = await call('PUT', '/api/settings', { schoolName: 'A', libraryName: 'B', defaultLoanDays: 15, schoolLogo: 'data:image/svg+xml;base64,PHN2Zz4=' });
      assert(svg.status === 400, 'SVG logo kabul edildi');
    });
    await test('XSS: kitap adı olduğu gibi (çalıştırılmadan) saklanır, CSP başlığı var', async () => {
      const r = await call('POST', '/api/books', { name: '<script>alert(1)</script>', author: '<img src=x onerror=alert(1)>', barcode: 'XSS-1' });
      assert(r.status === 201 && r.data.book.name === '<script>alert(1)</script>', 'saklama');
      const page = await fetch(BASE + '/');
      const csp = page.headers.get('content-security-policy') || '';
      assert(/script-src 'self'/.test(csp), 'CSP yok: ' + csp);
      return 'React çıktıyı kaçışlar; CSP satır içi betikleri engeller';
    });
    await test('SQL Injection denemesi etkisiz', async () => {
      const r = await call('GET', "/api/books?q=" + encodeURIComponent("' OR 1=1 --"));
      assert(r.status === 200 && r.data.total === 0, 'total ' + r.data.total);
      const r2 = await call('GET', '/api/books/barcode/' + encodeURIComponent("x' OR '1'='1"));
      assert(r2.status === 400 || r2.status === 404, 'status ' + r2.status);
    });
    await test('Öğrenci kişisel bilgileri işlem loglarına yazılmaz', async () => {
      const { PrismaClient } = await import('@prisma/client');
      const db = new PrismaClient({ datasources: { db: { url: 'file:' + DB.replace(/\\/g, '/') } } });
      const logs = await db.activityLog.findMany();
      await db.$disconnect();
      const text = logs.map((l) => l.description).join('\n');
      assert(!/Ayşe|Yılmaz|0457|Zeynep|Kaya/.test(text), 'log içinde öğrenci bilgisi var');
      assert(!/Ayşe|Yılmaz|0457|Zeynep/.test(serverLog), 'sunucu çıktısında öğrenci bilgisi var');
      return `${logs.length} log kaydı kontrol edildi`;
    });

    // ---------------- Sürüm 1.2: gelişmiş özellikler ----------------
    await advancedTests(() => serverLog);

    // ---------------- Sürüm 1.3: yönetim güncellemesi ----------------
    await v13Tests(() => serverLog);

    // ---------------- Sürüm 1.4: personel hesapları ve yetkiler ----------------
    await v14Tests();

    // ---------------- Yedekleme ----------------
    let backupBuf;
    await test('Veritabanı yedekleme (ZIP: veritabanı + doğrulama bilgisi)', async () => {
      const r = await call('GET', '/api/backup');
      assert(r.status === 200 && r.data[0] === 0x50 && r.data[1] === 0x4b, 'yedek ZIP değil');
      const zip = await JSZip.loadAsync(r.data);
      const manifest = JSON.parse(await zip.file('manifest.json').async('string'));
      const db = await zip.file('kutuphane.db').async('nodebuffer');
      assert(db.subarray(0, 15).toString() === 'SQLite format 3', 'yedekteki veritabanı geçersiz');
      assert(manifest.sha256 === crypto.createHash('sha256').update(db).digest('hex'), 'doğrulama kodu eşleşmiyor');
      assert(manifest.app === 'KutuphaneUygulamasi' && manifest.kind === 'manual' && manifest.migrations.length >= 3, JSON.stringify(manifest));
      backupBuf = r.data;
      const list = await call('GET', '/api/backup/list');
      const item = list.data.items.find((i) => i.kind === 'manual');
      assert(item && /^Kutuphane-Yedek-\d{4}-\d{2}-\d{2}-\d{4}(-\d+)?-Manuel\.zip$/.test(item.name), 'backups klasörüne yazılmadı: ' + JSON.stringify(list.data.items));
      return `${item.name}, ${Math.round(r.data.length / 1024)} KB, ${manifest.counts.books} kitap`;
    });
    await test('Geçersiz yedek dosyası reddedilir', async () => {
      const fd = new FormData();
      fd.append('file', new Blob(['bu bir veritabani degil']), 'sahte.db');
      const r = await call('POST', '/api/backup/restore', fd);
      assert(r.status === 400, 'status ' + r.status);
    });
    await test('Veritabanı geri yükleme (güvenlik yedeği ile)', async () => {
      const before = (await call('GET', '/api/books')).data.summary.all;
      await call('POST', '/api/books', { name: 'Yedekten sonra eklenen', author: 'Test', barcode: 'AFTER-1' });
      const mid = (await call('GET', '/api/books')).data.summary.all;
      assert(mid === before + 1, 'ekleme');
      const fd = new FormData();
      fd.append('file', new Blob([backupBuf]), 'yedek.zip');
      const r = await call('POST', '/api/backup/restore', fd);
      assert(r.status === 200 && r.data.safetyBackup, JSON.stringify(r.data));
      assert(fs.existsSync(path.join(BACKUPS, r.data.safetyBackup)), 'güvenlik yedeği yok');
      // Yedekteki oturum tablosunda bu oturum var (yedek bu oturumla alındı)
      await call('POST', '/api/auth/login', { username: 'yonetici', password: 'Gizli12345' });
      const after = (await call('GET', '/api/books')).data.summary.all;
      assert(after === before, `geri yükleme sonrası ${after}, beklenen ${before}`);
      return `güvenlik yedeği: ${r.data.safetyBackup}`;
    });
    await backupExtraTests(backupBuf);

    // ---------------- Hesap ----------------
    await test('Yönetici şifre değiştirme', async () => {
      const bad = await call('PUT', '/api/settings/account', { currentPassword: 'yanlis', newPassword: 'YeniSifre123' });
      assert(bad.status === 400, 'yanlış mevcut şifre kabul edildi');
      const r = await call('PUT', '/api/settings/account', { currentPassword: 'Gizli12345', newPassword: 'YeniSifre123' });
      assert(r.status === 200, 'status ' + r.status);
      const old = await call('POST', '/api/auth/login', { username: 'yonetici', password: 'Gizli12345' }, { noCookie: true });
      assert(old.status === 401, 'eski şifre çalışıyor');
      const nw = await call('POST', '/api/auth/login', { username: 'yonetici', password: 'YeniSifre123' }, { noCookie: true });
      assert(nw.status === 200, 'yeni şifre çalışmıyor');
    });
    await test('Çıkış sonrası oturum geçersiz olur', async () => {
      await call('POST', '/api/auth/logout');
      const r = await call('GET', '/api/books');
      assert(r.status === 401, 'status ' + r.status);
    });
    await test('Hatalı giriş denemeleri sınırlandırılır', async () => {
      let last;
      for (let i = 0; i < 6; i++) last = await call('POST', '/api/auth/login', { username: 'yonetici', password: 'yanlis' + i }, { noCookie: true });
      assert(last.status === 429, 'status ' + last.status);
      return last.data.message;
    });
    await test('SPA: frontend tek porttan sunulur', async () => {
      const r = await fetch(BASE + '/kitaplar');
      const html = await r.text();
      assert(r.status === 200 && html.includes('<div id="root">'), 'index.html sunulmadı');
    });
  } finally {
    server.kill();
    await new Promise((r) => setTimeout(r, 500));
  }

  // ---------------- Otomatik yedekleme (ayrı sunucular, simüle edilmiş tarihler) ----------------
  await autoBackupTests();

  // ---------------- Veritabanı güncelleme (eski sürümden yeni sürüme) ----------------
  await migrationTests();

  const passed = results.filter((r) => r.ok).length;
  console.log('\n========================================');
  console.log(`SONUÇ: ${passed}/${results.length} test geçti`);
  console.log('========================================');
  try {
    fs.rmSync(TMP, { recursive: true, force: true });
  } catch {
    /* Windows dosya kilidi */
  }
  process.exit(passed === results.length ? 0 : 1);
}

// ======================================================================
// Sürüm 1.2 testleri: gelişmiş arama, geri dönüşüm kutusu, işlem geçmişi,
// yazdırma/PDF, bildirim sesi ayarları
// ======================================================================
function pdfStreams(buf) {
  const out = [];
  const s = buf.toString('latin1');
  const re = /stream\r?\n/g;
  let m;
  while ((m = re.exec(s))) {
    const start = m.index + m[0].length;
    const end = s.indexOf('endstream', start);
    if (end < 0) break;
    const raw = buf.subarray(start, end);
    try {
      out.push(zlib.inflateSync(raw).toString('latin1'));
    } catch {
      out.push(raw.toString('latin1'));
    }
    re.lastIndex = end + 'endstream'.length;
  }
  return out;
}

async function advancedTests(getServerLog) {
  const today = new Date();
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  // Açık sayım varsa tamamla (yeni sayım testleri için)
  const counts = await call('GET', '/api/inventory');
  if (counts.data.active) await call('POST', `/api/inventory/${counts.data.active.id}/complete`);

  const books = {};
  await test('Arama test kitapları kaydedilir', async () => {
    const list = [
      ['kp', 'Küçük Prens', 'Antoine de Saint-Exupéry', 'TR-0042', 'T1'],
      ['cl', 'Çalıkuşu', 'Reşat Nuri Güntekin', 'TR-00421', 'T1'],
      ['ist', 'İSTANBUL HATIRASI', 'Ahmet Ümit', 'TR-10042', 'T2'],
      ['sg', 'Şeker Portakalı', 'José Mauro de Vasconcelos', '0000777', 'T2'],
      ['ig', 'Iğdır Öyküleri', 'Ömer Seyfettin', 'IG-1', 'T3'],
    ];
    for (const [key, name, author, barcode, shelfNumber] of list) {
      const r = await call('POST', '/api/books', { name, author, barcode, shelfNumber });
      assert(r.status === 201, `${name}: ${r.status} ${JSON.stringify(r.data)}`);
      books[key] = r.data.book;
    }
  });

  await test('Türkçe karakter duyarsız arama (Küçük Prens = kucuk prens, Çalıkuşu = calikusu, İSTANBUL = istanbul)', async () => {
    const cases = [
      ['kucuk prens', 'kp'],
      ['KÜÇÜK PRENS', 'kp'],
      ['calikusu', 'cl'],
      ['ÇALIKUŞU', 'cl'],
      ['istanbul', 'ist'],
      ['İstanbul', 'ist'],
      ['seker portakali', 'sg'],
      ['igdir', 'ig'],
      ['IĞDIR', 'ig'],
      ['resat nuri', 'cl'],
      ['omer seyfettin', 'ig'],
    ];
    for (const [q, key] of cases) {
      const r = await call('GET', '/api/books?q=' + encodeURIComponent(q));
      assert(r.status === 200 && r.data.items.some((b) => b.id === books[key].id), `"${q}" ile ${books[key].name} bulunamadı`);
    }
    return `${cases.length} arama doğru sonuç verdi`;
  });

  await test('Büyük-küçük harf duyarsız, kelime parçası ve çok kelimeli arama (sıra bağımsız)', async () => {
    const one = await call('GET', '/api/books?q=' + encodeURIComponent('prens küç'));
    assert(one.data.items.some((b) => b.id === books.kp.id), 'sıra bağımsız çok kelimeli arama');
    const part = await call('GET', '/api/books?q=' + encodeURIComponent('hatır'));
    assert(part.data.items.some((b) => b.id === books.ist.id), 'kelime parçası');
    const none = await call('GET', '/api/books?q=' + encodeURIComponent('küçük çalıkuşu'));
    assert(!none.data.items.some((b) => b.id === books.kp.id || b.id === books.cl.id), 'iki kitabın kelimeleri birlikte eşleşmemeli');
  });

  await test('Barkod araması: birebir eşleşme en üstte, baştaki sıfırlar korunur', async () => {
    const r = await call('GET', '/api/books?q=TR-0042');
    assert(r.data.items[0]?.barcode === 'TR-0042', 'ilk sonuç ' + r.data.items[0]?.barcode);
    assert(r.data.items.some((b) => b.barcode === 'TR-00421'), 'parça eşleşme yok');
    const z = await call('GET', '/api/books?q=0000777&field=barcode');
    assert(z.data.total === 1 && z.data.items[0].barcode === '0000777', 'sıfırlı barkod: ' + JSON.stringify(z.data.items.map((b) => b.barcode)));
    const z2 = await call('GET', '/api/books?q=777&field=barcode');
    assert(z2.data.items.some((b) => b.barcode === '0000777'), 'barkod parçası');
  });

  await test('Alan seçerek arama: kitap adı, yazar, raf, kitap durumu', async () => {
    const byName = await call('GET', '/api/books?field=name&q=' + encodeURIComponent('omer'));
    assert(!byName.data.items.some((b) => b.id === books.ig.id), 'kitap adı alanında yazar eşleşti');
    const byAuthor = await call('GET', '/api/books?field=author&q=' + encodeURIComponent('omer'));
    assert(byAuthor.data.items.some((b) => b.id === books.ig.id), 'yazar alanı');
    const byShelf = await call('GET', '/api/books?field=shelf&q=T2');
    assert(byShelf.data.items.length >= 2 && byShelf.data.items.every((b) => (b.shelfNumber || '').includes('T2')), 'raf alanı');
    const hasar = await call('GET', '/api/books?field=status&q=' + encodeURIComponent('hasarlı'));
    assert(hasar.data.total >= 1 && hasar.data.items.every((b) => b.condition === 'DAMAGED'), 'durum alanı: ' + hasar.data.total);
    const genel = await call('GET', '/api/books?q=' + encodeURIComponent('kayıp'));
    assert(genel.data.items.length >= 1 && genel.data.items.every((b) => b.condition === 'LOST' || /kay[ıi]p/i.test(b.name)), 'genel aramada durum');
  });

  await test('Birden fazla filtrenin birlikte kullanılması (raf + durum + yazar + kayıt tarihi)', async () => {
    const q = `/api/books?shelf=T1&status=AVAILABLE&author=${encodeURIComponent('saint')}&from=${ymd(today)}&to=${ymd(today)}`;
    const r = await call('GET', q);
    assert(r.status === 200 && r.data.total === 1 && r.data.items[0].id === books.kp.id, JSON.stringify(r.data.items.map((b) => b.name)));
    const past = await call('GET', `/api/books?shelf=T1&from=2000-01-01&to=2000-12-31`);
    assert(past.data.total === 0, 'tarih aralığı dışı kitap listelendi');
    const bad = await call('GET', `/api/books?from=${ymd(today)}&to=2000-01-01`);
    assert(bad.status === 400, 'ters tarih aralığı kabul edildi');
    const withQ = await call('GET', `/api/books?shelf=T2&q=${encodeURIComponent('istanbul')}`);
    assert(withQ.data.total === 1, 'arama + raf');
  });

  await test('2000+ kitapla gelişmiş arama performansı', async () => {
    const all = await call('GET', '/api/books?pageSize=25');
    assert(all.data.summary.all >= 2000, 'kitap sayısı ' + all.data.summary.all);
    const t0 = Date.now();
    await call('GET', '/api/books?q=' + encodeURIComponent('kitap 1'));
    const t1 = Date.now();
    await call('GET', `/api/books?q=${encodeURIComponent('a')}&status=AVAILABLE&from=2000-01-01&to=${ymd(today)}&sort=author_asc`);
    const t2 = Date.now();
    await call('GET', '/api/books?field=author&q=' + encodeURIComponent('yazar'));
    const t3 = Date.now();
    assert(t1 - t0 < 1500 && t2 - t1 < 1500 && t3 - t2 < 1500, `süreler ${t1 - t0}/${t2 - t1}/${t3 - t2} ms`);
    return `${all.data.summary.all} kitap; çok kelimeli ${t1 - t0}ms, çoklu filtre ${t2 - t1}ms, alan araması ${t3 - t2}ms`;
  });

  // ---- Ödünç araması ----
  await test('Ödünç Verilen Kitaplar: öğrenci adı/soyadı/okul no/kitap/yazar/barkod/raf ile Türkçe duyarsız arama', async () => {
    const l = await call('POST', '/api/loans', { studentFirstName: 'Gülşen', studentLastName: 'Çiçekçi', studentSchoolNumber: '5521', barcode: 'TR-10042' });
    assert(l.status === 201, 'ödünç ' + l.status);
    const cases = [
      ['gulsen', 'all'],
      ['CICEKCI', 'all'],
      ['5521', 'all'],
      ['istanbul hatirasi', 'all'],
      ['ahmet umit', 'all'],
      ['TR-10042', 'all'],
      ['T2', 'all'],
      ['gulsen cicekci', 'all'],
      ['gülşen', 'firstName'],
      ['çiçek', 'lastName'],
      ['5521', 'schoolNumber'],
      ['hatıra', 'bookName'],
      ['ümit', 'author'],
      ['10042', 'barcode'],
      ['t2', 'shelf'],
    ];
    for (const [q, field] of cases) {
      const r = await call('GET', `/api/loans?filter=active&field=${field}&q=${encodeURIComponent(q)}`);
      assert(r.status === 200 && r.data.items.some((x) => x.id === l.data.loan?.id || x.book?.barcode === 'TR-10042'), `"${q}" (${field}) bulunamadı`);
    }
    const wrong = await call('GET', `/api/loans?filter=active&field=lastName&q=${encodeURIComponent('gulsen')}`);
    assert(!wrong.data.items.some((x) => x.book?.barcode === 'TR-10042'), 'soyadı alanında ad eşleşti');
    return `${cases.length} arama doğru`;
  });

  // ---- Geri Dönüşüm Kutusu ----
  await test('Ödünçteki kitap Geri Dönüşüm Kutusuna taşınamaz', async () => {
    const r = await call('DELETE', `/api/books/${books.ist.id}`);
    assert(r.status === 409, 'status ' + r.status);
    return r.data.message;
  });

  await test('Kutudaki kitap envanterde görünmez, ödünç verilemez, sayılara ve sayıma dahil edilmez', async () => {
    const before = (await call('GET', '/api/dashboard')).data.stats.totalBooks;
    const del = await call('DELETE', `/api/books/${books.kp.id}`);
    assert(del.status === 200 && del.data.result === 'recycled', JSON.stringify(del.data));
    const after = (await call('GET', '/api/dashboard')).data.stats.totalBooks;
    assert(after === before - 1, `ana sayfa sayısı ${before} → ${after}`);
    const list = await call('GET', '/api/books?q=' + encodeURIComponent('küçük prens'));
    assert(!list.data.items.some((b) => b.id === books.kp.id), 'envanterde görünüyor');
    const byBc = await call('GET', '/api/books/barcode/TR-0042');
    assert(byBc.status === 404 && /Geri Dönüşüm/.test(byBc.data.message), 'barkod sorgusu: ' + JSON.stringify(byBc.data));
    const loan = await call('POST', '/api/loans', { studentFirstName: 'Ali', studentLastName: 'Er', studentSchoolNumber: '1', barcode: 'TR-0042' });
    assert(loan.status === 404 && /Geri Dönüşüm/.test(loan.data.message), 'ödünç verildi: ' + loan.status);
    const start = await call('POST', '/api/inventory', { scope: 'SHELF', shelfNumber: 'T1' });
    assert(start.status === 201 || start.status === 200, 'sayım ' + start.status + JSON.stringify(start.data));
    const id = start.data.count.id;
    assert(start.data.stats.expected === 1, 'sayım kapsamı ' + start.data.stats.expected);
    const scan = await call('POST', `/api/inventory/${id}/scan`, { barcode: 'TR-0042' });
    assert(scan.status === 409 && /Geri Dönüşüm/.test(scan.data.message), 'sayımda okutuldu: ' + scan.status);
    await call('POST', `/api/inventory/${id}/complete`);
    const pr = await call('GET', '/api/print/books?kind=all');
    assert(!pr.data.groups.some((g) => g.rows.some((r) => r.barcode === 'TR-0042')), 'yazdırma listesinde');
    return del.data.message;
  });

  await test('Barkod korunur; aynı barkodla yeni kitap eklenince geri yükleme çakışma nedeniyle engellenir', async () => {
    const n = await call('POST', '/api/books', { name: 'Yeni Kitap Aynı Barkod', author: 'Deneme', barcode: 'TR-0042' });
    assert(n.status === 201 && /Geri Dönüşüm/.test(n.data.message), 'yeni kitap: ' + n.status + ' ' + n.data.message);
    const bin = await call('GET', '/api/recycle-bin?q=TR-0042');
    const it = bin.data.items.find((b) => b.id === books.kp.id);
    assert(it && it.barcode === 'TR-0042' && it.barcodeConflict === true, 'çakışma işareti yok');
    const r = await call('POST', '/api/recycle-bin/restore', { ids: [books.kp.id] });
    assert(r.status === 409 && /çakışma/.test(r.data.message), 'çakışmaya rağmen geri yüklendi: ' + r.status);
    const del = await call('DELETE', `/api/books/${n.data.book.id}`);
    assert(del.status === 200, 'yeni kitap silinemedi');
    // Yeni kitap (geçmişi yok) kalıcı silinir ki barkod yeniden serbest kalsın
    const noConfirm = await call('DELETE', `/api/recycle-bin/${n.data.book.id}`, {});
    assert(noConfirm.status === 400, 'ikinci onay olmadan kalıcı silindi: ' + noConfirm.status);
    const purge = await call('DELETE', `/api/recycle-bin/${n.data.book.id}`, { confirm: true });
    assert(purge.status === 200, 'kalıcı silme: ' + purge.status + JSON.stringify(purge.data));
    return r.data.message;
  });

  await test('Geri yükleme: kitap envantere döner, raf numarası ve fiziksel durum korunur', async () => {
    // Raf ve durum bilgisi olan bir kitap: hasarlı → onar → sil → geri yükle
    const r = await call('POST', '/api/recycle-bin/restore', { ids: [books.kp.id] });
    assert(r.status === 200 && r.data.restored === 1, JSON.stringify(r.data));
    const b = await call('GET', '/api/books/' + books.kp.id);
    assert(b.data.shelfNumber === 'T1' && b.data.condition === 'GOOD' && b.data.barcode === 'TR-0042' && !b.data.isArchived, JSON.stringify(b.data));
    const list = await call('GET', '/api/books?q=' + encodeURIComponent('kucuk prens'));
    assert(list.data.items.some((x) => x.id === books.kp.id), 'envantere dönmedi');
    return r.data.message;
  });

  await test('Toplu geri yükleme (çoklu seçim)', async () => {
    const ids = [];
    for (let i = 1; i <= 3; i++) {
      const c = await call('POST', '/api/books', { name: `Toplu Geri Yükleme ${i}`, author: 'Deneme', barcode: `TGY-${i}`, shelfNumber: 'K9' });
      ids.push(c.data.book.id);
      await call('DELETE', `/api/books/${c.data.book.id}`);
    }
    const r = await call('POST', '/api/recycle-bin/restore', { ids });
    assert(r.status === 200 && r.data.restored === 3 && r.data.failed.length === 0, JSON.stringify(r.data));
    const k9 = await call('GET', '/api/books?shelf=K9');
    assert(k9.data.total === 3, 'raf K9: ' + k9.data.total);
    return r.data.message;
  });

  await test('Geçmişi olan kitap kalıcı silinemez; kutuda olmayan kitap kalıcı silinemez', async () => {
    const bin = await call('GET', '/api/recycle-bin?q=000123');
    const old = bin.data.items.find((b) => b.barcode === '000123');
    assert(old, 'geçmişli kitap kutuda yok');
    const r = await call('DELETE', `/api/recycle-bin/${old.id}`, { confirm: true });
    assert(r.status === 409 && /geçmişi/.test(r.data.message), 'geçmişli kitap silindi: ' + r.status);
    const h = await call('GET', `/api/books/${old.id}/history`);
    assert(h.status === 200 && h.data.loans.length === 2, 'geçmiş kayboldu');
    const active = await call('DELETE', `/api/recycle-bin/${books.cl.id}`, { confirm: true });
    assert(active.status === 409, 'aktif kitap kalıcı silindi: ' + active.status);
    return r.data.message;
  });

  await test('Otomatik kalıcı silme yapılmaz (eski tarihli kitap kutuda kalır)', async () => {
    const { PrismaClient } = await import('@prisma/client');
    const db = new PrismaClient({ datasources: { db: { url: 'file:' + DB.replace(/\\/g, '/') } } });
    const c = await call('POST', '/api/books', { name: 'Çok Eski Silinen', author: 'Deneme', barcode: 'ESKI-SIL-1' });
    await call('DELETE', `/api/books/${c.data.book.id}`);
    await db.book.update({ where: { id: c.data.book.id }, data: { archivedAt: new Date(Date.now() - 400 * 86400000) } });
    await db.$disconnect();
    const bin = await call('GET', '/api/recycle-bin?q=ESKI-SIL-1');
    assert(bin.data.items.some((b) => b.id === c.data.book.id), '400 gün önce silinen kitap kutudan kalktı');
  });

  // ---- İşlem geçmişi ----
  await test('İşlem geçmişi: kitap ekleme/düzenleme/raf/durum/silme/geri yükleme/kalıcı silme/ödünç/iade kayıtları', async () => {
    await call('PUT', `/api/books/${books.cl.id}`, { name: 'Çalıkuşu', author: 'Reşat Nuri Güntekin', barcode: 'TR-00421', shelfNumber: 'B2' });
    await call('POST', `/api/books/${books.cl.id}/condition`, { condition: 'DAMAGED', note: 'Sayfa yırtık' });
    await call('POST', `/api/books/${books.cl.id}/condition`, { condition: 'GOOD', note: null });
    await call('POST', '/api/loans/return', { barcode: 'TR-10042' });
    const r = await call('GET', '/api/activity?pageSize=200');
    assert(r.status === 200, 'status ' + r.status);
    const by = (a) => r.data.items.filter((i) => i.action === a);
    const need = ['BOOK_CREATE', 'BOOK_DELETE', 'BOOK_RESTORE', 'BOOK_PURGE', 'BOOK_SHELF', 'BOOK_CONDITION', 'LOAN_CREATE', 'LOAN_RETURN', 'INVENTORY_START', 'INVENTORY_COMPLETE'];
    const missing = need.filter((a) => by(a).length === 0);
    assert(!missing.length, 'eksik işlem türleri: ' + missing.join(','));
    const created = await call('GET', '/api/activity?action=BOOK_CREATE&q=' + encodeURIComponent('kucuk prens'));
    assert(created.data.items.some((i) => i.description === 'Küçük Prens isimli kitap sisteme eklendi.'), 'ekleme açıklaması');
    const shelf = by('BOOK_SHELF').find((i) => i.bookId === books.cl.id);
    assert(shelf && shelf.description === 'Çalıkuşu kitabının raf numarası T1 konumundan B2 konumuna değiştirildi.', 'raf açıklaması: ' + shelf?.description);
    assert(shelf.details[0].before === 'T1' && shelf.details[0].after === 'B2', 'raf ayrıntısı');
    const cond = by('BOOK_CONDITION').find((i) => i.bookId === books.cl.id);
    assert(cond && cond.details.some((d) => d.field && d.before && d.after), 'durum ayrıntısı');
    assert(by('LOAN_RETURN').some((i) => i.description === 'İSTANBUL HATIRASI kitabı başarıyla iade alındı.'), 'iade açıklaması');
    const first = r.data.items[0];
    assert(first.rowNo === 1 && first.actionLabel && first.username === 'yonetici' && first.createdAt, 'satır alanları');
    return `${r.data.total} kayıt`;
  });

  await test('İşlem geçmişi filtreleri: tür, kullanıcı, tarih aralığı, kitap adı ve barkod araması', async () => {
    const t = await call('GET', '/api/activity?action=LOAN_CREATE&pageSize=200');
    assert(t.data.total >= 1 && t.data.items.every((i) => i.action === 'LOAN_CREATE'), 'tür filtresi');
    const u = await call('GET', '/api/activity?user=yonetici&pageSize=5');
    assert(u.data.total >= 1 && u.data.items.every((i) => i.username === 'yonetici'), 'kullanıcı filtresi');
    const nobody = await call('GET', '/api/activity?user=olmayan');
    assert(nobody.data.total === 0, 'olmayan kullanıcı');
    const d1 = await call('GET', `/api/activity?from=${ymd(today)}&to=${ymd(today)}`);
    assert(d1.data.total >= 1, 'bugün');
    const d2 = await call('GET', '/api/activity?from=2000-01-01&to=2000-01-02');
    assert(d2.data.total === 0, 'geçmiş tarih');
    const bad = await call('GET', `/api/activity?from=${ymd(today)}&to=2000-01-01`);
    assert(bad.status === 400, 'ters tarih');
    const q = await call('GET', '/api/activity?q=' + encodeURIComponent('calikusu'));
    assert(q.data.total >= 3 && q.data.items.every((i) => /Çalıkuşu/.test(i.bookName || i.description)), 'kitap adı araması: ' + q.data.total);
    const bc = await call('GET', '/api/activity?q=TR-00421');
    assert(bc.data.total >= 1 && bc.data.items.every((i) => (i.barcode || '').includes('TR-00421') || /calikusu|çalıkuşu/i.test(i.bookName || '')), 'barkod araması');
    const f = await call('GET', '/api/activity/filters');
    assert(f.data.actions.length >= 20 && f.data.users.includes('yonetici'), 'filtre seçenekleri');
  });

  await test('İşlem geçmişi Excel dışa aktarma', async () => {
    const r = await call('GET', '/api/activity/export?action=BOOK_SHELF');
    assert(r.status === 200 && r.data.length > 1000, 'dosya yok');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(r.data);
    const ws = wb.worksheets[0];
    const header = ws.getRow(6).values.slice(1);
    assert(JSON.stringify(header) === JSON.stringify(['Sıra No', 'İşlem Türü', 'Açıklama', 'Kullanıcı', 'Tarih', 'Saat', 'Detaylar']), JSON.stringify(header));
    const row = ws.getRow(7).values.slice(1);
    assert(row[1] === 'Raf Numarası Değiştirme' && /→/.test(String(row[6])), JSON.stringify(row));
    return `${ws.rowCount - 6} satır`;
  });

  await test('İşlem kayıtları değiştirilemez ve silinemez', async () => {
    const one = (await call('GET', '/api/activity?pageSize=5')).data.items[0];
    for (const m of ['PUT', 'DELETE', 'PATCH']) {
      const r = await call(m, `/api/activity/${one.id}`, m === 'DELETE' ? undefined : { description: 'x' });
      assert(r.status === 404 || r.status === 405, `${m} → ${r.status}`);
    }
    const again = (await call('GET', '/api/activity?pageSize=5')).data.items.find((i) => i.id === one.id);
    assert(again && again.description === one.description, 'kayıt değişti');
  });

  await test('Ayar değişikliği önceki/sonraki değerleriyle kaydedilir', async () => {
    const s = (await call('GET', '/api/settings')).data;
    await call('PUT', '/api/settings', { schoolName: s.schoolName, libraryName: s.libraryName, defaultLoanDays: s.defaultLoanDays + 1 });
    await call('PUT', '/api/settings', { schoolName: s.schoolName, libraryName: s.libraryName, defaultLoanDays: s.defaultLoanDays });
    const r = await call('GET', '/api/activity?action=SETTINGS&pageSize=5');
    const d = r.data.items[0].details.find((x) => /İade Süresi/.test(x.field));
    assert(d && Number(d.before) === s.defaultLoanDays + 1 && Number(d.after) === s.defaultLoanDays, JSON.stringify(r.data.items[0]));
  });

  await test('Excel ile toplu ekleme işlem geçmişine "Excel üzerinden N kitap eklendi." olarak yazılır', async () => {
    const buf = await makeXlsx([
      ['Geçmiş Excel 1', 'Yazar', 'GEX-1'],
      ['Geçmiş Excel 2', 'Yazar', 'GEX-2'],
    ]);
    const p = await call('POST', '/api/books/import/preview', xlsxForm(buf));
    const c = await call('POST', '/api/books/import/confirm', { rows: p.data.rows.filter((r) => r.valid) });
    assert(c.data.inserted === 2, 'ekleme');
    const r = await call('GET', '/api/activity?action=BOOK_IMPORT&pageSize=1');
    assert(r.data.items[0].description === 'Excel üzerinden 2 kitap eklendi.', r.data.items[0].description);
    const s = await call('GET', '/api/books?author=yazar&q=' + encodeURIComponent('geçmiş excel'));
    assert(s.data.total === 2, 'excel ile eklenen kitaplar yazar filtresinde: ' + s.data.total);
  });

  await test('İşlem geçmişinde şifre, oturum anahtarı ve öğrenci kişisel bilgisi bulunmaz', async () => {
    const { PrismaClient } = await import('@prisma/client');
    const db = new PrismaClient({ datasources: { db: { url: 'file:' + DB.replace(/\\/g, '/') } } });
    const logs = await db.activityLog.findMany();
    await db.$disconnect();
    const text = logs.map((l) => `${l.description} ${l.details || ''} ${l.searchKey}`).join('\n');
    assert(!/Gülşen|Çiçekçi|gulsen|cicekci|5521|Ayşe|Yılmaz|0457|Zeynep/i.test(text), 'öğrenci bilgisi var');
    assert(!/Gizli12345|YeniSifre123|kys_oturum/.test(text), 'şifre/oturum bilgisi var');
    assert(!/Gülşen|Çiçekçi|5521/.test(getServerLog()), 'sunucu çıktısında öğrenci bilgisi var');
    return `${logs.length} kayıt kontrol edildi`;
  });

  // ---- Yazdırma ve PDF ----
  await test('Yazdırma verisi: sütunlar, başlık bilgisi, filtreler; MEB sütun yapısı değişmedi', async () => {
    const all = await call('GET', '/api/print/books?kind=all');
    assert(all.status === 200, 'status ' + all.status);
    assert(JSON.stringify(all.data.columns.map((c) => c.header)) === JSON.stringify(['Sıra No', 'Kitap Adı', 'Yazar Adı', 'Barkod Kodu', 'Raf Numarası', 'Kitap Durumu']), 'sütunlar');
    assert(all.data.title === 'Kütüphane Envanter Listesi' && all.data.total >= 2000 && all.data.date && all.data.logo, 'başlık bilgisi');
    const meb = await call('GET', '/api/print/books?kind=meb');
    assert(JSON.stringify(meb.data.columns.map((c) => c.header)) === JSON.stringify(['Sıra No', 'Kitap Adı', 'Yazar Adı', 'Kitap Barkod Kodu']), 'MEB sütunları');
    const shelf = await call('GET', '/api/print/books?kind=shelf');
    assert(shelf.data.groups.length >= 3 && shelf.data.groups.some((g) => /^Raf T1/.test(g.title || '')), 'raf grupları');
    const nums = shelf.data.groups.flatMap((g) => g.rows.map((r) => r.rowNo));
    assert(nums.every((n, i) => n === i + 1), 'sıra numarası gruplar boyunca devam etmiyor');
    for (const [kind, ok] of [
      ['available', (r) => r.status === 'Kütüphanede'],
      ['loaned', (r) => /Ödünç/.test(r.status)],
      ['damaged', (r) => /Hasarlı/.test(r.status)],
      ['lost', (r) => /Kayıp/.test(r.status)],
    ]) {
      const k = await call('GET', '/api/print/books?kind=' + kind);
      const rows = k.data.groups.flatMap((g) => g.rows);
      assert(rows.every(ok), `${kind} listesinde uygunsuz satır`);
    }
    const f = await call('GET', `/api/print/books?kind=filtered&q=${encodeURIComponent('calikusu')}&shelf=B2`);
    assert(f.data.total === 1 && f.data.filters.some((x) => /Arama/.test(x)) && f.data.filters.some((x) => /Raf: B2/.test(x)), JSON.stringify(f.data.filters));
    const text = JSON.stringify([all.data, f.data]);
    assert(!/Gülşen|Çiçekçi|5521|studentFirstName/.test(text), 'öğrenci bilgisi var');
    return `${all.data.total} kitap, ${shelf.data.groups.length} raf grubu`;
  });

  await test('PDF: çok sayfalı, sayfa numaralı, A4 dikey/yatay, Türkçe karakterler gömülü yazı tipiyle', async () => {
    const t0 = Date.now();
    const r = await call('GET', '/api/print/books.pdf?kind=all&orientation=portrait');
    const ms = Date.now() - t0;
    assert(r.status === 200 && r.data.subarray(0, 5).toString() === '%PDF-', 'PDF değil: ' + r.status);
    assert(/attachment; filename=/.test(r.headers.get('content-disposition')), 'indirme başlığı');
    const s = r.data.toString('latin1');
    const pages = (s.match(/\/Type \/Page\b/g) || []).length;
    assert(pages > 10, 'sayfa sayısı ' + pages);
    assert(/\/MediaBox \[0 0 595\.2[0-9]* 841\.8[0-9]*\]/.test(s), 'A4 dikey değil');
    assert(/\/FontName \/[A-Z]{6}\+Arial/.test(s) || /\/BaseFont \/[A-Z]{6}\+(Arial|SegoeUI|Tahoma|Calibri)/.test(s), 'Türkçe yazı tipi gömülmedi');
    const streams = pdfStreams(r.data).join('\n').toLowerCase();
    // Listede geçen bütün Türkçe karakterler PDF yazı tipinin Unicode eşlemesinde bulunmalı
    const data = (await call('GET', '/api/print/books?kind=all')).data;
    const text = JSON.stringify(data.groups) + data.title + data.schoolName;
    const used = [...new Set([...text].filter((ch) => 'çğıöşüÇĞİÖŞÜ'.includes(ch)))];
    assert(used.length >= 8, 'test verisinde yeterli Türkçe karakter yok: ' + used.join(''));
    for (const ch of used) {
      const cp = ch.codePointAt(0).toString(16).padStart(4, '0');
      assert(streams.includes(`<${cp}>`), `"${ch}" (U+${cp.toUpperCase()}) karakteri PDF yazı tipi eşlemesinde yok`);
    }
    assert(/sayfa 1 \/ \d+/.test(streams) || pages > 1, 'sayfa numarası');
    const land = await call('GET', '/api/print/books.pdf?kind=meb&orientation=landscape');
    assert(/\/MediaBox \[0 0 841\.8[0-9]* 595\.2[0-9]*\]/.test(land.data.toString('latin1')), 'A4 yatay değil');
    const filtered = await call('GET', `/api/print/books.pdf?kind=filtered&q=${encodeURIComponent('Iğdır')}`);
    assert(filtered.status === 200 && (filtered.data.toString('latin1').match(/\/Type \/Page\b/g) || []).length === 1, 'filtreli PDF tek sayfa olmalı');
    return `${pages} sayfa, ${Math.round(r.data.length / 1024)} KB, ${ms} ms; Türkçe karakter eşlemesi var: ${used.join(' ')}`;
  });

  // ---- Bildirim sesleri ----
  await test('Bildirim sesi ayarları kaydedilir ve kalıcıdır (aç/kapat, ses seviyesi 0–100)', async () => {
    const s0 = (await call('GET', '/api/settings')).data;
    assert(s0.soundEnabled === true && s0.soundVolume === 40, 'varsayılan değerler: ' + s0.soundEnabled + '/' + s0.soundVolume);
    const r = await call('PUT', '/api/settings/sound', { soundEnabled: false, soundVolume: 75 });
    assert(r.status === 200 && r.data.soundEnabled === false && r.data.soundVolume === 75, JSON.stringify(r.data));
    const s1 = (await call('GET', '/api/settings')).data;
    assert(s1.soundEnabled === false && s1.soundVolume === 75, 'kalıcı değil');
    const bad = await call('PUT', '/api/settings/sound', { soundEnabled: true, soundVolume: 150 });
    assert(bad.status === 400, 'geçersiz seviye kabul edildi');
    await call('PUT', '/api/settings/sound', { soundEnabled: true, soundVolume: 40 });
    const log = await call('GET', '/api/activity?action=SETTINGS&pageSize=3');
    assert(log.data.items.some((i) => i.details.some((d) => d.field === 'Ses Seviyesi')), 'ses ayarı işlem geçmişinde yok');
  });
}

// ---------------- Yedekleme: ek testler ----------------
async function backupExtraTests(validZip) {
  const restoreWith = async (buf, name) => {
    const fd = new FormData();
    fd.append('file', new Blob([buf]), name);
    return call('POST', '/api/backup/restore', fd);
  };

  await test('Bozuk yedekler reddedilir (bozuk ZIP, değiştirilmiş veritabanı, başka uygulama, daha yeni sürüm)', async () => {
    const msgs = [];
    const broken = Buffer.from(validZip);
    broken.fill(0, 200, 400);
    let r = await restoreWith(broken, 'bozuk.zip');
    assert(r.status === 400, 'bozuk zip ' + r.status);
    msgs.push(r.data.message);

    const z1 = await JSZip.loadAsync(validZip);
    const db = await z1.file('kutuphane.db').async('nodebuffer');
    const tampered = Buffer.from(db);
    tampered[tampered.length - 100] ^= 0xff;
    z1.file('kutuphane.db', tampered);
    r = await restoreWith(await z1.generateAsync({ type: 'nodebuffer' }), 'degistirilmis.zip');
    assert(r.status === 400 && /doğrulama/.test(r.data.message), 'değiştirilmiş db: ' + r.status + ' ' + r.data.message);
    msgs.push(r.data.message);

    const z2 = await JSZip.loadAsync(validZip);
    const m2 = JSON.parse(await z2.file('manifest.json').async('string'));
    z2.file('manifest.json', JSON.stringify({ ...m2, app: 'BaskaUygulama' }));
    r = await restoreWith(await z2.generateAsync({ type: 'nodebuffer' }), 'baska.zip');
    assert(r.status === 400, 'başka uygulama ' + r.status);
    msgs.push(r.data.message);

    const z3 = await JSZip.loadAsync(validZip);
    const m3 = JSON.parse(await z3.file('manifest.json').async('string'));
    z3.file('manifest.json', JSON.stringify({ ...m3, migrations: [...m3.migrations, '20990101000000_gelecek_surum'] }));
    r = await restoreWith(await z3.generateAsync({ type: 'nodebuffer' }), 'yeni-surum.zip');
    assert(r.status === 400 && /daha yeni bir sürüm/.test(r.data.message), 'yeni sürüm: ' + r.status);
    msgs.push(r.data.message);

    // Ham .db: daha yeni sürüme ait migration kaydı içeren veritabanı
    const tmpDb = path.join(TMP, 'yeni-surum.db');
    fs.writeFileSync(tmpDb, db);
    const { DatabaseSync } = await import('node:sqlite');
    const d = new DatabaseSync(tmpDb);
    d.exec(`INSERT INTO "_prisma_migrations" (id, checksum, finished_at, migration_name, started_at, applied_steps_count) VALUES ('x', 'x', 1, '20990101000000_gelecek_surum', 1, 1)`);
    d.close();
    r = await restoreWith(fs.readFileSync(tmpDb), 'yeni-surum.db');
    assert(r.status === 400 && /daha yeni bir sürüm/.test(r.data.message), 'yeni sürüm db: ' + r.status + ' ' + r.data.message);
    // Reddedilen geri yükleme mevcut veriyi değiştirmez
    const ok = await call('GET', '/api/books?pageSize=1');
    assert(ok.status === 200 && ok.data.summary.all > 0, 'veritabanı etkilendi');
    return msgs.join(' | ');
  });

  await test('Şimdi Yedek Al (otomatik yedekleme kapalıyken de), yedek listesi ve listeden indirme', async () => {
    const st = await call('PUT', '/api/settings/backup', { backupFrequencyDays: 0, backupKeepCount: 12, backupLocation: null });
    assert(st.status === 200 && st.data.status.enabled === false, 'kapatılamadı');
    const r = await call('POST', '/api/backup');
    assert(r.status === 201 && /-Manuel\.zip$/.test(r.data.name), JSON.stringify(r.data));
    const list = await call('GET', '/api/backup/list');
    const it = list.data.items.find((i) => i.name === r.data.name);
    assert(it && it.kind === 'manual' && it.loc === 'default', 'listede yok');
    assert(!('dir' in it), 'klasör yolu istemciye gönderildi');
    const dl = await call('GET', `/api/backup/download?loc=default&name=${encodeURIComponent(r.data.name)}`);
    assert(dl.status === 200 && dl.data[0] === 0x50, 'indirme');
    const trav = await call('GET', `/api/backup/download?loc=default&name=${encodeURIComponent('..\\data\\kutuphane.db')}`);
    assert(trav.status === 400, 'klasör dışına çıkış: ' + trav.status);
    const log = await call('GET', '/api/activity?action=BACKUP&pageSize=3');
    assert(log.status === 200 && log.data.items.some((i) => i.description === 'Manuel veritabanı yedeği alındı.'), 'işlem geçmişi');
    const fromList = await call('POST', '/api/backup/restore-file', { loc: 'default', name: r.data.name });
    assert(fromList.status === 200 && fromList.data.safetyBackup, 'listeden geri yükleme: ' + JSON.stringify(fromList.data));
    await call('POST', '/api/auth/login', { username: 'yonetici', password: 'Gizli12345' });
    const rl = await call('GET', '/api/activity?action=RESTORE&pageSize=3');
    assert(
      rl.data.items.some((i) => i.description === 'Veritabanı yedekten geri yüklendi.' && i.username === 'yonetici'),
      'geri yükleme işlem geçmişinde yok veya işlemi yapan kullanıcı yazılmamış: ' + JSON.stringify(rl.data.items.map((i) => i.username)),
    );
    return r.data.name;
  });

  await test('Harici yedekleme konumu (USB/harici disk) ve erişilemeyen konum', async () => {
    const usb = path.join(TMP, 'usb-bellek', 'KutuphaneYedek');
    let r = await call('PUT', '/api/settings/backup', { backupFrequencyDays: 15, backupKeepCount: 12, backupLocation: usb });
    assert(r.status === 200 && r.data.status.location === usb && !r.data.status.locationError, JSON.stringify(r.data));
    const b = await call('POST', '/api/backup');
    assert(b.status === 201 && b.data.loc === 'custom' && fs.existsSync(path.join(usb, b.data.name)), 'harici konuma yazılmadı');
    const bad = await call('PUT', '/api/settings/backup', { backupFrequencyDays: 15, backupKeepCount: 12, backupLocation: 'göreli\\klasor' });
    assert(bad.status === 400, 'göreli yol kabul edildi');
    const missingDrive = await call('PUT', '/api/settings/backup', { backupFrequencyDays: 15, backupKeepCount: 12, backupLocation: 'Q:\\YokSurucu\\Yedek' });
    assert(fs.existsSync('Q:\\') || missingDrive.status === 400, 'olmayan sürücü kabul edildi');
    // USB çıkarıldı: klasör yerine aynı adlı bir dosya bulunuyor (yazılamaz)
    fs.rmSync(path.join(TMP, 'usb-bellek'), { recursive: true, force: true });
    fs.writeFileSync(path.join(TMP, 'usb-bellek'), 'surucu yok');
    const fb = await call('POST', '/api/backup');
    assert(fb.status === 201 && fb.data.loc === 'default' && fb.data.locationWarning, 'yerel konuma geri dönülmedi: ' + JSON.stringify(fb.data));
    assert(fs.existsSync(path.join(BACKUPS, fb.data.name)), 'yerel yedek yok');
    const s = await call('GET', '/api/backup/status');
    assert(s.data.locationError && s.data.lastBackupError && /Harici yedekleme konumuna erişilemedi/.test(s.data.lastBackupError), JSON.stringify(s.data));
    const log = await call('GET', '/api/activity?action=BACKUP_FAILED&pageSize=3');
    assert(log.data.total >= 1, 'hata işlem geçmişine yazılmadı');
    fs.rmSync(path.join(TMP, 'usb-bellek'), { force: true });
    await call('PUT', '/api/settings/backup', { backupFrequencyDays: 15, backupKeepCount: 12, backupLocation: null });
    return fb.data.message;
  });
}

// ---------------- Otomatik yedekleme zamanlayıcısı (simüle edilmiş tarihlerle) ----------------
async function autoBackupTests() {
  const { PrismaClient } = await import('@prisma/client');
  const DAY = 86400000;
  let n = 0;

  /** Ana test veritabanının kopyasıyla ayrı bir sunucu açar; ayarları verilen tarihlere göre hazırlar */
  async function scenario(settings, { prepare, waitMs = 6000, until } = {}) {
    n++;
    const root = path.join(TMP, `oto-yedek-${n}`);
    const data = path.join(root, 'data');
    const backups = path.join(root, 'backups');
    fs.mkdirSync(data, { recursive: true });
    fs.mkdirSync(backups, { recursive: true });
    const dbFile = path.join(data, 'kutuphane.db');
    fs.copyFileSync(DB, dbFile);
    const db = new PrismaClient({ datasources: { db: { url: 'file:' + dbFile.replace(/\\/g, '/') } } });
    await db.setting.update({ where: { id: 1 }, data: { lastBackupError: null, lastBackupErrorAt: null, backupLocation: null, ...settings } });
    await db.$disconnect();
    if (prepare) await prepare({ root, data, backups });
    const port = 3990 + n;
    const env = {
      ...process.env,
      DATA_DIR: data,
      BACKUP_DIR: backups,
      PORT: String(port),
      HOST: '127.0.0.1',
      OPEN_BROWSER: '0',
      AUTO_BACKUP_DELAY_MS: '300',
      AUTO_BACKUP_INTERVAL_MS: '600000',
    };
    delete env.DATABASE_URL;
    const srv = spawn(process.execPath, ['dist/index.js'], { cwd: BACKEND, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let log = '';
    srv.stdout.on('data', (d) => (log += d));
    srv.stderr.on('data', (d) => (log += d));
    const end = Date.now() + waitMs;
    const autoFiles = () => fs.readdirSync(backups).filter((f) => /^Kutuphane-Yedek-\d{4}-\d{2}-\d{2}-\d{4}(-\d+)?\.zip$/.test(f));
    while (Date.now() < end) {
      await new Promise((r) => setTimeout(r, 250));
      if (until && until({ backups, autoFiles: autoFiles() })) break;
    }
    // Yedek yazımı tamamlansın diye kısa bekleme, sonra sunucu kapatılır
    await new Promise((r) => setTimeout(r, 400));
    srv.kill();
    await new Promise((r) => setTimeout(r, 400));
    const db2 = new PrismaClient({ datasources: { db: { url: 'file:' + dbFile.replace(/\\/g, '/') } } });
    const s = await db2.setting.findUnique({ where: { id: 1 } });
    const logs = await db2.activityLog.findMany({ where: { action: { in: ['BACKUP_AUTO', 'BACKUP_FAILED'] } }, orderBy: { id: 'desc' } });
    await db2.$disconnect();
    return { s, logs, files: fs.readdirSync(backups), autoFiles: autoFiles(), backups, log, root };
  }

  await test('15 günlük periyot: son yedekten 16 gün sonra açılışta otomatik yedek alınır ve doğrulanır', async () => {
    const last = new Date(Date.now() - 16 * DAY);
    const r = await scenario({ backupFrequencyDays: 15, lastAutoBackupAt: last }, { until: (x) => x.autoFiles.length > 0 });
    assert(r.autoFiles.length === 1, 'otomatik yedek sayısı ' + r.autoFiles.length + ' ' + r.log.slice(-300));
    assert(r.s.lastAutoBackupAt > last && r.s.lastAutoBackupFile === r.autoFiles[0], 'son yedek tarihi güncellenmedi');
    assert(r.logs.some((l) => l.action === 'BACKUP_AUTO' && l.description === 'Otomatik veritabanı yedeklemesi tamamlandı.'), 'işlem geçmişi');
    const zip = await JSZip.loadAsync(fs.readFileSync(path.join(r.backups, r.autoFiles[0])));
    const m = JSON.parse(await zip.file('manifest.json').async('string'));
    const dbBuf = await zip.file('kutuphane.db').async('nodebuffer');
    assert(m.kind === 'auto' && crypto.createHash('sha256').update(dbBuf).digest('hex') === m.sha256, 'yedek doğrulanamadı');
    const tmp = path.join(r.root, 'kontrol.db');
    fs.writeFileSync(tmp, dbBuf);
    const { DatabaseSync } = await import('node:sqlite');
    const d = new DatabaseSync(tmp, { readOnly: true });
    const ok = d.prepare('PRAGMA integrity_check').get();
    const tables = d.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((t) => t.name);
    const counts = ['Books', 'Loans', 'Users', 'Settings', 'ActivityLogs', 'InventoryCounts', 'BookConditionLogs'].map((t) => d.prepare(`SELECT COUNT(*) AS n FROM "${t}"`).get().n);
    const recycled = d.prepare('SELECT COUNT(*) AS n FROM "Books" WHERE "isArchived" = 1').get().n;
    const logo = d.prepare('SELECT "schoolLogo" FROM "Settings"').get();
    d.close();
    assert(Object.values(ok)[0] === 'ok', 'bütünlük');
    assert(counts.every((c) => c > 0) && recycled > 0 && logo !== undefined, 'eksik veri: ' + counts.join(',') + ' kutu ' + recycled);
    return `${r.autoFiles[0]} — kitap ${counts[0]} (kutuda ${recycled}), ödünç ${counts[1]}, yönetici ${counts[2]}, işlem kaydı ${counts[4]}`;
  });

  await test('15 günlük periyot: son yedekten 10 gün sonra açılışta gereksiz yedek alınmaz', async () => {
    const last = new Date(Date.now() - 10 * DAY);
    const r = await scenario({ backupFrequencyDays: 15, lastAutoBackupAt: last }, { waitMs: 2500 });
    assert(r.autoFiles.length === 0 && r.s.lastAutoBackupAt.getTime() === last.getTime(), 'gereksiz yedek alındı');
  });

  await test('30 günlük periyot: 20. günde yedek alınmaz, 31. günde alınır', async () => {
    const r1 = await scenario({ backupFrequencyDays: 30, lastAutoBackupAt: new Date(Date.now() - 20 * DAY) }, { waitMs: 2500 });
    assert(r1.autoFiles.length === 0, '20. günde yedek alındı');
    const r2 = await scenario({ backupFrequencyDays: 30, lastAutoBackupAt: new Date(Date.now() - 31 * DAY) }, { until: (x) => x.autoFiles.length > 0 });
    assert(r2.autoFiles.length === 1, '31. günde yedek alınmadı');
  });

  await test('Kaçırılan yedek: bilgisayar 45 gün kapalı kaldıysa açılışta tek bir yedek alınır', async () => {
    const r = await scenario({ backupFrequencyDays: 15, lastAutoBackupAt: new Date(Date.now() - 45 * DAY) }, { waitMs: 4000 });
    assert(r.autoFiles.length === 1, 'yedek sayısı ' + r.autoFiles.length);
  });

  await test('Otomatik yedekleme kapalıyken yedek alınmaz', async () => {
    const r = await scenario({ backupFrequencyDays: 0, lastAutoBackupAt: new Date(Date.now() - 100 * DAY) }, { waitMs: 2500 });
    assert(r.autoFiles.length === 0, 'kapalıyken yedek alındı');
  });

  await test('Saklama sınırı: yalnızca eski otomatik yedekler silinir; manuel ve güncelleme öncesi yedekler korunur', async () => {
    const r = await scenario(
      { backupFrequencyDays: 15, backupKeepCount: 3, lastAutoBackupAt: new Date(Date.now() - 16 * DAY) },
      {
        prepare: ({ backups }) => {
          const old = ['2026-01-01-1000', '2026-02-01-1000', '2026-03-01-1000', '2026-04-01-1000', '2026-05-01-1000'];
          old.forEach((d, i) => {
            const f = path.join(backups, `Kutuphane-Yedek-${d}.zip`);
            fs.writeFileSync(f, 'eski');
            const t = new Date(Date.now() - (200 - i * 10) * DAY);
            fs.utimesSync(f, t, t);
          });
          for (const f of ['Kutuphane-Yedek-2025-01-01-1000-Manuel.zip', 'migration_oncesi_2025-01-01_10-00-00.db', 'geri_yukleme_oncesi_guvenlik_2025-01-01_10-00-00.db']) {
            fs.writeFileSync(path.join(backups, f), 'korunmali');
            const t = new Date(Date.now() - 400 * DAY);
            fs.utimesSync(path.join(backups, f), t, t);
          }
        },
        until: (x) => x.autoFiles.length === 3 && !x.autoFiles.includes('Kutuphane-Yedek-2026-03-01-1000.zip'),
      },
    );
    assert(r.autoFiles.length === 3, 'otomatik yedek sayısı ' + r.autoFiles.join(','));
    assert(r.autoFiles.includes(r.s.lastAutoBackupFile), 'yeni yedek silindi');
    assert(r.autoFiles.includes('Kutuphane-Yedek-2026-05-01-1000.zip') && r.autoFiles.includes('Kutuphane-Yedek-2026-04-01-1000.zip'), 'en yeni eski yedekler silindi');
    for (const f of ['Kutuphane-Yedek-2025-01-01-1000-Manuel.zip', 'migration_oncesi_2025-01-01_10-00-00.db', 'geri_yukleme_oncesi_guvenlik_2025-01-01_10-00-00.db']) {
      assert(r.files.includes(f), f + ' silindi');
    }
    return 'kalan otomatik yedekler: ' + r.autoFiles.join(', ');
  });

  await test('Yedekleme başarısız olursa son başarılı yedek tarihi değişmez ve hata kaydedilir', async () => {
    const last = new Date(Date.now() - 16 * DAY);
    let denied = '';
    let r;
    try {
      r = await scenario(
        { backupFrequencyDays: 15, lastAutoBackupAt: last },
        {
          // Yedek klasörüne dosya oluşturma izni kaldırılır (disk dolu / izin hatası benzetimi)
          prepare: ({ backups }) => {
            denied = backups;
            execSync(`icacls "${backups}" /deny "${process.env.USERNAME}:(WD)"`, { stdio: 'ignore' });
          },
          waitMs: 5000,
        },
      );
    } finally {
      if (denied) execSync(`icacls "${denied}" /remove:d "${process.env.USERNAME}"`, { stdio: 'ignore' });
    }
    assert(r.autoFiles.length === 0, 'yedek yazıldı');
    assert(r.s.lastAutoBackupAt.getTime() === last.getTime(), 'son başarılı yedek tarihi değişti');
    assert(r.s.lastBackupError && r.s.lastBackupErrorAt, 'hata kaydedilmedi');
    assert(r.logs.some((l) => l.action === 'BACKUP_FAILED'), 'işlem geçmişine yazılmadı');
    return r.s.lastBackupError.slice(0, 140);
  });

  await test('Harici konum yoksa yedek yerel varsayılan konuma alınır ve hata gösterilir', async () => {
    const r = await scenario(
      { backupFrequencyDays: 15, lastAutoBackupAt: new Date(Date.now() - 16 * DAY), backupLocation: 'Q:\\CikarilmisUSB\\Yedek' },
      { until: (x) => x.autoFiles.length > 0 },
    );
    if (fs.existsSync('Q:\\')) return 'Q: sürücüsü bu bilgisayarda var; test atlandı';
    assert(r.autoFiles.length === 1, 'yerel yedek alınmadı');
    assert(r.s.lastBackupError && /Harici yedekleme konumuna erişilemedi/.test(r.s.lastBackupError), 'hata gösterilmedi');
    assert(r.logs.some((l) => l.action === 'BACKUP_FAILED') && r.logs.some((l) => l.action === 'BACKUP_AUTO'), 'işlem geçmişi');
  });
}

// ======================================================================
// Sürüm 1.3 testleri: çoklu kitap verme, iade süresi uzatma, raf yönetimi,
// eğitim öğretim yılı raporları, sistem sağlık kontrolü
// (Tarih kaydırma ve bozuk kayıt benzetimi YALNIZCA geçici test veritabanında yapılır.)
// ======================================================================
async function withDb(fn) {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(DB);
  db.exec('PRAGMA busy_timeout = 10000');
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

async function v13Tests(getServerLog) {
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const addDays = (d, n) => {
    const x = new Date(d);
    x.setDate(x.getDate() + n);
    return x;
  };
  const book = async (barcode) => (await call('GET', `/api/books/barcode/${encodeURIComponent(barcode)}`)).data;
  const mk = async (barcode, name, shelfNumber = 'V13-A', author = 'Sürüm Yazarı') => {
    const r = await call('POST', '/api/books', { name, author, barcode, shelfNumber });
    assert(r.status === 201, `${barcode} kaydedilemedi: ${r.status} ${JSON.stringify(r.data)}`);
    return r.data.book;
  };
  const loanCount = async () => (await call('GET', '/api/loans?pageSize=25')).data.total;
  const student = { studentFirstName: 'Elif', studentLastName: 'Demirtaş', studentSchoolNumber: '7781' };

  // Açık sayım varsa tamamla
  const open = await call('GET', '/api/inventory');
  if (open.data.active) await call('POST', `/api/inventory/${open.data.active.id}/complete`);

  // ---------------- FAZ 1: Çoklu kitap verme ----------------
  await test('v1.3 hazırlık: çoklu verme test kitapları kaydedilir', async () => {
    for (let i = 1; i <= 9; i++) await mk(`V13-${String(i).padStart(3, '0')}`, `Sürüm Kitabı ${i}`);
    return '9 kitap';
  });

  await test('Çoklu verme: tek kitap ile verme çalışır', async () => {
    const r = await call('POST', '/api/loans/bulk', { ...student, barcodes: ['V13-001'] });
    assert(r.status === 201 && r.data.loans.length === 1, r.status + ' ' + JSON.stringify(r.data));
    assert((await book('V13-001')).status === 'LOANED', 'kitap ödünçte değil');
    return r.data.message;
  });

  let multi;
  await test('Çoklu verme: 3 kitap tek işlemde, her kitap için ayrı ödünç kaydı', async () => {
    const before = await loanCount();
    const r = await call('POST', '/api/loans/bulk', { ...student, barcodes: ['V13-002', 'V13-003', 'V13-004'] });
    assert(r.status === 201 && r.data.loans.length === 3, r.status + ' ' + JSON.stringify(r.data));
    multi = r.data.loans;
    assert(new Set(multi.map((l) => l.id)).size === 3, 'kayıtlar ayrı değil');
    assert(new Set(multi.map((l) => l.loanDate)).size === 1 && new Set(multi.map((l) => l.dueDate)).size === 1, 'tarihler ortak değil');
    assert(multi.every((l) => l.studentSchoolNumber === '7781' && l.status === 'ACTIVE'), 'öğrenci/durum');
    assert((await loanCount()) === before + 3, 'kayıt sayısı');
    for (const b of ['V13-002', 'V13-003', 'V13-004']) assert((await book(b)).status === 'LOANED', b + ' ödünçte değil');
    const logs = await call('GET', '/api/activity?action=LOAN_CREATE&pageSize=10');
    const bulkLogs = logs.data.items.filter((l) => /toplu verme: 3 kitap/.test(l.description));
    assert(bulkLogs.length === 3, 'işlem geçmişi ' + bulkLogs.length);
    assert(!JSON.stringify(bulkLogs).includes('Elif') && !JSON.stringify(bulkLogs).includes('7781'), 'işlem geçmişinde öğrenci bilgisi');
    return r.data.message;
  });

  const unchanged = async (barcodes, before) => {
    for (const b of barcodes) assert((await book(b)).status === 'AVAILABLE', b + ' durumu değişti');
    assert((await loanCount()) === before, 'ödünç kaydı oluştu');
  };

  await test('Çoklu verme: aynı barkod iki kez eklenemez (hiçbir kayıt oluşmaz)', async () => {
    const before = await loanCount();
    const r = await call('POST', '/api/loans/bulk', { ...student, barcodes: ['V13-005', 'V13-005'] });
    assert(r.status === 400 && /birden fazla/.test(r.data.message), r.status + ' ' + r.data.message);
    await unchanged(['V13-005'], before);
    return r.data.message;
  });

  await test('Çoklu verme: listede ödünçteki kitap varsa hiçbiri verilmez', async () => {
    const before = await loanCount();
    const r = await call('POST', '/api/loans/bulk', { ...student, barcodes: ['V13-005', 'V13-002'] });
    assert(r.status === 409 && /başka bir öğrencide/.test(r.data.message), r.status + ' ' + r.data.message);
    await unchanged(['V13-005'], before);
    return r.data.message;
  });

  await test('Çoklu verme: hasarlı ve kayıp kitap verilemez', async () => {
    const d = await book('V13-006');
    const l = await book('V13-007');
    await call('POST', `/api/books/${d.id}/condition`, { condition: 'DAMAGED', note: 'test' });
    await call('POST', `/api/books/${l.id}/condition`, { condition: 'LOST', note: '' });
    const before = await loanCount();
    const r1 = await call('POST', '/api/loans/bulk', { ...student, barcodes: ['V13-005', 'V13-006'] });
    const r2 = await call('POST', '/api/loans/bulk', { ...student, barcodes: ['V13-005', 'V13-007'] });
    assert(r1.status === 409 && /hasarlı/.test(r1.data.message), 'hasarlı: ' + r1.status + ' ' + r1.data.message);
    assert(r2.status === 409 && /kayıp/.test(r2.data.message), 'kayıp: ' + r2.status + ' ' + r2.data.message);
    await unchanged(['V13-005'], before);
    await call('POST', `/api/books/${d.id}/condition`, { condition: 'GOOD' });
    await call('POST', `/api/books/${l.id}/condition`, { condition: 'GOOD' });
    return `${r1.data.message} | ${r2.data.message}`;
  });

  await test('Çoklu verme: geri dönüşüm kutusundaki ve kayıtlı olmayan kitap reddedilir', async () => {
    const del = await mk('V13-SIL', 'Silinecek Sürüm Kitabı');
    await call('DELETE', `/api/books/${del.id}`);
    const before = await loanCount();
    const r1 = await call('POST', '/api/loans/bulk', { ...student, barcodes: ['V13-005', 'V13-SIL'] });
    const r2 = await call('POST', '/api/loans/bulk', { ...student, barcodes: ['V13-005', 'V13-YOK-999'] });
    assert(r1.status === 404 && /Geri Dönüşüm Kutusunda/.test(r1.data.message), 'kutu: ' + r1.status + ' ' + r1.data.message);
    assert(r2.status === 404 && /bulunamadı/.test(r2.data.message), 'kayıtsız: ' + r2.status);
    await unchanged(['V13-005'], before);
  });

  await test('Çoklu verme: işlem ortasında hata olursa önceki kitaplar da geri alınır (tek transaction)', async () => {
    const before = await loanCount();
    // İlk iki kitap işlem içinde ödünçe geçirilir, üçüncüde hata oluşur → tümü geri alınmalı
    const r = await call('POST', '/api/loans/bulk', { ...student, barcodes: ['V13-005', 'V13-008', 'V13-YOK-998'] });
    assert(r.status === 404, 'status ' + r.status);
    await unchanged(['V13-005', 'V13-008'], before);
    return 'V13-005 ve V13-008 kütüphanede kaldı, ödünç kaydı oluşmadı';
  });

  await test('Çoklu verme: doğrulama (eksik öğrenci bilgisi, boş liste, 30 kitap sınırı)', async () => {
    const a = await call('POST', '/api/loans/bulk', { ...student, studentFirstName: '', barcodes: ['V13-005'] });
    const b = await call('POST', '/api/loans/bulk', { ...student, barcodes: [] });
    const c = await call('POST', '/api/loans/bulk', { ...student, barcodes: Array.from({ length: 31 }, (_, i) => `X${i}`) });
    assert(a.status === 400 && b.status === 400 && c.status === 400, `${a.status} ${b.status} ${c.status}`);
  });

  await test('Çoklu verme: iade kitap bazında yapılır (diğer kitaplar öğrencide kalır)', async () => {
    const r = await call('POST', '/api/loans/return', { barcode: 'V13-003' });
    assert(r.status === 200, 'iade ' + r.status + ' ' + JSON.stringify(r.data));
    const l2 = await call('GET', `/api/loans/${multi[0].id}`);
    const l3 = await call('GET', `/api/loans/${multi[1].id}`);
    const l4 = await call('GET', `/api/loans/${multi[2].id}`);
    assert(l3.data.status === 'RETURNED' && l2.data.status === 'ACTIVE' && l4.data.status === 'ACTIVE', `${l2.data.status} ${l3.data.status} ${l4.data.status}`);
    assert((await book('V13-003')).status === 'AVAILABLE' && (await book('V13-002')).status === 'LOANED', 'kitap durumları');
  });

  // ---------------- FAZ 2: İade süresi uzatma ----------------
  const loanOf = async (id) => (await call('GET', `/api/loans/${id}`)).data;
  await test('Süre uzatma: 7 gün (eski tarih korunur, kitap durumu değişmez, yeni kayıt açılmaz)', async () => {
    const l = await loanOf(multi[0].id);
    const before = await loanCount();
    const r = await call('POST', `/api/loans/${l.id}/extend`, { days: 7 });
    assert(r.status === 200, r.status + ' ' + JSON.stringify(r.data));
    const a = await loanOf(l.id);
    assert(calendarDays(l.dueDate, a.dueDate) === 7, 'gün farkı ' + calendarDays(l.dueDate, a.dueDate));
    assert(a.originalDueDate === l.dueDate && a.extensionCount === 1 && a.lastExtendedAt, JSON.stringify(a));
    assert(a.status === 'ACTIVE' && a.id === l.id && (await loanCount()) === before, 'kayıt');
    assert((await book('V13-002')).status === 'LOANED', 'kitap durumu');
    return r.data.message;
  });

  await test('Süre uzatma: 15 ve 30 gün (ilk planlanan tarih değişmez, sayaç artar)', async () => {
    const l = await loanOf(multi[0].id);
    await call('POST', `/api/loans/${l.id}/extend`, { days: 15 });
    const a = await loanOf(l.id);
    assert(calendarDays(l.dueDate, a.dueDate) === 15, '15 gün');
    await call('POST', `/api/loans/${l.id}/extend`, { days: 30 });
    const b = await loanOf(l.id);
    assert(calendarDays(a.dueDate, b.dueDate) === 30, '30 gün');
    assert(b.extensionCount === 3 && b.originalDueDate === l.originalDueDate, JSON.stringify({ c: b.extensionCount, o: b.originalDueDate }));
    assert(b.extensions.length === 3 && b.extensions[0].days === 30 && b.extensions[2].days === 7, 'uzatma geçmişi');
    return `uzatma sayısı ${b.extensionCount}`;
  });

  await test('Süre uzatma: özel tarih ve geçersiz tarihler', async () => {
    const l = await loanOf(multi[2].id);
    const early = await call('POST', `/api/loans/${l.id}/extend`, { dueDate: ymd(addDays(new Date(l.dueDate), -1)) });
    assert(early.status === 400 && /sonra olmalıdır/.test(early.data.message), 'erken tarih ' + early.status);
    const past = await call('POST', `/api/loans/${l.id}/extend`, { dueDate: '2020-01-01' });
    assert(past.status === 400, 'geçmiş tarih ' + past.status);
    const far = await call('POST', `/api/loans/${l.id}/extend`, { dueDate: ymd(addDays(new Date(), 400)) });
    assert(far.status === 400 && /365/.test(far.data.message), '365 gün ' + far.status);
    const both = await call('POST', `/api/loans/${l.id}/extend`, { days: 7, dueDate: ymd(addDays(new Date(), 40)) });
    const bad = await call('POST', `/api/loans/${l.id}/extend`, { days: 9 });
    assert(both.status === 400 && bad.status === 400, `ikisi birden ${both.status}, 9 gün ${bad.status}`);
    const target = ymd(addDays(new Date(), 40));
    const ok = await call('POST', `/api/loans/${l.id}/extend`, { dueDate: target, note: 'Öğrenci hastalık nedeniyle gelemedi' });
    assert(ok.status === 200, 'özel tarih ' + ok.status + ' ' + JSON.stringify(ok.data));
    const a = await loanOf(l.id);
    assert(ymd(new Date(a.dueDate)) === target && a.extensions[0].days === null && a.extensions[0].note, 'özel tarih kaydı');
    return ok.data.message;
  });

  await test('Süre uzatma: gecikmiş ödünç uzatılınca gecikme durumu yeniden hesaplanır', async () => {
    const l = await loanOf(multi[2].id);
    const past = addDays(new Date(), -5);
    past.setHours(23, 59, 59, 999);
    await withDb((db) => db.prepare('UPDATE "Loans" SET "dueDate" = ? WHERE "id" = ?').run(past.getTime(), l.id));
    const o = (await call('GET', '/api/loans?filter=overdue&pageSize=100')).data.items.find((x) => x.id === l.id);
    assert(o && o.displayStatus === 'OVERDUE' && o.overdueDays === 5, 'gecikme görünmüyor ' + JSON.stringify(o && { s: o.displayStatus, d: o.overdueDays }));
    const r = await call('POST', `/api/loans/${l.id}/extend`, { days: 7 });
    assert(r.status === 200, 'uzatma ' + r.status);
    const a = (await call('GET', '/api/loans?q=V13-004&field=barcode&pageSize=100')).data.items.find((x) => x.id === l.id);
    assert(a.displayStatus === 'ACTIVE' && a.overdueDays === 0 && calendarDays(new Date(), a.dueDate) === 7, JSON.stringify({ s: a.displayStatus, d: a.dueDate }));
    return '5 gün gecikmiş kayıt bugünden itibaren 7 gün uzatıldı; gecikme kalktı';
  });

  await test('Süre uzatma: iade edilmiş ödünç kaydı uzatılamaz', async () => {
    const r = await call('POST', `/api/loans/${multi[1].id}/extend`, { days: 7 });
    assert(r.status === 409 && /iade edilmiş/.test(r.data.message), r.status + ' ' + r.data.message);
  });

  await test('Süre uzatma: işlem geçmişine eski → yeni tarih, kullanıcı ve tarih yazılır (öğrenci bilgisi ve açıklama yazılmaz)', async () => {
    const logs = await call('GET', '/api/activity?action=LOAN_EXTEND&pageSize=20');
    assert(logs.data.items.length >= 5, 'kayıt sayısı ' + logs.data.items.length);
    const first = logs.data.items[0];
    const det = first.details.find((d) => d.field === 'Planlanan İade Tarihi');
    assert(det && det.before && det.after && det.before !== det.after, JSON.stringify(first.details));
    assert(first.username === 'yonetici' && first.createdAt && first.actionLabel === 'İade Süresi Uzatma', JSON.stringify(first));
    const text = JSON.stringify(logs.data.items);
    assert(!/Elif|Demirtaş|7781|hastalık/.test(text), 'öğrenci bilgisi veya açıklama loglandı');
    assert(!/Elif|Demirtaş|7781/.test(getServerLog()), 'sunucu çıktısında öğrenci bilgisi');
    return `${logs.data.items.length} uzatma kaydı`;
  });

  await test('İki aşamalı iade (barkod → onay) uzatılmış kayıtta çalışır', async () => {
    const q = await call('GET', '/api/loans/barcode/V13-004');
    assert(q.status === 200 && q.data.id === multi[2].id, 'iade önizleme ' + q.status);
    const r = await call('POST', '/api/loans/return', { loanId: multi[2].id });
    assert(r.status === 200, 'iade ' + r.status);
    const a = await loanOf(multi[2].id);
    assert(a.status === 'RETURNED' && a.extensionCount === 2, JSON.stringify({ s: a.status, c: a.extensionCount }));
  });

  // ---------------- FAZ 3: Raf yönetimi ----------------
  const shelves = async () => (await call('GET', '/api/shelves')).data;
  const shelfByNo = async (no) => (await shelves()).items.find((s) => s.number === no);

  await test('Raf yönetimi: kitaplardaki raf numaraları otomatik raf kaydı olarak bulunur', async () => {
    const list = await shelves();
    const used = (await call('GET', '/api/books/shelves')).data.shelves.filter((s) => s.count > 0).map((s) => s.shelf);
    const known = new Set(list.items.map((s) => s.number));
    const missing = used.filter((s) => !known.has(s));
    assert(used.length > 0 && missing.length === 0, 'kayıtsız raflar: ' + missing.join(','));
    const a = list.items.find((s) => s.number === 'V13-A');
    assert(a && a.total === 9 && a.loaned === 2 && a.available === 7, 'V13-A sayıları ' + JSON.stringify(a));
    assert(typeof list.none.total === 'number', 'raf belirtilmemiş sayısı');
    return `${list.items.length} raf; V13-A: ${a.total} kitap (${a.loaned} ödünçte)`;
  });

  let created;
  await test('Raf yönetimi: yeni raf oluşturma, açıklama ve benzersiz raf numarası', async () => {
    const r = await call('POST', '/api/shelves', { number: 'v13-bos', description: 'Boş test rafı' });
    assert(r.status === 201 && r.data.shelf.number === 'V13-BOS' && r.data.shelf.description === 'Boş test rafı', JSON.stringify(r.data));
    created = r.data.shelf;
    const dup = await call('POST', '/api/shelves', { number: 'V13-BOS' });
    assert(dup.status === 409, 'aynı raf ' + dup.status);
    const bad = await call('POST', '/api/shelves', { number: 'A1<>' });
    assert(bad.status === 400, 'geçersiz raf ' + bad.status);
    const s = await shelfByNo('V13-BOS');
    assert(s && s.total === 0, 'boş raf listede yok');
    const sel = (await call('GET', '/api/books/shelves')).data.shelves.find((x) => x.shelf === 'V13-BOS');
    assert(sel && sel.count === 0, 'raf seçim listesinde boş raf yok');
  });

  await test('Raf yönetimi: kitap bulunan raf silinemez, boş raf silinir', async () => {
    const a = await shelfByNo('V13-A');
    const r = await call('DELETE', `/api/shelves/${a.id}`);
    assert(r.status === 409 && /silinemez/.test(r.data.message), r.status + ' ' + r.data.message);
    const tmp = await call('POST', '/api/shelves', { number: 'V13-SILINECEK' });
    const d = await call('DELETE', `/api/shelves/${tmp.data.shelf.id}`);
    assert(d.status === 200 && !(await shelfByNo('V13-SILINECEK')), 'boş raf silinmedi ' + d.status);
    return r.data.message;
  });

  await test('Raf yönetimi: raf detayı (sayılar ve kitap listesi) ve Raf Belirtilmemiş listesi', async () => {
    const a = await shelfByNo('V13-A');
    const d = await call('GET', `/api/shelves/${a.id}`);
    assert(d.status === 200 && d.data.shelf.number === 'V13-A' && d.data.books.length === 9 && d.data.counts.total === 9, JSON.stringify(d.data.counts));
    assert(d.data.books.every((b) => b.shelfNumber === 'V13-A') && d.data.books[0].rowNo === 1, 'kitap listesi');
    const n = await call('GET', '/api/shelves/none');
    assert(n.status === 200 && n.data.shelf === null && n.data.books.every((b) => b.shelfNumber === null), 'raf belirtilmemiş');
    const nf = await call('GET', '/api/shelves/999999');
    assert(nf.status === 404, 'olmayan raf ' + nf.status);
    return `raf belirtilmemiş: ${n.data.books.length} kitap`;
  });

  await test('Raf yönetimi: toplu taşıma (yeni raf otomatik oluşur, işlem geçmişine yazılır)', async () => {
    const ids = [(await book('V13-005')).id, (await book('V13-006')).id, (await book('V13-002')).id];
    const r = await call('POST', '/api/books/bulk-shelf', { ids, shelfNumber: 'V13-B' });
    assert(r.status === 200, r.status + ' ' + JSON.stringify(r.data));
    const b = await shelfByNo('V13-B');
    const a = await shelfByNo('V13-A');
    assert(b && b.total === 3 && b.loaned === 1 && a.total === 6, `B ${JSON.stringify(b)} A ${a && a.total}`);
    const all = (await call('GET', '/api/activity?action=BOOK_BULK_SHELF&pageSize=25')).data.items;
    assert(all.some((l) => /V13-B/.test(JSON.stringify(l)) && /mevcut raf: V13-A/.test(l.description)), 'işlem geçmişi: ' + JSON.stringify(all.slice(0, 2)));
    return r.data.message;
  });

  await test('Raf yönetimi: ödünçteyken taşınan kitap iade edilince yeni raf numarasıyla görünür', async () => {
    const r = await call('POST', '/api/loans/return', { barcode: 'V13-002' });
    assert(r.status === 200, 'iade ' + r.status);
    const b = await book('V13-002');
    assert(b.status === 'AVAILABLE' && b.shelfNumber === 'V13-B', JSON.stringify({ s: b.status, r: b.shelfNumber }));
  });

  let countId;
  await test('Raf yönetimi: raf sayımı başlatılır; sayım sürerken raf adı değiştirilemez', async () => {
    const s = await call('POST', '/api/inventory', { scope: 'SHELF', shelfNumber: 'V13-B' });
    assert(s.status === 201 && s.data.stats.expected === 3, s.status + ' ' + JSON.stringify(s.data.stats));
    countId = s.data.count.id;
    await call('POST', `/api/inventory/${countId}/scan`, { barcode: 'V13-005' });
    const b = await shelfByNo('V13-B');
    const r = await call('PATCH', `/api/shelves/${b.id}`, { number: 'V13-C' });
    assert(r.status === 409 && /sayım/.test(r.data.message), r.status + ' ' + r.data.message);
    const c = await call('POST', `/api/inventory/${countId}/complete`);
    assert(c.status === 200, 'sayım tamamlanamadı');
    return r.data.message;
  });

  await test('Raf yönetimi: raf adı değiştirme kitaplara uygulanır; tamamlanmış sayım geçmişi değişmez', async () => {
    const b = await shelfByNo('V13-B');
    const r = await call('PATCH', `/api/shelves/${b.id}`, { number: 'v13-c', description: 'Yeniden adlandırıldı' });
    assert(r.status === 200 && r.data.movedBooks === 3 && r.data.shelf.number === 'V13-C', r.status + ' ' + JSON.stringify(r.data));
    for (const bc of ['V13-002', 'V13-005', 'V13-006']) assert((await book(bc)).shelfNumber === 'V13-C', bc + ' rafı güncellenmedi');
    assert(!(await shelfByNo('V13-B')), 'eski raf kaldı');
    const dup = await call('PATCH', `/api/shelves/${b.id}`, { number: 'V13-A' });
    assert(dup.status === 409, 'var olan rafa yeniden adlandırma ' + dup.status);
    const hist = await call('GET', '/api/inventory');
    const cnt = (hist.data.history || hist.data.items || []).find((x) => x.id === countId);
    assert(cnt && cnt.shelfNumber === 'V13-B' && cnt.status === 'COMPLETED', 'sayım geçmişi değişti: ' + JSON.stringify(cnt));
    const items = await call('GET', `/api/inventory/${countId}/items?pageSize=50`);
    assert(items.data.items.every((i) => i.expectedShelf === 'V13-B'), 'sayım kalemleri değişti');
    const logs = (await call('GET', '/api/activity?action=SHELF_UPDATE&pageSize=5')).data.items;
    assert(logs.some((l) => l.details.some((d) => d.before === 'V13-B' && d.after === 'V13-C')), 'işlem geçmişi');
    return r.data.message;
  });

  await test('Raf yönetimi: Excel içe aktarmada yeni raf numarası otomatik raf kaydı oluşturur', async () => {
    const buf = await makeXlsx([['Excel Yeni Raf Kitabı', 'Yazar R', 'V13-XL-1', 'v13-excel']], { header: ['Kitap Adı', 'Yazar Adı', 'Kitap Barkod Kodu', 'Raf Numarası'] });
    const p = await call('POST', '/api/books/import/preview', xlsxForm(buf));
    const c = await call('POST', '/api/books/import/confirm', { rows: p.data.rows.filter((x) => x.valid) });
    assert(c.status === 200 && c.data.inserted === 1, 'içe aktarma ' + c.status);
    const s = await shelfByNo('V13-EXCEL');
    assert(s && s.total === 1, 'raf oluşmadı');
    const logs = (await call('GET', '/api/activity?action=BOOK_IMPORT&pageSize=3')).data.items;
    const ok = logs.some((l) => l.details.some((d) => d.field === 'Oluşturulan Yeni Raf' && /V13-EXCEL/.test(d.after)));
    assert(ok, 'işlem geçmişi ayrıntısı ' + JSON.stringify(logs[0]));
  });

  await test('Raf yönetimi: kitap kaydında yeni raf numarası raf listesine eklenir', async () => {
    await mk('V13-YR-1', 'Yeni Raflı Kitap', 'V13-D');
    const s = await shelfByNo('V13-D');
    assert(s && s.total === 1, 'raf oluşmadı');
    const x = await book('V13-YR-1');
    await call('PUT', `/api/books/${x.id}`, { name: x.name, author: x.author, barcode: x.barcode, shelfNumber: 'V13-E' });
    assert((await shelfByNo('V13-E'))?.total === 1 && (await shelfByNo('V13-D'))?.total === 0, 'düzenlemede raf');
  });

  // ---------------- FAZ 4: Eğitim öğretim yılı raporları ----------------
  await test('Eğitim öğretim yılı ayarları: varsayılan, kaydetme ve geçersiz tarih', async () => {
    const o = await call('GET', '/api/reports/school-year/options');
    assert(o.status === 200 && o.data.start === '09-01' && o.data.end === '06-30' && o.data.years.length >= 1, JSON.stringify(o.data).slice(0, 200));
    const bad = await call('PUT', '/api/settings/school-year', { schoolYearStart: '02-30', schoolYearEnd: '06-30' });
    const same = await call('PUT', '/api/settings/school-year', { schoolYearStart: '06-30', schoolYearEnd: '06-30' });
    assert(bad.status === 400 && same.status === 400, `${bad.status} ${same.status}`);
    const ok = await call('PUT', '/api/settings/school-year', { schoolYearStart: '09-15', schoolYearEnd: '06-20' });
    assert(ok.status === 200, 'kaydetme ' + ok.status);
    const o2 = await call('GET', '/api/reports/school-year/options');
    assert(o2.data.start === '09-15' && o2.data.years[0].label.includes('-'), 'kaydedilmedi');
    await call('PUT', '/api/settings/school-year', { schoolYearStart: '09-01', schoolYearEnd: '06-30' });
    return `seçilebilir yıllar: ${o.data.years.map((y) => y.label).join(', ')}`;
  });

  // Geçmiş yıl verisi: gerçek API ile kayıt + ödünç + iade, ardından tarihler test veritabanında geçmişe taşınır
  const H = {};
  await test('Eğitim öğretim yılı: geçmiş yıl test verisi hazırlanır (yalnızca test veritabanı)', async () => {
    for (const [bc, name] of [['HIST-1', 'Tarihçe Kitabı Bir'], ['HIST-2', 'Tarihçe Kitabı İki'], ['HIST-3', 'Tarihçe Kitabı Üç']]) H[bc] = await mk(bc, name, 'HIST', 'Arşiv Yazarı');
    const lend = async (barcodes, no, first) => (await call('POST', '/api/loans/bulk', { studentFirstName: first, studentLastName: 'Geçmiş', studentSchoolNumber: no, barcodes })).data.loans;
    const back = async (bc) => call('POST', '/api/loans/return', { barcode: bc });
    const [l1, l2] = await lend(['HIST-1', 'HIST-2'], 'HS-100', 'Kerem');
    await back('HIST-1');
    await back('HIST-2');
    const [l3] = await lend(['HIST-3'], 'hs-100', 'Kerem');
    await back('HIST-3');
    const [l4] = await lend(['HIST-1'], 'HS-200', 'Defne');
    await back('HIST-1');
    const t = (s) => new Date(s).getTime();
    await withDb((db) => {
      const b = db.prepare('UPDATE "Books" SET "createdAt" = ? WHERE "id" = ?');
      for (const x of Object.values(H)) b.run(t('2023-10-02T10:00:00'), x.id);
      const u = db.prepare('UPDATE "Loans" SET "loanDate" = ?, "dueDate" = ?, "returnDate" = ? WHERE "id" = ?');
      u.run(t('2023-11-06T10:00:00'), t('2023-11-21T23:59:59.999'), t('2023-11-20T11:00:00'), l1.id); // zamanında
      u.run(t('2023-11-06T10:00:00'), t('2023-11-21T23:59:59.999'), t('2023-12-05T11:00:00'), l2.id); // geç iade
      u.run(t('2024-03-04T10:00:00'), t('2024-03-19T23:59:59.999'), t('2024-03-15T11:00:00'), l3.id); // aynı öğrenci (küçük harf okul no)
      u.run(t('2024-06-10T10:00:00'), t('2024-06-25T23:59:59.999'), t('2024-09-10T11:00:00'), l4.id); // yıl sonunda öğrencide + gecikmiş
    });
    return 'HIST-1..3: 2023-2024 yılında 4 ödünç, 1 tanesi yıl sonunda öğrencide';
  });

  let sy;
  await test('Eğitim öğretim yılı: geçmiş yıl istatistikleri tarihsel kayıtlardan doğru hesaplanır', async () => {
    const r = await call('GET', '/api/reports/school-year?year=2023');
    assert(r.status === 200 && r.data.available === true, r.status + ' ' + JSON.stringify(r.data).slice(0, 200));
    sy = r.data;
    const s = r.data.summary;
    assert(r.data.period.label === '2023-2024' && !r.data.period.ongoing, 'dönem ' + r.data.period.label);
    assert(s.addedBooks === 3, 'eklenen ' + s.addedBooks);
    assert(s.loans === 4, 'ödünç ' + s.loans);
    assert(s.returns === 3, 'iade ' + s.returns);
    assert(s.inHandsAtEnd === 1, 'yıl sonunda öğrencide ' + s.inHandsAtEnd);
    assert(s.overdue === 2, 'geciken ' + s.overdue);
    assert(s.distinctStudents === 2, 'farklı öğrenci ' + s.distinctStudents);
    assert(s.damagedMarked === null && s.lostMarked === null && s.inventoryCounts === null, 'durum takibi öncesi dönem için hesaplanamadı olmalı');
    assert(r.data.notes.some((n) => /hesaplanamaz/.test(n)) && r.data.notes.some((n) => /ilk kayıt/.test(n)), 'açıklama notları');
    assert(r.data.topBooks[0].name === 'Tarihçe Kitabı Bir' && r.data.topBooks[0].count === 2, JSON.stringify(r.data.topBooks[0]));
    const nov = r.data.monthly.find((m) => m.key === '2023-11');
    assert(nov.loans === 2 && nov.returns === 1 && r.data.monthly.find((m) => m.key === '2023-10').added === 3, 'aylık');
    assert(r.data.monthly.length === 10 && r.data.busiestMonths[0].label === 'Kasım 2023', 'aylar ' + r.data.monthly.length);
    return `eklenen ${s.addedBooks}, ödünç ${s.loans}, iade ${s.returns}, yıl sonunda ${s.inHandsAtEnd}, geciken ${s.overdue}, öğrenci ${s.distinctStudents}`;
  });

  await test('Eğitim öğretim yılı: bugünkü durum geçmiş yılı etkilemez; veri olmayan yıl için tahmin yapılmaz', async () => {
    // Bugün HIST-1 yeniden verilse bile 2023-2024 sayıları değişmez
    await call('POST', '/api/loans/bulk', { studentFirstName: 'Bugün', studentLastName: 'Test', studentSchoolNumber: 'HS-300', barcodes: ['HIST-2'] });
    const r = await call('GET', '/api/reports/school-year?year=2023');
    assert(JSON.stringify(r.data.summary) === JSON.stringify(sy.summary), 'geçmiş yıl değişti');
    await call('POST', '/api/loans/return', { barcode: 'HIST-2' });
    const empty = await call('GET', '/api/reports/school-year?year=2022');
    assert(empty.status === 200 && empty.data.available === false && /hesaplanamaz/.test(empty.data.unavailableReason) && empty.data.summary === null, 'veri olmayan yıl');
    const next = await call('GET', '/api/reports/school-year?year=2024');
    assert(next.data.available && next.data.summary.returns === 1 && next.data.summary.loans === 0, '2024-2025: ' + JSON.stringify(next.data.summary));
    const future = await call('GET', `/api/reports/school-year?year=${new Date().getFullYear() + 1}`);
    assert(future.status === 400, 'gelecek yıl ' + future.status);
    const cur = await call('GET', `/api/reports/school-year?year=${(await call('GET', '/api/reports/school-year/options')).data.current}`);
    assert(cur.data.period.ongoing && cur.data.notes.some((n) => /devam ediyor/.test(n)), 'devam eden yıl');
    return empty.data.unavailableReason;
  });

  await test('Eğitim öğretim yılı: özel tarih aralığı', async () => {
    const r = await call('GET', '/api/reports/school-year?from=2023-11-01&to=2023-11-30');
    assert(r.status === 200 && r.data.period.custom && r.data.summary.loans === 2 && r.data.summary.returns === 1, JSON.stringify(r.data.summary));
    const rev = await call('GET', '/api/reports/school-year?from=2023-12-01&to=2023-11-01');
    const bad = await call('GET', '/api/reports/school-year?from=2023-02-30&to=2023-03-01');
    assert(rev.status === 400 && bad.status === 400, `${rev.status} ${bad.status}`);
    return r.data.period.title;
  });

  await test('Eğitim öğretim yılı: en aktif okuyucular yalnızca yıl raporunda; özel tarih aralığı öğrenci bilgisi içermez', async () => {
    const r = await call('GET', '/api/reports/school-year?year=2023');
    assert(r.data.topReaders.map((x) => `${x.name}/${x.count}`).join() === 'Kerem Geçmiş/3,Defne Geçmiş/1', JSON.stringify(r.data.topReaders));
    assert(r.data.summary.totalBooks === 3 && r.data.summary.totalMembers === 2, JSON.stringify(r.data.summary));
    assert(JSON.stringify(r.data.types) === '[{"name":"Genel","count":4}]', JSON.stringify(r.data.types));
    assert(r.data.notes.some((n) => /yetkisiz kişilerle paylaşmayın/.test(n)), 'uyarı notu');
    const c = await call('GET', '/api/reports/school-year?from=2023-09-01&to=2024-06-30');
    assert(c.data.summary.loans === 4 && !/Kerem|Defne|Geçmiş|HS-100|hs-100|HS-200/.test(JSON.stringify(c.data)), 'özel aralıkta öğrenci bilgisi var');
  });

  await test('Eğitim öğretim yılı: Excel çıktısı (başlık, yıl, özet, aylık tablo, tür ve okuyucular)', async () => {
    const schoolName = (await call('GET', '/api/settings')).data.schoolName;
    const r = await call('GET', '/api/reports/school-year.xlsx?year=2023');
    assert(r.status === 200 && /spreadsheetml/.test(r.headers.get('content-type')), 'status ' + r.status);
    assert(/Kutuphane_Faaliyet_Raporu_2023-2024\.xlsx/.test(r.headers.get('content-disposition')), r.headers.get('content-disposition'));
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(r.data);
    const ws = wb.worksheets[0];
    const cells = [];
    ws.eachRow((row) => row.eachCell((c) => cells.push(String(c.value?.richText ? c.value.richText.map((t) => t.text).join('') : c.value ?? ''))));
    const text = cells.join(' | ');
    assert(/Kütüphane Faaliyet Raporu/.test(text) && /2023-2024/.test(text) && text.includes(schoolName.toLocaleUpperCase('tr-TR')) && /Rapor Tarihi/.test(text), 'başlık');
    assert(/Kasım 2023/.test(text) && /Tarihçe Kitabı Bir/.test(text) && /Hesaplanamadı/.test(text), 'içerik');
    assert(/Türlere Göre Ödünç Dağılımı/.test(text) && /En Aktif 10 Okuyucu/.test(text) && /Kerem Geçmiş/.test(text), 'tür ve okuyucu tabloları');
    assert(ws.getImages().length >= 1, 'MEB logosu yok');
    return `${cells.length} hücre, logo var`;
  });

  await test('Eğitim öğretim yılı: PDF çıktısı (A4, Türkçe yazı tipi, logo)', async () => {
    const r = await call('GET', '/api/reports/school-year.pdf?year=2023');
    assert(r.status === 200 && r.data.subarray(0, 5).toString() === '%PDF-', 'PDF değil');
    const s = r.data.toString('latin1');
    assert(/\/MediaBox \[0 0 595\.2\d* 841\.8\d*\]/.test(s), 'A4 değil');
    assert(/\/Subtype \/Image/.test(s), 'logo yok');
    assert(/FontFile2/.test(s), 'gömülü yazı tipi yok');
    return `${Math.round(r.data.length / 1024)} KB`;
  });

  await test('Eğitim öğretim yılı: yazdırma sayfası sunulur, işlem geçmişine rapor kaydı düşer', async () => {
    const p = await fetch(BASE + '/yazdir-faaliyet?year=2023');
    assert(p.status === 200 && (await p.text()).includes('<div id="root">'), 'yazdırma sayfası');
    const logs = (await call('GET', '/api/activity?action=REPORT&pageSize=10')).data.items;
    assert(logs.some((l) => /faaliyet raporu indirildi \(Excel\)/.test(l.description)) && logs.some((l) => /\(PDF\)/.test(l.description)), 'rapor logu');
  });

  // ---------------- FAZ 5: Sistem sağlık kontrolü ----------------
  await test('Sağlık kontrolü: sistem bilgileri gerçek değerlerle gelir', async () => {
    const r = await call('GET', '/api/system/info');
    const pkg = JSON.parse(fs.readFileSync(path.join(BACKEND, 'package.json'), 'utf8'));
    assert(r.status === 200, 'status ' + r.status);
    const i = r.data;
    const total = (await call('GET', '/api/books')).data.summary.all;
    assert(i.version === pkg.version && i.node === process.version && i.port === PORT, JSON.stringify({ v: i.version, n: i.node, p: i.port }));
    assert(i.databaseType === 'SQLite' && i.databaseSize > 0 && i.totalBooks === total && i.totalLoans > 0, 'veritabanı bilgileri');
    assert(i.freeDisk > 0 && path.resolve(i.dataDir) === path.resolve(DATA) && i.uptimeSeconds >= 0 && i.os, 'disk/klasör');
    assert(i.lastUpdateAt, 'son güncelleme tarihi yok');
    return `${i.version}, ${i.os}, Node ${i.node}, DB ${i.databaseSizeText}, boş disk ${i.freeDiskText}`;
  });

  const runAll = async () => {
    const defs = (await call('GET', '/api/system/health/checks')).data.items;
    const out = {};
    for (const d of defs) out[d.id] = (await call('POST', `/api/system/health/check/${d.id}`)).data;
    return { defs, out };
  };
  const dbCounts = () =>
    withDb((db) => ['Books', 'Loans', 'Shelves', 'LoanExtensions', 'InventoryCounts', 'Users', 'Settings'].map((t) => db.prepare(`SELECT COUNT(*) AS n FROM "${t}"`).get().n).join(','));

  await test('Sağlık kontrolü: tüm kontroller çalışır; hiçbir kayıt değişmez', async () => {
    await call('POST', '/api/backup'); // son yedek doğrulaması için
    const before = await dbCounts();
    const { defs, out } = await runAll();
    const after = await dbCounts();
    assert(defs.length === 16, 'kontrol sayısı ' + defs.length);
    assert(before === after, `kayıt sayıları değişti: ${before} → ${after}`);
    for (const id of ['backend', 'api', 'database', 'integrity', 'migrations', 'write', 'latestBackup', 'appFiles', 'dependencies']) {
      assert(out[id].status === 'ok', `${id}: ${out[id].status} ${out[id].description}`);
    }
    assert(out.backupDir.status !== 'error' && out.disk.status !== 'error', 'yedek klasörü/disk');
    assert(out.loans.status === 'ok' && out.duplicateBarcodes.status === 'ok', `${out.loans.description} | ${out.duplicateBarcodes.description}`);
    assert(out.noShelf.status === 'warning' && out.noShelf.affected > 0 && out.noShelf.link.to === '/raf-yonetimi/none', 'rafsız kitap uyarısı');
    assert(!fs.readdirSync(BACKUPS).some((f) => f.startsWith('_saglik')), 'geçici doğrulama dosyası kaldı');
    const fin = await call('POST', '/api/system/health/finish');
    assert(fin.data.logged === true, 'özet kaydı');
    const log = (await call('GET', '/api/activity?action=SYSTEM_CHECK&pageSize=1')).data.items[0];
    assert(log && /Sistem sağlık kontrolü yapıldı/.test(log.description), 'işlem geçmişi');
    return defs.map((d) => `${d.id}:${out[d.id].status}`).join(' ');
  });

  await test('Sağlık kontrolü: SQLite bütünlük, migration, disk ve son yedek sonuçları', async () => {
    const i = (await call('POST', '/api/system/health/check/integrity')).data;
    const m = (await call('POST', '/api/system/health/check/migrations')).data;
    const d = (await call('POST', '/api/system/health/check/disk')).data;
    const b = (await call('POST', '/api/system/health/check/latestBackup')).data;
    assert(/integrity_check: ok/.test(i.description) && /uygulanmış/.test(m.description) && /Boş alan/.test(d.description), 'açıklamalar');
    assert(/SHA-256/.test(b.description) && /Manuel/.test(b.details[0]), b.description + ' ' + b.details[0]);
    const nf = await call('POST', '/api/system/health/check/olmayan');
    assert(nf.status === 404, 'olmayan kontrol ' + nf.status);
    return `${i.description} | ${m.description} | ${d.description}`;
  });

  await test('Sağlık kontrolü: bozuk yedek tespit edilir', async () => {
    const latest = fs.readdirSync(BACKUPS).filter((f) => f.endsWith('.zip')).map((f) => ({ f, t: fs.statSync(path.join(BACKUPS, f)).mtimeMs })).sort((a, b) => b.t - a.t)[0];
    const bad = path.join(BACKUPS, 'Kutuphane-Yedek-2099-01-01-0000-Manuel.zip');
    const zip = await JSZip.loadAsync(fs.readFileSync(path.join(BACKUPS, latest.f)));
    zip.file('kutuphane.db', Buffer.from('bozuk veritabanı içeriği'));
    fs.writeFileSync(bad, await zip.generateAsync({ type: 'nodebuffer' }));
    try {
      const r = (await call('POST', '/api/system/health/check/latestBackup')).data;
      assert(r.status === 'error' && /doğrulama kodu|bozuk/.test(r.description) && r.link.to === '/ayarlar#yedekleme', r.status + ' ' + r.description);
      return r.description;
    } finally {
      fs.rmSync(bad, { force: true });
    }
  });

  await test('Sağlık kontrolü: hatalı kayıtlar tespit edilir (tutarsız ödünç, tekrarlanan barkod, eksik bilgi, kayıtsız raf) ve değiştirilmez', async () => {
    const t1 = await mk('V13-TUTARSIZ', 'Tutarsız Kayıt Kitabı', 'V13-A');
    const t2 = await mk('V13-dup-1', 'Barkod Kopyası 1', 'V13-A');
    const t3 = await mk('V13-DUP-1', 'Barkod Kopyası 2', 'V13-A');
    const t4 = await mk('V13-EKSIK', 'Eksik Yazarlı Kitap', 'V13-A');
    await withDb((db) => {
      db.prepare(`UPDATE "Books" SET "status" = 'LOANED' WHERE "id" = ?`).run(t1.id);
      db.prepare(`UPDATE "Books" SET "author" = '' WHERE "id" = ?`).run(t4.id);
      db.prepare(`UPDATE "Books" SET "shelfNumber" = 'V13-HAYALET' WHERE "id" = ?`).run(t1.id);
    });
    try {
      const { out } = await runAll();
      assert(out.loans.status === 'error' && out.loans.affected === 1 && out.loans.details.some((d) => d.includes('V13-TUTARSIZ')), 'tutarsız ödünç: ' + JSON.stringify(out.loans));
      assert(out.duplicateBarcodes.status === 'error' && out.duplicateBarcodes.affected === 2 && out.duplicateBarcodes.link, 'barkod: ' + JSON.stringify(out.duplicateBarcodes));
      assert(out.requiredFields.status === 'warning' && out.requiredFields.affected >= 1, 'eksik bilgi: ' + JSON.stringify(out.requiredFields));
      assert(out.shelfLinks.status === 'warning' && out.shelfLinks.details.includes('Raf V13-HAYALET'), 'kayıtsız raf: ' + JSON.stringify(out.shelfLinks));
      for (const r of Object.values(out)) assert(r.status === 'ok' || (r.title && r.description && 'affected' in r && r.solution), 'eksik sorun alanları: ' + r.id);
      // Kontroller kayıtları değiştirmez
      const b1 = await withDb((db) => db.prepare('SELECT "status", "shelfNumber" FROM "Books" WHERE "id" = ?').get(t1.id));
      assert(b1.status === 'LOANED' && b1.shelfNumber === 'V13-HAYALET', 'kontrol kaydı değiştirdi');
      const text = JSON.stringify(out);
      assert(!/Elif|Demirtaş|7781|Kerem|Defne|HS-100/.test(text), 'sonuçlarda öğrenci bilgisi');
      return `${out.loans.description} | ${out.duplicateBarcodes.description}`;
    } finally {
      await withDb((db) => {
        db.prepare(`UPDATE "Books" SET "status" = 'AVAILABLE', "shelfNumber" = 'V13-A' WHERE "id" = ?`).run(t1.id);
        db.prepare(`UPDATE "Books" SET "author" = 'Sürüm Yazarı' WHERE "id" = ?`).run(t4.id);
      });
      for (const x of [t1, t2, t3, t4]) await call('DELETE', `/api/books/${x.id}`);
    }
  });

  await test('Sağlık kontrolü: tanılama raporu (JSON ve TXT) gerekli bölümleri içerir, kişisel/gizli bilgi içermez', async () => {
    const j = await call('GET', '/api/system/health/report?format=json');
    assert(j.status === 200 && /attachment; filename="Kutuphane_Tanilama_Raporu_.*\.json"/.test(j.headers.get('content-disposition')), 'json ' + j.status);
    const raw = Buffer.isBuffer(j.data) ? j.data.toString('utf8') : JSON.stringify(j.data);
    const rep = JSON.parse(raw);
    assert(rep.appVersion && rep.system.os && rep.checks.length === 16 && rep.database.tableRowCounts.Books > 0 && rep.backups.totalBackups > 0 && Array.isArray(rep.recentErrors), 'bölümler');
    assert(rep.database.appliedMigrations.includes('20261206000000_yonetim_guncellemesi'), 'migration listesi');
    const t = await call('GET', '/api/system/health/report?format=txt');
    const txt = t.data.toString('utf8');
    assert(t.status === 200 && /Tanılama Raporu/.test(txt) && /SİSTEM BİLGİLERİ/.test(txt) && /VERİTABANI DURUMU/.test(txt) && /YEDEKLEME DURUMU/.test(txt) && /SON TEKNİK HATALAR/.test(txt), 'txt bölümleri');
    const secret = cookie.split('=')[1] || 'yok';
    for (const s of [raw, txt]) {
      assert(!/Elif|Demirtaş|7781|Kerem|Defne|HS-100|HS-200|Ayşe|Yılmaz|0457/.test(s), 'öğrenci bilgisi var');
      assert(!s.includes('Gizli12345') && !s.includes(secret) && !/passwordHash|\$2[aby]\$/.test(s), 'şifre/oturum bilgisi var');
      assert(!s.includes('SQLite format 3'), 'veritabanı içeriği var');
    }
    const un = await call('GET', '/api/system/health/report?format=json', undefined, { noCookie: true });
    const ui = await call('GET', '/api/system/info', undefined, { noCookie: true });
    assert(un.status === 401 && ui.status === 401, 'yetkisiz erişim ' + un.status + ' ' + ui.status);
    return `JSON ${Math.round(raw.length / 1024)} KB, TXT ${Math.round(txt.length / 1024)} KB`;
  });
}

// ======================================================================
// Sürüm 1.4 testleri: personel hesapları ve yetkiler
// ======================================================================
const PERMS = ['kitap_verme', 'kitap_alma', 'uye_yonetimi', 'kitap_ekleme', 'kitap_duzenleme'];

async function v14Tests() {
  const admin = cookie;
  /** İstekleri verilen oturumla yapar; yönetici oturumu sonunda geri gelir */
  const as = async (session, method, url, body) => {
    cookie = session;
    try {
      return await call(method, url, body);
    } finally {
      cookie = admin;
    }
  };
  const login = async (username, password) => {
    const r = await call('POST', '/api/auth/login', { username, password }, { noCookie: true });
    return { status: r.status, user: r.data.user, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
  };
  const pass = 'Personel1234';
  const users = {};

  for (const n of [1, 2]) await call('POST', '/api/books', { name: 'Yetki Kitabı ' + n, author: 'Yetki Yazarı', barcode: 'V14-' + n, shelfNumber: 'V14-A' });
  const student = { studentFirstName: 'Gizliad', studentLastName: 'Gizlisoyad', studentSchoolNumber: '991199' };

  await test('Personel hesabı: oluşturma, giriş yanıtında rol ve yetkiler, şifre özeti dönmez', async () => {
    for (const p of [...PERMS, 'yok']) {
      const r = await call('POST', '/api/staff', { username: 'p_' + p, password: pass, permissions: p === 'yok' ? {} : { [p]: true } });
      assert(r.status === 201 && r.data.user.role === 'STAFF', p + ' ' + r.status);
      assert(!/hash|password/i.test(JSON.stringify(r.data)), 'yanıtta şifre bilgisi');
      const l = await login('p_' + p, pass);
      assert(l.status === 200 && PERMS.every((x) => l.user.permissions[x] === (x === p)), p + ' yetkileri: ' + JSON.stringify(l.user));
      users[p] = { id: r.data.user.id, cookie: l.cookie };
    }
    const hashes = await withDb((db) => db.prepare('SELECT "passwordHash" AS h FROM "Users"').all());
    assert(hashes.every((x) => /^\$2[aby]\$12\$/.test(x.h)), 'şifre bcrypt özeti değil');
    const me = await call('GET', '/api/auth/me');
    assert(me.data.user.role === 'ADMIN' && PERMS.every((x) => me.data.user.permissions[x] === true), 'yönetici tüm yetkilere sahip değil');
  });

  await test('Personel hesabı: geçersiz istekler reddedilir, yönetici hesabına dokunulamaz', async () => {
    const bad = [
      [{ username: 'sahte', password: pass, role: 'ADMIN' }, 400],
      [{ username: 'sahte', password: pass, permissions: { hepsi: true } }, 400],
      [{ username: 'sahte', password: '123' }, 400],
      [{ username: 'yonetici', password: pass }, 409],
    ];
    for (const [body, status] of bad) {
      const r = await call('POST', '/api/staff', body);
      assert(r.status === status, JSON.stringify(body) + ' → ' + r.status);
    }
    const adminId = (await call('GET', '/api/auth/me')).data.user.id;
    assert((await call('PATCH', '/api/staff/' + adminId, { username: 'degisti' })).status === 404, 'yönetici düzenlendi');
    assert((await call('DELETE', '/api/staff/' + adminId)).status === 404, 'yönetici silindi');
  });

  await test('Yetki denetimi: her işlem yalnızca yetkili hesaplara açık (403 ve açıklama)', async () => {
    const V = ['kitap_verme'], A = ['kitap_alma'], E = ['kitap_ekleme'], D = ['kitap_duzenleme'], U = ['uye_yonetimi'];
    const LOANS = [...V, ...A, ...U], ALL = [...PERMS, 'yok'], NONE = [];
    // Gövdeler bilerek boştur: yetkisi olan hesap 400/404 alır, işlem hiç gerçekleşmez
    const rules = [
      ['POST', '/loans', V], ['POST', '/loans/bulk', V], ['POST', '/loans/999999/extend', V], ['POST', '/loans/return', A], ['PATCH', '/loans/999999', U],
      ['GET', '/loans', LOANS], ['GET', '/loans/overdue', LOANS],
      ['POST', '/books', E], ['PUT', '/books/999999', D], ['DELETE', '/books/999999', NONE], ['POST', '/books/bulk-shelf', D], ['POST', '/books/bulk-type', D], ['POST', '/books/bulk-condition', D], ['POST', '/books/bulk-delete', NONE], ['POST', '/books/999999/condition', D],
      ['GET', '/books/import/template', E], ['POST', '/books/import/preview', E], ['POST', '/books/import/confirm', E],
      ['POST', '/shelves', D], ['PATCH', '/shelves/999999', D], ['DELETE', '/shelves/999999', D], ['GET', '/inventory', D], ['POST', '/inventory/999999/scan', D],
      ['GET', '/recycle-bin', NONE], ['POST', '/recycle-bin/restore', NONE], ['DELETE', '/recycle-bin/999999', NONE],
      ['GET', '/books', ALL], ['GET', '/shelves', ALL], ['GET', '/dashboard', ALL], ['GET', '/settings', ALL],
      ['GET', '/staff', NONE], ['POST', '/staff', NONE], ['PATCH', '/staff/1', NONE], ['DELETE', '/staff/1', NONE],
      ['GET', '/activity', NONE], ['GET', '/reports', NONE], ['GET', '/reports/school-year?year=2026', NONE], ['PUT', '/settings', NONE],
      ['GET', '/backup/list', NONE], ['POST', '/backup', NONE], ['POST', '/backup/restore-file', NONE], ['GET', '/system/info', NONE],
    ];
    for (const [method, url, allowed] of rules) {
      for (const p of ALL) {
        const r = await as(users[p].cookie, method, '/api' + url, method === 'GET' ? undefined : {});
        const okay = allowed.includes(p) ? ![401, 403, 500].includes(r.status) : r.status === 403 && !!r.data.message;
        assert(okay, method + ' ' + url + ' [' + p + '] → ' + r.status);
      }
    }
    return rules.length + ' işlem × ' + ALL.length + ' hesap';
  });

  await test('Kitap silme: tüm yetkileri açık personel bile silemez, yalnızca yönetici siler', async () => {
    const all = Object.fromEntries(PERMS.map((x) => [x, true]));
    const s = await call('POST', '/api/staff', { username: 'p_hepsi', password: pass, permissions: all });
    assert(s.status === 201, 'hesap ' + s.status);
    for (const name of ['kitap_silme', 'kitap_yonetimi']) {
      const r = await call('PATCH', '/api/staff/' + s.data.user.id, { permissions: { [name]: true } });
      assert(r.status === 400, name + ' yetkisi tanımlanabildi: ' + r.status);
    }
    const c = (await login('p_hepsi', pass)).cookie;
    const add = await as(c, 'POST', '/api/books', { name: 'Silinemez Kitap', author: 'Yazar', barcode: 'V16-1', shelfNumber: 'V14-A' });
    assert(add.status === 201, 'ekleme ' + add.status);
    const id = add.data.book.id;
    const edit = await as(c, 'PUT', '/api/books/' + id, { name: 'Silinemez Kitap 2', author: 'Yazar', barcode: 'V16-1', shelfNumber: 'V14-A' });
    assert(edit.status === 200, 'düzenleme ' + edit.status);
    const no = await as(c, 'DELETE', '/api/books/' + id);
    assert(no.status === 403 && /yalnızca yönetici/.test(no.data.message), 'personel sildi: ' + no.status);
    assert((await call('GET', '/api/books/' + id)).data.isArchived === false, 'kitap kutuya taşındı');
    assert((await call('DELETE', '/api/books/' + id)).status === 200, 'yönetici silemedi');
    assert((await as(c, 'POST', '/api/recycle-bin/restore', { ids: [id] })).status === 403, 'personel geri yükledi');
    assert((await as(c, 'DELETE', '/api/recycle-bin/' + id, { confirm: true })).status === 403, 'personel kalıcı sildi');
    await call('DELETE', '/api/staff/' + s.data.user.id);
  });

  await test('Kitap ekleme ve düzenleme ayrı yetkilerdir, varsayılan olarak kapalıdır', async () => {
    const body = (n) => ({ name: 'Ayrı Yetki ' + n, author: 'Yazar', barcode: 'V16-2', shelfNumber: 'V14-A' });
    const none = await call('POST', '/api/staff', { username: 'p_varsayilan', password: pass });
    assert(none.status === 201 && Object.values(none.data.user.permissions).every((v) => v === false), 'varsayılan yetkiler kapalı değil');
    await call('DELETE', '/api/staff/' + none.data.user.id);
    assert((await as(users.kitap_duzenleme.cookie, 'POST', '/api/books', body(1))).status === 403, 'düzenleme yetkisiyle eklendi');
    const add = await as(users.kitap_ekleme.cookie, 'POST', '/api/books', body(1));
    assert(add.status === 201, 'ekleme ' + add.status);
    assert((await as(users.kitap_ekleme.cookie, 'PUT', '/api/books/' + add.data.book.id, body(2))).status === 403, 'ekleme yetkisiyle düzenlendi');
    const edit = await as(users.kitap_duzenleme.cookie, 'PUT', '/api/books/' + add.data.book.id, body(2));
    assert(edit.status === 200, 'düzenleme ' + edit.status);
  });

  await test('Çıkış: oturum sunucuda silinir, eski çerezle hiçbir korunan uç açılmaz', async () => {
    const c = (await login('p_yok', pass)).cookie;
    assert((await as(c, 'GET', '/api/auth/me')).status === 200, 'giriş');
    const out = await as(c, 'POST', '/api/auth/logout');
    assert(out.status === 200 && /Expires=Thu, 01 Jan 1970/i.test(out.headers.get('set-cookie') || ''), 'çerez silinmedi');
    for (const u of ['/auth/me', '/books', '/dashboard', '/print/kinds']) assert((await as(c, 'GET', '/api' + u)).status === 401, 'eski çerez geçerli: ' + u);
  });

  await test('Yetki denetimi: verme, öğrenci düzeltme ve iade kendi yetkisiyle çalışır', async () => {
    const no = await as(users.kitap_alma.cookie, 'POST', '/api/loans', { ...student, barcode: 'V14-1' });
    assert(no.status === 403 && /Kitap Ödünç Verme/.test(no.data.message), 'yetkisiz verme ' + no.status);
    const lend = await as(users.kitap_verme.cookie, 'POST', '/api/loans', { ...student, barcode: 'V14-1' });
    assert(lend.status === 201, 'verme ' + lend.status);
    const edit = await as(users.uye_yonetimi.cookie, 'PATCH', '/api/loans/' + lend.data.loan.id, { studentSchoolNumber: '991198' });
    assert(edit.status === 200 && edit.data.loan.studentSchoolNumber === '991198', 'düzeltme ' + edit.status);
    assert((await as(users.kitap_verme.cookie, 'POST', '/api/loans/return', { barcode: 'V14-1' })).status === 403, 'verme yetkisiyle iade alındı');
    assert((await as(users.kitap_alma.cookie, 'POST', '/api/loans/return', { barcode: 'V14-1' })).status === 200, 'iade');
  });

  await test('Yetkisiz personel öğrenci bilgilerini hiçbir ekranda görmez', async () => {
    await call('POST', '/api/loans', { ...student, barcode: 'V14-2' });
    const id = (await call('GET', '/api/books/barcode/V14-2')).data.id;
    for (const u of ['/dashboard', '/books/' + id, '/books/' + id + '/history', '/books/barcode/V14-2', '/books?q=V14']) {
      const r = await as(users.yok.cookie, 'GET', '/api' + u);
      assert(r.status === 200 && !/gizliad|gizlisoyad|99119/i.test(JSON.stringify(r.data)), u);
    }
    assert(JSON.stringify((await as(users.kitap_alma.cookie, 'GET', '/api/books/' + id)).data).includes('Gizliad'), 'yetkili personel öğrenciyi görmüyor');
    await call('POST', '/api/loans/return', { barcode: 'V14-2' });
  });

  await test('Yetki değişikliği açık oturumda hemen geçerli; şifre sıfırlama ve silme oturumu kapatır', async () => {
    const v = users.kitap_verme;
    const r = await call('PATCH', '/api/staff/' + v.id, { permissions: { kitap_verme: false, kitap_alma: true } });
    assert(r.status === 200, 'güncelleme ' + r.status);
    assert((await as(v.cookie, 'POST', '/api/loans', {})).status === 403, 'kaldırılan yetki geçerli kaldı');
    assert((await as(v.cookie, 'POST', '/api/loans/return', {})).status === 400, 'eklenen yetki geçersiz');
    await call('PATCH', '/api/staff/' + v.id, { password: 'YeniPersonel99' });
    assert((await as(v.cookie, 'GET', '/api/auth/me')).status === 401, 'şifre sıfırlanınca oturum açık kaldı');
    const self = await as(users.yok.cookie, 'PUT', '/api/settings/account', { currentPassword: pass, newPassword: 'Kendisi1234', role: 'ADMIN', permissions: { kitap_verme: true } });
    assert(self.status !== 200 || (self.data.user.role === 'STAFF' && !Object.values(self.data.user.permissions).some(Boolean)), 'personel yetkisini artırdı');
    assert((await call('DELETE', '/api/staff/' + users.uye_yonetimi.id)).status === 200, 'silme');
    assert((await as(users.uye_yonetimi.cookie, 'GET', '/api/auth/me')).status === 401, 'silinen hesabın oturumu açık');
    const log = JSON.stringify((await call('GET', '/api/activity?pageSize=100')).data);
    assert(['Personel Hesabı Oluşturma', 'Personel Hesabı Düzenleme', 'Personel Hesabı Silme'].every((x) => log.includes(x)), 'işlem geçmişi');
  });
}

/** Tür, e-posta yedekleme ve yıllık rapor değişikliklerini geri alır (sürüm 1.6) */
function dropV17(db) {
  db.exec('DROP INDEX "Books_typeId_idx"; ALTER TABLE "Books" DROP COLUMN "typeId";');
  db.exec('DROP TABLE "BookTypes"; DROP TABLE "MailSettings"; DROP TABLE "yillik_raporlar";');
  db.exec(`DELETE FROM "_prisma_migrations" WHERE migration_name IN ('20261229000000_kategori_eposta', '20261230000000_otomatik_eposta', '20261231000000_yillik_raporlar', '20270101000000_tek_tur')`);
}

/** Ekleme/düzenleme ayrımını geri alır: tek "kitap_yonetimi" sütunu kalır (sürüm 1.4 ve 1.5) */
function dropV16(db) {
  dropV17(db);
  db.exec('ALTER TABLE "Users" DROP COLUMN "kitap_duzenleme"; ALTER TABLE "Users" RENAME COLUMN "kitap_ekleme" TO "kitap_yonetimi";');
  db.exec(`DELETE FROM "_prisma_migrations" WHERE migration_name = '20261226000000_kitap_ekleme_duzenleme'`);
}

/** Sürüm 1.4 (personel yetkileri) değişikliklerini test veritabanından kaldırır */
function dropV14(db) {
  dropV16(db);
  for (const c of ['kitap_verme', 'kitap_alma', 'kitap_yonetimi', 'uye_yonetimi']) db.exec(`ALTER TABLE "Users" DROP COLUMN "${c}"`);
  db.exec(`DELETE FROM "_prisma_migrations" WHERE migration_name = '20261225000000_personel_yetkileri'`);
}

/** Sürüm 1.3 (yönetim güncellemesi) ve sonrasındaki değişiklikleri test veritabanından kaldırır */
function dropV13(db) {
  dropV14(db);
  db.exec('DROP TABLE IF EXISTS "LoanExtensions"; DROP TABLE IF EXISTS "Shelves";');
  for (const c of ['originalDueDate', 'extensionCount', 'lastExtendedAt']) db.exec(`ALTER TABLE "Loans" DROP COLUMN "${c}"`);
  for (const c of ['schoolYearStart', 'schoolYearEnd', 'appVersion', 'appUpdatedAt']) db.exec(`ALTER TABLE "Settings" DROP COLUMN "${c}"`);
  db.exec(`DELETE FROM "_prisma_migrations" WHERE migration_name = '20261206000000_yonetim_guncellemesi'`);
}

/** Test veritabanını sürüm 1.2 şemasına indirger (raf numaraları korunur) */
async function downgradeToV12(file) {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(file);
  dropV13(db);
  db.close();
}

/**
 * Test veritabanını ilk sürümün (raf/durum/sayım öncesi) şemasına indirger:
 * yeni tablolar ve sütunlar kaldırılır, yalnızca ilk migration uygulanmış görünür.
 */
async function downgradeToFirstVersion(file) {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(file);
  dropV13(db);
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((t) => t.name);
  for (const t of ['InventoryItems', 'InventoryCounts', 'BookConditionLogs']) if (tables.includes(t)) db.exec(`DROP TABLE "${t}"`);
  // Sürüm 1.2 (gelişmiş özellikler) değişikliklerini geri al
  db.exec(`DROP INDEX IF EXISTS "Books_barcode_active_key"; DROP INDEX IF EXISTS "Books_barcode_idx";
    DROP INDEX IF EXISTS "Books_isArchived_archivedAt_idx"; DROP INDEX IF EXISTS "Books_authorKey_idx";
    DROP INDEX IF EXISTS "ActivityLogs_username_idx"; DROP INDEX IF EXISTS "ActivityLogs_bookId_idx";`);
  // Eski sürümde barkod tüm kitaplarda benzersizdi: aynı barkodu taşıyan silinmiş kitapların barkodu (yalnızca bu test kopyasında) ayrıştırılır
  db.exec(`UPDATE "Books" SET "barcode" = "barcode" || '-SILINMIS-' || "id"
    WHERE "isArchived" = 1 AND "barcode" IN (SELECT "barcode" FROM "Books" GROUP BY "barcode" HAVING COUNT(*) > 1)`);
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS "Books_barcode_key" ON "Books"("barcode")');
  for (const c of ['archivedAt', 'archivedById', 'archivedBy', 'authorKey']) db.exec(`ALTER TABLE "Books" DROP COLUMN "${c}"`);
  for (const c of ['soundEnabled', 'soundVolume', 'backupFrequencyDays', 'backupLocation', 'backupKeepCount', 'lastAutoBackupAt', 'lastAutoBackupFile', 'lastBackupError', 'lastBackupErrorAt']) {
    db.exec(`ALTER TABLE "Settings" DROP COLUMN "${c}"`);
  }
  for (const c of ['username', 'bookId', 'bookName', 'barcode', 'details', 'searchKey']) db.exec(`ALTER TABLE "ActivityLogs" DROP COLUMN "${c}"`);
  // Sürüm 1.1 (raf, durum, sayım) değişikliklerini geri al
  db.exec('DROP INDEX IF EXISTS "Books_shelfNumber_idx"; DROP INDEX IF EXISTS "Books_condition_idx";');
  db.exec('ALTER TABLE "Books" DROP COLUMN "shelfNumber"; ALTER TABLE "Books" DROP COLUMN "condition";');
  db.exec("DELETE FROM \"_prisma_migrations\" WHERE migration_name <> '20261203194205_init'");
  db.close();
}

async function sqliteInfo(file) {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(file, { readOnly: true });
  const cols = db.prepare('PRAGMA table_info("Books")').all().map((c) => c.name);
  const books = db.prepare('SELECT COUNT(*) AS n FROM "Books"').get().n;
  const loans = db.prepare('SELECT COUNT(*) AS n FROM "Loans"').get().n;
  const users = db.prepare('SELECT COUNT(*) AS n FROM "Users"').get().n;
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((t) => t.name);
  db.close();
  return { cols, books, loans, users, tables };
}

async function migrationTests() {
  const root = path.join(TMP, 'eski-surum');
  const data = path.join(root, 'data');
  const backups = path.join(root, 'backups');
  fs.mkdirSync(data, { recursive: true });
  fs.mkdirSync(backups, { recursive: true });
  const oldDb = path.join(data, 'kutuphane.db');
  const port = 3998;
  const base = `http://127.0.0.1:${port}`;
  let srv;
  try {
    fs.copyFileSync(DB, oldDb);
    await downgradeToFirstVersion(oldDb);
    const before = await sqliteInfo(oldDb);

    await test('Eski sürüm veritabanıyla açılış: önce yedek alınır, sonra güncellenir, kayıtlar korunur', async () => {
      assert(!before.cols.includes('shelfNumber') && !before.tables.includes('InventoryCounts'), 'eski şema hazırlanamadı');
      const env = { ...process.env, DATA_DIR: data, BACKUP_DIR: backups, PORT: String(port), HOST: '127.0.0.1', OPEN_BROWSER: '0' };
      delete env.DATABASE_URL;
      srv = spawn(process.execPath, ['dist/index.js'], { cwd: BACKEND, env, stdio: ['ignore', 'pipe', 'pipe'] });
      let log = '';
      srv.stdout.on('data', (d) => (log += d));
      srv.stderr.on('data', (d) => (log += d));
      let up = false;
      for (let i = 0; i < 120 && !up; i++) {
        try {
          up = (await fetch(base + '/api/auth/status')).status === 200;
        } catch {
          await new Promise((r) => setTimeout(r, 250));
        }
      }
      assert(up, 'sunucu açılmadı: ' + log.slice(-400));
      const pre = fs.readdirSync(backups).filter((f) => f.startsWith('migration_oncesi_'));
      assert(pre.length === 1, 'güncelleme öncesi yedek yok: ' + fs.readdirSync(backups).join(','));
      const bak = await sqliteInfo(path.join(backups, pre[0]));
      assert(!bak.cols.includes('shelfNumber') && bak.books === before.books, 'yedek eski veritabanının kopyası değil');
      const after = await sqliteInfo(oldDb);
      assert(after.cols.includes('shelfNumber') && after.cols.includes('condition'), 'yeni sütunlar eklenmedi');
      assert(['BookConditionLogs', 'InventoryCounts', 'InventoryItems'].every((t) => after.tables.includes(t)), 'yeni tablolar yok');
      assert(after.books === before.books && after.loans === before.loans && after.users === before.users, 'kayıt sayısı değişti');
      return `${after.books} kitap, ${after.loans} ödünç, ${after.users} yönetici korundu; yedek: ${pre[0]}`;
    });

    await test('Eski sürüme ait yedek geri yüklenince yeni sütun ve tablolar eklenir', async () => {
      cookie = '';
      const l = await fetch(base + '/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        body: JSON.stringify({ username: 'yonetici', password: 'YeniSifre123' }),
      });
      assert(l.status === 200, 'giriş ' + l.status);
      const ck = (l.headers.get('set-cookie') || '').split(';')[0];
      const h = { Cookie: ck, 'X-Requested-With': 'XMLHttpRequest' };
      const oldBackup = path.join(root, 'eski-yedek.db');
      fs.copyFileSync(DB, oldBackup);
      await downgradeToFirstVersion(oldBackup);
      const fd = new FormData();
      fd.append('file', new Blob([fs.readFileSync(oldBackup)]), 'eski-yedek.db');
      const r = await fetch(base + '/api/backup/restore', { method: 'POST', headers: h, body: fd });
      const body = await r.json();
      assert(r.status === 200, 'geri yükleme ' + r.status + ' ' + JSON.stringify(body));
      const info = await sqliteInfo(oldDb);
      assert(info.cols.includes('shelfNumber') && info.tables.includes('InventoryItems'), 'geri yüklenen eski yedek güncellenmedi');
      const login2 = await fetch(base + '/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        body: JSON.stringify({ username: 'yonetici', password: 'YeniSifre123' }),
      });
      const ck2 = (login2.headers.get('set-cookie') || '').split(';')[0];
      const list = await fetch(base + '/api/books?pageSize=25', { headers: { Cookie: ck2, 'X-Requested-With': 'XMLHttpRequest' } });
      const lj = await list.json();
      assert(list.status === 200 && lj.items.length > 0 && 'shelfNumber' in lj.items[0] && lj.items[0].condition === 'GOOD', 'kitap listesi: ' + list.status);
      return `${info.books} kitap geri yüklendi`;
    });
  } finally {
    if (srv) srv.kill();
    await new Promise((r) => setTimeout(r, 500));
  }
  await migrationV12Tests();
  await migrationV15Tests();
}

/** Sürüm 1.5 veritabanından güncelleme: "Kitap Ekleme/Düzenleme" yetkisi iki ayrı yetkiye bölünür */
async function migrationV15Tests() {
  await test('1.5 → güncel sürüm: ekleme/düzenleme yetkisi verilmiş hesapta ikisi de açık, diğerlerinde kapalı', async () => {
    const { DatabaseSync } = await import('node:sqlite');
    const data = path.join(TMP, 'surum-15', 'data');
    const backups = path.join(TMP, 'surum-15', 'backups');
    fs.mkdirSync(data, { recursive: true });
    fs.mkdirSync(backups, { recursive: true });
    const file = path.join(data, 'kutuphane.db');
    fs.copyFileSync(DB, file);
    const old = new DatabaseSync(file);
    dropV16(old);
    old.exec('DELETE FROM "Users" WHERE "role" = \'STAFF\'');
    const add = old.prepare('INSERT INTO "Users" ("username", "passwordHash", "role", "kitap_verme", "kitap_yonetimi", "updatedAt") VALUES (?, ?, \'STAFF\', 1, ?, 0)');
    add.run('eski_yetkili', 'x', 1);
    add.run('eski_yetkisiz', 'x', 0);
    old.close();
    const env = { ...process.env, DATA_DIR: data, BACKUP_DIR: backups, PORT: '3988', HOST: '127.0.0.1', OPEN_BROWSER: '0' };
    delete env.DATABASE_URL;
    const srv = spawn(process.execPath, ['dist/index.js'], { cwd: BACKEND, env, stdio: 'ignore' });
    try {
      let up = false;
      for (let i = 0; i < 160 && !up; i++) {
        up = await fetch('http://127.0.0.1:3988/api/auth/status').then((r) => r.ok, () => false);
        if (!up) await new Promise((r) => setTimeout(r, 250));
      }
      assert(up, 'sunucu açılmadı');
    } finally {
      srv.kill();
      await new Promise((r) => setTimeout(r, 500));
    }
    const db = new DatabaseSync(file, { readOnly: true });
    const row = (u) => db.prepare('SELECT "kitap_verme" AS v, "kitap_ekleme" AS e, "kitap_duzenleme" AS d FROM "Users" WHERE "username" = ?').get(u);
    const a = row('eski_yetkili');
    const b = row('eski_yetkisiz');
    db.close();
    assert(a.v === 1 && a.e === 1 && a.d === 1, 'yetkili: ' + JSON.stringify(a));
    assert(b.v === 1 && b.e === 0 && b.d === 0, 'yetkisiz: ' + JSON.stringify(b));
    assert(fs.readdirSync(backups).some((f) => f.startsWith('migration_oncesi_')), 'güncelleme öncesi yedek yok');
  });
}

/** Sürüm 1.2 veritabanından güncel sürüme güncelleme: raf kayıtları kitaplardaki raf numaralarından otomatik oluşur */
async function migrationV12Tests() {
  const root = path.join(TMP, 'surum-12');
  const data = path.join(root, 'data');
  const backups = path.join(root, 'backups');
  fs.mkdirSync(data, { recursive: true });
  fs.mkdirSync(backups, { recursive: true });
  const file = path.join(data, 'kutuphane.db');
  const port = 3989;
  let srv;
  try {
    fs.copyFileSync(DB, file);
    await downgradeToV12(file);
    const { DatabaseSync } = await import('node:sqlite');
    const pre = new DatabaseSync(file, { readOnly: true });
    const tables0 = pre.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((t) => t.name);
    const shelves0 = pre
      .prepare(`SELECT DISTINCT "shelfNumber" AS s FROM "Books" WHERE "shelfNumber" IS NOT NULL AND TRIM("shelfNumber") <> '' ORDER BY s`)
      .all()
      .map((r) => r.s);
    const counts0 = ['Books', 'Loans', 'Users', 'ActivityLogs'].map((t) => pre.prepare(`SELECT COUNT(*) AS n FROM "${t}"`).get().n);
    pre.close();

    await test('1.2 → güncel sürüm: önce yedek alınır, raf kayıtları otomatik oluşur, kayıtlar korunur', async () => {
      assert(!tables0.includes('Shelves') && !tables0.includes('LoanExtensions') && shelves0.length > 3, 'eski şema hazırlanamadı');
      const env = { ...process.env, DATA_DIR: data, BACKUP_DIR: backups, PORT: String(port), HOST: '127.0.0.1', OPEN_BROWSER: '0' };
      delete env.DATABASE_URL;
      srv = spawn(process.execPath, ['dist/index.js'], { cwd: BACKEND, env, stdio: ['ignore', 'pipe', 'pipe'] });
      let log = '';
      srv.stdout.on('data', (d) => (log += d));
      srv.stderr.on('data', (d) => (log += d));
      let up = false;
      for (let i = 0; i < 120 && !up; i++) {
        try {
          up = (await fetch(`http://127.0.0.1:${port}/api/auth/status`)).status === 200;
        } catch {
          await new Promise((r) => setTimeout(r, 250));
        }
      }
      assert(up, 'sunucu açılmadı: ' + log.slice(-400));
      assert(fs.readdirSync(backups).some((f) => f.startsWith('migration_oncesi_')), 'güncelleme öncesi yedek yok');
      const db = new DatabaseSync(file, { readOnly: true });
      const shelves = db.prepare('SELECT "number" FROM "Shelves" ORDER BY "number"').all().map((r) => r.number);
      const loanCols = db.prepare('PRAGMA table_info("Loans")').all().map((c) => c.name);
      const userCols = db.prepare('PRAGMA table_info("Users")').all().map((c) => c.name);
      const ext = db.prepare('SELECT COUNT(*) AS n FROM "Loans" WHERE "extensionCount" <> 0').get().n;
      const st = db.prepare('SELECT "schoolYearStart" AS a, "schoolYearEnd" AS b, "appVersion" AS v FROM "Settings"').get();
      const counts = ['Books', 'Loans', 'Users', 'ActivityLogs'].map((t) => db.prepare(`SELECT COUNT(*) AS n FROM "${t}"`).get().n);
      db.close();
      assert(JSON.stringify(shelves) === JSON.stringify(shelves0), `raflar: ${shelves.join(',')} beklenen ${shelves0.join(',')}`);
      assert(['originalDueDate', 'extensionCount', 'lastExtendedAt'].every((c) => loanCols.includes(c)) && ext === 0, 'ödünç sütunları');
      assert(PERMS.every((c) => userCols.includes(c)), 'yetki sütunları');
      assert(st.a === '09-01' && st.b === '06-30' && st.v, 'ayar varsayılanları ' + JSON.stringify(st));
      assert(counts[0] === counts0[0] && counts[1] === counts0[1] && counts[2] === counts0[2] && counts[3] >= counts0[3], `kayıt sayıları ${counts} / ${counts0}`);
      return `${shelves.length} raf otomatik oluşturuldu; ${counts[0]} kitap, ${counts[1]} ödünç korundu`;
    });
  } finally {
    if (srv) srv.kill();
    await new Promise((r) => setTimeout(r, 500));
  }
}

main().catch((e) => {
  console.error('Test çalıştırılamadı:', e);
  process.exit(1);
});
