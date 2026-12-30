import type { YearlyReport } from '@prisma/client';
import { prisma } from '../db';
import { badRequest, conflict } from '../utils/errors';
import { logActivity } from './activity.service';
import { buildSchoolYearReport, schoolYearOptions, type PeriodQuery, type SchoolYearReport } from './schoolyear.service';

/**
 * YILLIK RAPOR ARŞİVİ (yillik_raporlar tablosu; her eğitim-öğretim yılı için tek kayıt)
 * - Süren yılın raporu her görüntülemede güncel kayıtlardan hesaplanır; istenince arşive kaydedilir.
 * - Yıl bittikten sonra kaydedilen rapor kesindir: bir daha hesaplanmaz ve üzerine yazılmaz. Kitaplar sonradan
 *   silinse veya ayarlar değişse de o yıl aynı görünür.
 */

const isFinal = (row: Pick<YearlyReport, 'savedAt'> | null | undefined, to: Date) => !!row && row.savedAt > to;

const parse = (row: YearlyReport) => JSON.parse(row.report) as SchoolYearReport;

/** Seçilebilir yıllar (süren yıl en üstte) ve arşiv durumları */
export async function yearlyReportOptions() {
  const [options, rows] = await Promise.all([schoolYearOptions(), prisma.yearlyReport.findMany()]);
  const saved = new Map(rows.map((r) => [r.startYear, r]));
  const now = new Date();
  const years = options.years.map((y) => {
    const row = saved.get(y.startYear);
    saved.delete(y.startYear);
    return { ...y, ongoing: y.to >= now, locked: isFinal(row, y.to), savedAt: row?.savedAt ?? null, mailedAt: row?.mailedAt ?? null };
  });
  // Kayıtları artık bulunmayan yıllar arşivden seçilebilir
  for (const row of saved.values()) {
    const { from, to } = parse(row).period;
    years.push({ startYear: row.startYear, label: row.label, from: new Date(from), to: new Date(to), ongoing: false, locked: true, savedAt: row.savedAt, mailedAt: row.mailedAt });
  }
  years.sort((a, b) => b.startYear - a.startYear);
  return { ...options, years };
}

/** Tamamlanan yıllar arşivden, süren yıl ve özel tarih aralığı güncel kayıtlardan */
export async function getSchoolYearReport(q: PeriodQuery): Promise<SchoolYearReport> {
  if (!q.year) return buildSchoolYearReport(q);
  const year = (await yearlyReportOptions()).years.find((y) => y.startYear === q.year);
  return year?.locked ? parse(await prisma.yearlyReport.findUniqueOrThrow({ where: { startYear: q.year } })) : buildSchoolYearReport(q);
}

async function save(startYear: number) {
  const report = await buildSchoolYearReport({ year: startYear });
  if (!report.available) return null;
  const { totalBooks, totalMembers, loans, returns } = report.summary;
  const data = { label: report.period.label, totalBooks, totalMembers, loanCount: loans, returnCount: returns, report: JSON.stringify(report), savedAt: new Date() };
  await prisma.yearlyReport.upsert({ where: { startYear }, create: { startYear, ...data }, update: data });
  return report;
}

/** Aktif Yıl Raporunu Güncelle / Kaydet */
export async function saveCurrentYearReport(userId: number) {
  const { current, years } = await yearlyReportOptions();
  if (years.find((y) => y.startYear === current)?.locked) throw conflict('Bu eğitim-öğretim yılı tamamlandı; arşivdeki raporu değiştirilemez.');
  const report = await save(current);
  if (!report) throw badRequest('Bu yıla ait kayıt bulunmadığından rapor kaydedilemedi.');
  await logActivity(userId, 'REPORT', `Yıllık rapor arşive kaydedildi: ${report.period.title}`);
  return report;
}

/** Biten ve kesin raporu henüz kaydedilmemiş yılları arşivler */
export async function archiveFinishedYears() {
  const { years } = await yearlyReportOptions();
  for (const y of years.filter((x) => !x.ongoing && !x.locked)) {
    const report = await save(y.startYear);
    if (report) await logActivity(null, 'REPORT', `Tamamlanan yılın raporu arşivlendi: ${report.period.title}`, prisma, { username: 'Sistem' });
  }
}

/** Yıl sonu e-postası için içinde bulunulan yılın raporu; bu yıl zaten gönderildiyse veya kayıt yoksa null */
export async function reportToMail() {
  const { current, years } = await yearlyReportOptions();
  const year = years.find((y) => y.startYear === current);
  if (!year || year.mailedAt) return null;
  const report = year.locked ? await getSchoolYearReport({ year: current }) : await save(current);
  return report && { startYear: current, report };
}

export const markMailed = (startYear: number) => prisma.yearlyReport.update({ where: { startYear }, data: { mailedAt: new Date() } });

/** Açılıştan kısa süre sonra ve ardından saatte bir tamamlanan yılları denetler */
export function startYearArchiver() {
  const delay = Number(process.env.AUTO_BACKUP_DELAY_MS) || 30_000;
  const tick = () => void archiveFinishedYears().catch(() => undefined);
  setTimeout(tick, delay).unref();
  setInterval(tick, 60 * 60 * 1000).unref();
}
