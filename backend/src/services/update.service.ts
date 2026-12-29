import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import JSZip from 'jszip';
import { ROOT_DIR, config } from '../config';
import { prisma } from '../db';
import { AppError, badRequest, conflict } from '../utils/errors';
import { recordError } from '../utils/errorLog';
import { trustSystemCertificates } from '../utils/systemCa';
import { logActivity } from './activity.service';
import { createManualBackup } from './backup.service';
import { appVersion } from './sync.service';

/**
 * GÜNCELLEME (yalnızca yönetici)
 * Kaynak: config.update.repo deposunun GitHub'daki son yayını (Releases). Sürüm, yayın etiketinden (v1.7.0) okunur.
 * Yayına Setup.exe veya içinde Setup.exe bulunan bir ZIP (Kurulum.zip) eklenmiş olmalıdır.
 *
 * Uygulama kendi dosyalarını değiştirmez: doğrulanan Setup.exe çalıştırılır. Setup.exe uygulamayı durdurur,
 * veritabanının bir kopyasını alır (alamazsa durur), yalnızca program dosyalarını yeniler ve uygulamayı açar.
 * Veriler (veritabanı, yedekler, ayarlar) program klasöründe olmadığından güncellemeden etkilenmez.
 */

const UNREACHABLE = 'Güncelleme sunucusuna şu an ulaşılamıyor.';
const FRESH_MS = 6 * 60 * 60 * 1000; // GitHub'ın saatlik istek sınırı için sonuç bu süre saklanır
const RETRY_MS = 15 * 60 * 1000;
const MAX_PACKAGE = 500 * 1024 * 1024;
const WORK_DIR = path.join(config.dataDir, 'guncelleme');
const INSTALL_ROOT = path.dirname(ROOT_DIR);

type Asset = { name: string; size: number; url: string; sha256: string };
type Release = { version: string; notes: string; publishedAt: string | null; pageUrl: string; asset: Asset | null };
type Phase = 'idle' | 'downloading' | 'backup' | 'installing' | 'error';

let last: { at: number; release: Release | null; error: string | null } | null = null;
let job: { phase: Phase; percent: number; error: string | null } = { phase: 'idle', percent: 0, error: null };

/** 1.10.0 > 1.9.2; "v" öneki ve eksik bölümler kabul edilir. Sürüm biçiminde değilse null. */
export function parseVersion(tag: string): number[] | null {
  const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?$/i.exec(tag.trim());
  return m ? [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)] : null;
}

export function isNewer(candidate: string, current: string): boolean {
  const a = parseVersion(candidate);
  const b = parseVersion(current);
  if (!a || !b) return false;
  const i = a.findIndex((n, k) => n !== b[k]);
  return i >= 0 && a[i] > b[i];
}

/** Setup.exe ile kurulmuş uygulama mı? Kaynak klasöründen (start.bat) çalışırken otomatik kurulum yapılmaz. */
const isInstalled = () => ['KutuphaneUygulamasi.exe', 'runtime\\node.exe'].every((f) => fs.existsSync(path.join(INSTALL_ROOT, f)));

type GithubRelease = {
  tag_name?: string;
  body?: string | null;
  published_at?: string | null;
  html_url?: string;
  assets?: { name: string; size: number; browser_download_url: string; digest?: string | null }[];
};

/** Setup.exe varsa o, yoksa ZIP seçilir. GitHub'ın verdiği SHA-256 özeti olmayan dosya kurulmaz. */
function pickAsset(assets: GithubRelease['assets'] = []): Asset | null {
  const found = assets.find((a) => /setup.*\.exe$/i.test(a.name)) ?? assets.find((a) => /\.zip$/i.test(a.name));
  const sha256 = /^sha256:([0-9a-f]{64})$/i.exec(found?.digest ?? '')?.[1].toLowerCase();
  return found && sha256 ? { name: found.name, size: found.size, url: found.browser_download_url, sha256 } : null;
}

