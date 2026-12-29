import fs from 'fs';
import path from 'path';
import { prisma } from '../db';
import { ROOT_DIR } from '../config';
import { authorSearchKey, normalizeSearch } from '../utils/text';
import { syncShelves } from './shelf.service';

/** Uygulama sürümü (backend/package.json) */
export function appVersion(): string {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'backend', 'package.json'), 'utf8')).version || '';
  } catch {
    return '';
  }
}

/** Sürüm değiştiyse (ilk açılış veya güncelleme) son güncelleme zamanını kaydeder */
export async function recordAppVersion() {
  const version = appVersion();
  const s = await prisma.setting.findUnique({ where: { id: 1 }, select: { appVersion: true } });
  if (version && s && s.appVersion !== version) {
    await prisma.setting.update({ where: { id: 1 }, data: { appVersion: version, appUpdatedAt: new Date() } });
  }
}

/** Açılışta ve geri yüklemeden sonra çalışan uyarlamalar: arama anahtarları ve raf kayıtları (kayıt içerikleri değişmez) */
export async function syncAll() {
  const keys = await syncSearchKeys();
  const shelves = await syncShelves();
  return { ...keys, shelves };
}

/**
 * Önceki sürümlerden gelen kayıtların arama anahtarlarını tamamlar (yalnızca boş olanlar).
 * Açılışta ve yedek geri yüklendikten sonra çalışır; kayıtların içeriği değişmez.
 */
export async function syncSearchKeys() {
  let books = 0;
  let logs = 0;
  for (;;) {
    const rows = await prisma.book.findMany({ where: { authorKey: '' }, select: { id: true, author: true }, take: 500 });
    const todo = rows.filter((r) => authorSearchKey(r.author));
    if (!todo.length) break;
    await prisma.$transaction(todo.map((r) => prisma.book.update({ where: { id: r.id }, data: { authorKey: authorSearchKey(r.author) } })));
    books += todo.length;
    if (todo.length < rows.length) break;
  }
  for (;;) {
    const rows = await prisma.activityLog.findMany({
      where: { searchKey: '' },
      select: { id: true, description: true, bookName: true, barcode: true },
      take: 500,
    });
    const todo = rows
      .map((r) => ({ id: r.id, key: normalizeSearch(r.bookName ? `${r.bookName} | ${r.barcode ?? ''}` : r.description).slice(0, 600) }))
      .filter((r) => r.key);
    if (!todo.length) break;
    await prisma.$transaction(todo.map((r) => prisma.activityLog.update({ where: { id: r.id }, data: { searchKey: r.key } })));
    logs += todo.length;
    if (todo.length < rows.length) break;
  }
  return { books, logs };
}
