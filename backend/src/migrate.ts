import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { ROOT_DIR, config } from './config';
import { prisma } from './db';
import { fileStamp } from './utils/dates';

/**
 * Bekleyen veritabanı güncellemelerini (Prisma migration) uygular.
 * Mevcut bir veritabanı güncellenecekse ÖNCE backups klasörüne yedek alınır;
 * yedek alınamazsa güncelleme yapılmaz. Veritabanı hiçbir zaman silinmez veya
 * boş bir veritabanıyla değiştirilmez (Prisma yalnızca eksik değişiklikleri uygular).
 */

const BACKEND_DIR = path.join(ROOT_DIR, 'backend');
const MIGRATIONS_DIR = path.join(BACKEND_DIR, 'prisma', 'migrations');
const SCHEMA_FILE = path.join(BACKEND_DIR, 'prisma', 'schema.prisma');
const PRISMA_CLI = path.join(BACKEND_DIR, 'node_modules', 'prisma', 'build', 'index.js');

/** Bu sürümle gelen migration adları (sıralı) */
export function migrationNames(): string[] {
  if (!fs.existsSync(MIGRATIONS_DIR)) return [];
  return fs
    .readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(MIGRATIONS_DIR, d.name, 'migration.sql')))
    .map((d) => d.name)
    .sort();
}

/** Uygulanmış migration adları; tablo yoksa (yeni veritabanı) null */
async function appliedMigrations(): Promise<Set<string> | null> {
  try {
    const table = await prisma.$queryRawUnsafe<{ name: string }[]>(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='_prisma_migrations'",
    );
    if (!table.length) return null;
    const rows = await prisma.$queryRawUnsafe<{ migration_name: string }[]>(
      'SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL',
    );
    return new Set(rows.map((r) => r.migration_name));
  } catch {
    return null;
  }
}

/** Çalışan veritabanına uygulanmış migration adları */
export async function appliedMigrationList(): Promise<string[]> {
  return [...((await appliedMigrations()) ?? new Set<string>())].sort();
}

export async function pendingMigrations(): Promise<string[]> {
  const applied = await appliedMigrations();
  return migrationNames().filter((m) => !applied || !applied.has(m));
}

function dbHasData(): boolean {
  try {
    return fs.statSync(config.dbFile).size > 0;
  } catch {
    return false;
  }
}

export async function applyPendingMigrations(options: { backup?: boolean } = {}): Promise<{ applied: string[]; backupFile?: string }> {
  const backup = options.backup !== false;
  const pending = await pendingMigrations();
  if (!pending.length) return { applied: [] };

  let backupFile: string | undefined;
  if (backup && dbHasData()) {
    backupFile = path.join(config.backupDir, `migration_oncesi_${fileStamp()}.db`);
    try {
      const escaped = backupFile.replace(/\\/g, '/').replace(/'/g, "''");
      await prisma.$executeRawUnsafe(`VACUUM INTO '${escaped}'`);
    } catch {
      try {
        fs.copyFileSync(config.dbFile, backupFile);
      } catch {
        /* aşağıda kontrol edilir */
      }
    }
    if (!fs.existsSync(backupFile) || fs.statSync(backupFile).size === 0) {
      throw new Error('Veritabanı güncellemesi öncesinde yedek alınamadı; güncelleme yapılmadı. Yedek klasörü: ' + config.backupDir);
    }
  }

  if (!fs.existsSync(PRISMA_CLI)) {
    throw new Error('Veritabanı güncelleme aracı bulunamadı (' + PRISMA_CLI + ').');
  }

  await prisma.$disconnect();
  const result = spawnSync(process.execPath, [PRISMA_CLI, 'migrate', 'deploy', '--schema', SCHEMA_FILE], {
    cwd: BACKEND_DIR,
    env: { ...process.env, CHECKPOINT_DISABLE: '1', PRISMA_HIDE_UPDATE_MESSAGE: '1' },
    encoding: 'utf8',
    windowsHide: true,
    timeout: 5 * 60 * 1000,
  });
  await prisma.$connect();

  if (result.status !== 0) {
    const detail = `${result.stderr || ''}\n${result.stdout || ''}`.trim().split(/\r?\n/).slice(-6).join(' | ');
    throw new Error(
      'Veritabanı güncellenemedi.' + (backupFile ? ' Güncelleme öncesi yedek: ' + backupFile + '.' : '') + (detail ? ' Ayrıntı: ' + detail : ''),
    );
  }
  return { applied: pending, backupFile };
}