async function fetchLatest(): Promise<Release> {
  trustSystemCertificates();
  let res: Response;
  try {
    res = await fetch(`${config.update.api}/repos/${config.update.repo}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'KutuphaneUygulamasi' },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new AppError(503, UNREACHABLE);
  }
  if (res.status === 404) throw new AppError(404, 'Güncelleme deposunda yayımlanmış bir sürüm bulunamadı.');
  // 403/429: saatlik istek sınırı, 5xx: GitHub arızası
  if (!res.ok) throw new AppError(503, UNREACHABLE);
  const r = (await res.json().catch(() => null)) as GithubRelease | null;
  const parsed = parseVersion(r?.tag_name ?? '');
  if (!r || !parsed) throw new AppError(502, 'Güncelleme sunucusundan geçerli bir sürüm bilgisi alınamadı.');
  return {
    version: parsed.join('.'),
    notes: (r.body ?? '').slice(0, 20_000),
    publishedAt: r.published_at ?? null,
    pageUrl: `https://github.com/${config.update.repo}/releases`,
    asset: pickAsset(r.assets),
  };
}

/** Son denetimin sonucu; force değilse yakın zamandaki sonuç yeniden kullanılır. Hata fırlatmaz, error alanında döner. */
export async function updateStatus(force: boolean) {
  const age = last ? Date.now() - last.at : Infinity;
  if (config.update.repo && (force || age > (last?.error ? RETRY_MS : FRESH_MS))) {
    try {
      last = { at: Date.now(), release: await fetchLatest(), error: null };
    } catch (e) {
      last = { at: Date.now(), release: null, error: e instanceof AppError ? e.message : UNREACHABLE };
    }
  }
  const current = appVersion();
  const release = last?.release ?? null;
  return {
    current,
    configured: !!config.update.repo,
    repo: config.update.repo,
    checkedAt: last ? new Date(last.at) : null,
    error: last?.error ?? null,
    available: !!release && isNewer(release.version, current),
    installed: isInstalled(),
    release: release && {
      version: release.version,
      notes: release.notes,
      publishedAt: release.publishedAt,
      pageUrl: release.pageUrl,
      package: release.asset && { name: release.asset.name, size: release.asset.size },
    },
    job,
  };
}

/** Paketi indirirken boyutunu ve SHA-256 özetini hesaplar; GitHub'ın bildirdiğiyle aynı değilse dosya kullanılmaz */
async function downloadAsset(asset: Asset, target: string) {
  const url = new URL(asset.url);
  const allowed = new URL(config.update.api).hostname === 'api.github.com' ? 'https://github.com' : new URL(config.update.api).origin;
  if (url.origin !== allowed || asset.size > MAX_PACKAGE) throw new Error('Güncelleme paketinin adresi veya boyutu geçersiz.');
  const res = await fetch(url, { headers: { 'User-Agent': 'KutuphaneUygulamasi' }, signal: AbortSignal.timeout(30 * 60 * 1000) });
  if (!res.ok || !res.body) throw new Error('İndirme sunucusu paketi vermedi.');
  const hash = crypto.createHash('sha256');
  const out = await fs.promises.open(target, 'w');
  let received = 0;
  try {
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      received += chunk.length;
      if (received > asset.size) break;
      hash.update(chunk);
      await out.write(chunk);
      job.percent = Math.floor((received / asset.size) * 100);
    }
  } finally {
    await out.close();
  }
  if (received !== asset.size || hash.digest('hex') !== asset.sha256) throw new AppError(502, 'İndirilen paket doğrulanamadı (dosya eksik veya değişmiş). Güncelleme yapılmadı.');
}

/** İndirilen dosya ZIP ise içindeki Setup.exe çıkarılır; kurulum dosyasının yolu döner */
async function prepareSetup(asset: Asset): Promise<string> {
  fs.rmSync(WORK_DIR, { recursive: true, force: true });
  fs.mkdirSync(WORK_DIR, { recursive: true });
  const setup = path.join(WORK_DIR, 'Setup.exe');
  if (/\.zip$/i.test(asset.name)) {
    const zipFile = path.join(WORK_DIR, 'paket.zip');
    await downloadAsset(asset, zipFile);
    const zip = await JSZip.loadAsync(fs.readFileSync(zipFile));
    const entry = Object.values(zip.files).find((f) => !f.dir && /(^|\/)setup\.exe$/i.test(f.name));
    if (!entry) throw new AppError(502, 'Güncelleme paketinde Setup.exe bulunamadı.');
    fs.writeFileSync(setup, await entry.async('nodebuffer'));
    fs.rmSync(zipFile, { force: true });
  } else {
    await downloadAsset(asset, setup);
  }
  const header = Buffer.alloc(2);
  const fd = fs.openSync(setup, 'r');
  fs.readSync(fd, header, 0, 2, 0);
  fs.closeSync(fd);
  if (header.toString('latin1') !== 'MZ') throw new AppError(502, 'Güncelleme paketi geçerli bir kurulum dosyası değil.');
  return setup;
}

