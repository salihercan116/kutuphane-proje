/**
 * Son teknik hatalar (yalnızca bellekte, en fazla 50 kayıt). Tanılama raporunda kullanılır.
 * GÜVENLİK: İstek gövdesi, sorgu parametreleri ve tırnak içindeki değerler (ad, numara vb.) SAKLANMAZ.
 */
export type ErrorEntry = { time: string; method: string; path: string; message: string };

const MAX = 50;
const entries: ErrorEntry[] = [];

/** Hata metnindeki olası kişisel/girdi değerlerini maskeler */
export function sanitizeMessage(msg: string): string {
  return String(msg || '')
    .replace(/(["'`“”‘’])(?:(?!\1).){0,400}\1/g, '"…"')
    .replace(/\b\d{5,}\b/g, '…')
    .replace(/\s+/g, ' ')
    .slice(0, 300);
}

/** Yol içindeki sayısal kimlikler korunur; sorgu metni atılır */
function sanitizePath(p: string) {
  return String(p || '')
    .split('?')[0]
    .replace(/\/(barcode)\/[^/]+/g, '/$1/…')
    .slice(0, 120);
}

export function recordError(method: string, path: string, message: string) {
  entries.push({ time: new Date().toISOString(), method, path: sanitizePath(path), message: sanitizeMessage(message) });
  if (entries.length > MAX) entries.splice(0, entries.length - MAX);
}

export function recentErrors(): ErrorEntry[] {
  return [...entries].reverse();
}
