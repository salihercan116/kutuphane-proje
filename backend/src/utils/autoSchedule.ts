/** hh:dd saatini verilen günden `days` gün sonrasına uygular (yaz saati geçişinde saat kaymaz) */
export function atTime(day: Date, days: number, time: string) {
  const [h, m] = time.split(':').map(Number);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() + days, h, m);
}

/** Otomatik gönderim açılınca veya periyot/saat değişince: son yedekten bir periyot sonra, o geçmişse ilk gelen saatte */
export function firstAutoAt(last: Date | null, days: number, time: string, now: Date) {
  const planned = last && atTime(last, days, time);
  if (planned && planned > now) return planned;
  const today = atTime(now, 0, time);
  return today > now ? today : atTime(now, 1, time);
}

/** Gönderimden sonra: sıra korunur, böylece geç gönderilen yedek sonraki günün yedeğini kaydırmaz */
export function followingAutoAt(planned: Date, days: number, time: string, now: Date) {
  let next = atTime(planned, days, time);
  while (next <= now) next = atTime(next, days, time);
  return next;
}