/** Setup.exe'yi bu süreçten bağımsız başlatır: kurulum birazdan bu sunucuyu durduracaktır */
function launchSetup(setup: string) {
  // /GUNCELLE: sessiz kurulumun sonunda uygulama yeniden açılır (bkz. installer/setup.iss)
  const args = ['/SILENT', '/SP-', '/NORESTART', '/GUNCELLE'];
  if (process.env.KYS_LOG_DIR) args.push(`/LOG=${path.join(process.env.KYS_LOG_DIR, 'guncelleme.log')}`);
  const child = spawn(setup, args, { detached: true, stdio: 'ignore', cwd: WORK_DIR });
  const failed = () => {
    job = { phase: 'error', percent: 0, error: 'Kurulum tamamlanmadı veya Windows onayı verilmedi. Uygulama mevcut sürümle çalışmaya devam ediyor.' };
  };
  child.on('error', failed);
  // Kurulum başarılıysa bu sunucu o ana kadar durdurulmuş olur; buraya gelinmesi vazgeçildiğini gösterir
  child.on('exit', failed);
  child.unref();
}

async function run(release: Release, asset: Asset, userId: number) {
  try {
    const setup = await prepareSetup(asset);
    job = { phase: 'backup', percent: 100, error: null };
    const backup = await createManualBackup(userId);
    await logActivity(userId, 'APP_UPDATE', `Uygulama güncellemesi başlatıldı: ${appVersion()} → ${release.version}`, prisma, {
      details: [{ field: 'Güncelleme Öncesi Yedek', before: '—', after: backup.name }],
    });
    job = { phase: 'installing', percent: 100, error: null };
    launchSetup(setup);
  } catch (e) {
    recordError('UPDATE', '/api/update/install', e instanceof Error ? e.message : String(e));
    const network = !(e instanceof AppError);
    job = { phase: 'error', percent: 0, error: network ? 'Güncelleme paketi indirilemedi. İnternet bağlantısını kontrol edip yeniden deneyin.' : e.message };
  }
}

/** Şimdi Güncelle: işlem arka planda sürer, ekran durumu updateStatus ile izler */
export async function startUpdate(userId: number, remoteAddress: string | undefined) {
  if (['downloading', 'backup', 'installing'].includes(job.phase)) throw conflict('Güncelleme zaten devam ediyor.');
  if (!isInstalled()) throw badRequest('Uygulama kurulum dosyasıyla kurulmamış; otomatik güncelleme yalnızca kurulu uygulamada çalışır.');
  // Windows onay penceresi uygulamanın kurulu olduğu bilgisayarda açılır
  if (!/^(::1|(::ffff:)?127\.)/.test(remoteAddress ?? '')) throw new AppError(403, 'Güncelleme yalnızca uygulamanın kurulu olduğu bilgisayardan başlatılabilir.');
  const status = await updateStatus(true);
  const release = last?.release;
  if (!release) throw new AppError(503, status.error ?? UNREACHABLE);
  if (!status.available) throw conflict(`Sisteminiz güncel (v${status.current}).`);
  if (!release.asset) throw badRequest('Bu yayında otomatik kurulabilecek bir paket (Setup.exe veya ZIP) yok.');
  job = { phase: 'downloading', percent: 0, error: null };
  void run(release, release.asset, userId);
  return updateStatus(false);
}

/** Önceki güncellemeden kalan kurulum dosyasını siler; hâlâ kullanımdaysa bir sonraki açılışta silinir */
export function cleanupUpdateFiles() {
  try {
    fs.rmSync(WORK_DIR, { recursive: true, force: true });
  } catch {
    /* kurulum henüz kapanmamış olabilir */
  }
}
