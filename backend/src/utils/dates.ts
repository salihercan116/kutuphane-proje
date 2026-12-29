const DAY = 24 * 60 * 60 * 1000;

export function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

export function endOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(23, 59, 59, 999);
  return x;
}

/** Planlanan iade tarihi: verilme tarihinden itibaren N gün sonrası, gün sonu */
export function computeDueDate(loanDate: Date, days: number): Date {
  const x = new Date(loanDate);
  x.setDate(x.getDate() + days);
  return endOfDay(x);
}

/** Gecikme gün sayısı (gecikme yoksa 0) */
export function overdueDays(dueDate: Date, ref: Date = new Date()): number {
  if (ref.getTime() <= dueDate.getTime()) return 0;
  return Math.max(1, Math.round((startOfDay(ref).getTime() - startOfDay(dueDate).getTime()) / DAY));
}

export function formatDate(d: Date | null | undefined): string {
  if (!d) return '';
  return new Intl.DateTimeFormat('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(d);
}

export function formatDateTime(d: Date): string {
  return new Intl.DateTimeFormat('tr-TR', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(d);
}

export function fileStamp(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}

export function dateStamp(d: Date = new Date()): string {
  return fileStamp(d).slice(0, 10);
}
