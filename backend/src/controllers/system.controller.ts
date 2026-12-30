import fs from 'fs';
import path from 'path';
import type { Request, Response } from 'express';
import { getDashboard } from '../services/dashboard.service';
import { generateReport, REPORT_TYPES } from '../services/report.service';
import { getSettings, updateSettings, updateSoundSettings } from '../services/settings.service';
import { confirmAdminPassword, updateAccount } from '../services/auth.service';
import {
  backupFilePath,
  backupStatus,
  createManualBackup,
  listBackups,
  restoreBackup,
  updateBackupSettings,
} from '../services/backup.service';
import { mailBackupStatus, sendBackupNow, updateMailAuto, updateMailSettings } from '../services/mailbackup.service';
import { logActivity } from '../services/activity.service';
import {
  backupFileQuerySchema,
  backupSettingsSchema,
  mailAutoSchema,
  mailSendSchema,
  mailSettingsSchema,
  reportQuerySchema,
  schoolYearQuerySchema,
  schoolYearSettingsSchema,
  settingsUpdateSchema,
  soundSettingsSchema,
} from '../validators/settings.validator';
import * as sy from '../services/schoolyear.service';
import { getSchoolYearReport, saveCurrentYearReport, yearlyReportOptions } from '../services/yearlyreport.service';
import { buildSchoolYearExcel, buildSchoolYearPdf } from '../services/schoolyear.export';
import * as health from '../services/health.service';
import { fileStamp } from '../utils/dates';
import { accountUpdateSchema } from '../validators/auth.validator';
import { badRequest } from '../utils/errors';
import { hideStudents } from '../utils/studentPrivacy';
import { config } from '../config';
import { sendExcel, sendFile } from './helpers';

export async function dashboard(req: Request, res: Response) {
  res.json(hideStudents(req.user, await getDashboard()));
}

/** type verilmezse rapor listesi, verilirse Excel dosyası döner */
export async function reports(req: Request, res: Response) {
  const q = reportQuerySchema.parse(req.query);
  if (!q.type) {
    res.json({ items: REPORT_TYPES });
    return;
  }
  const r = await generateReport(q.type, { from: q.from, to: q.to, status: q.status, shelf: q.shelf });
  await logActivity(req.user!.id, 'REPORT', `Rapor indirildi: ${REPORT_TYPES.find((t) => t.type === q.type)?.title}`);
  sendExcel(res, r.filename, r.buffer);
}

// ---- Eğitim öğretim yılı raporları (yalnızca yönetici; en aktif okuyucuları içerir) ----
export async function schoolYearOptions(_req: Request, res: Response) {
  res.json(await yearlyReportOptions());
}

export async function schoolYearReport(req: Request, res: Response) {
  res.json(await getSchoolYearReport(schoolYearQuerySchema.parse(req.query)));
}

export async function schoolYearExcel(req: Request, res: Response) {
  const r = await getSchoolYearReport(schoolYearQuerySchema.parse(req.query));
  const buffer = await buildSchoolYearExcel(r);
  await logActivity(req.user!.id, 'REPORT', `Kütüphane faaliyet raporu indirildi (Excel): ${r.period.title}`);
  sendExcel(res, `${sy.reportFileStem(r)}.xlsx`, buffer);
}

export async function schoolYearPdf(req: Request, res: Response) {
  const r = await getSchoolYearReport(schoolYearQuerySchema.parse(req.query));
  const buffer = await buildSchoolYearPdf(r);
  await logActivity(req.user!.id, 'REPORT', `Kütüphane faaliyet raporu indirildi (PDF): ${r.period.title}`);
  sendFile(res, `${sy.reportFileStem(r)}.pdf`, buffer, 'application/pdf');
}

export async function saveYearReport(req: Request, res: Response) {
  const report = await saveCurrentYearReport(req.user!.id);
  res.json({ report, message: `${report.period.label} raporu güncel verilerle arşive kaydedildi.` });
}

export async function saveSchoolYear(req: Request, res: Response) {
  const r = await sy.updateSchoolYearSettings(schoolYearSettingsSchema.parse(req.body), req.user!.id);
  res.json({ ...r, message: 'Eğitim öğretim yılı tarihleri kaydedildi.' });
}

// ---- Sistem sağlık kontrolü (yalnızca yönetici; hiçbir kaydı değiştirmez) ----
export async function healthInfo(_req: Request, res: Response) {
  res.json(await health.systemInfo());
}

export async function healthChecks(_req: Request, res: Response) {
  res.json({ items: health.checkList() });
}

export async function healthRunCheck(req: Request, res: Response) {
  res.json(await health.runCheck(String(req.params.id || '')));
}

export async function healthFinish(req: Request, res: Response) {
  res.json(await health.finishRun(req.user!));
}

export async function healthReport(req: Request, res: Response) {
  const format = req.query.format === 'txt' ? 'txt' : 'json';
  const r = await health.buildDiagnostics(req.user!);
  const stamp = fileStamp();
  if (format === 'txt') {
    sendFile(res, `Kutuphane_Tanilama_Raporu_${stamp}.txt`, Buffer.from('﻿' + health.diagnosticsText(r), 'utf8'), 'text/plain; charset=utf-8');
  } else {
    sendFile(res, `Kutuphane_Tanilama_Raporu_${stamp}.json`, Buffer.from(JSON.stringify(r, null, 2), 'utf8'), 'application/json; charset=utf-8');
  }
}

export async function settings(req: Request, res: Response) {
  const s = await getSettings();
  res.json({ ...s, username: req.user!.username });
}

export async function saveSettings(req: Request, res: Response) {
  const data = settingsUpdateSchema.parse(req.body);
  const s = await updateSettings(data, req.user!.id);
  res.json({ settings: s, message: 'Ayarlar kaydedildi.' });
}

export async function saveSound(req: Request, res: Response) {
  const s = await updateSoundSettings(soundSettingsSchema.parse(req.body), req.user!.id);
  res.json({ ...s, message: 'Bildirim sesi ayarları kaydedildi.' });
}

export async function saveAccount(req: Request, res: Response) {
  const user = await updateAccount(req.user!.id, accountUpdateSchema.parse(req.body), req.cookies?.[config.sessionCookie]);
  res.json({ user, message: 'Hesap bilgileri güncellendi.' });
}

/** Şimdi Yedek Al: yedeği yedekleme klasörüne yazar */
export async function createBackupNow(req: Request, res: Response) {
  const r = await createManualBackup(req.user!.id);
  res.status(201).json({
    name: r.name,
    loc: r.loc,
    size: r.size,
    locationWarning: r.locationWarning,
    message: r.locationWarning
      ? `Harici yedekleme konumuna erişilemedi; yedek yerel varsayılan konuma alındı: ${r.name}`
      : `Yedek başarıyla alındı ve doğrulandı: ${r.name}`,
  });
}

/** Eski uç: yedek alır ve doğrudan indirir */
export async function backup(req: Request, res: Response) {
  const r = await createManualBackup(req.user!.id);
  sendFile(res, r.name, fs.readFileSync(r.file), 'application/zip');
}

export async function backups(_req: Request, res: Response) {
  res.json({ items: (await listBackups()).map(({ dir: _dir, ...b }) => b), directory: config.backupDir });
}

export async function backupStatusInfo(_req: Request, res: Response) {
  res.json(await backupStatus());
}

export async function saveBackupSettings(req: Request, res: Response) {
  const status = await updateBackupSettings(backupSettingsSchema.parse(req.body), req.user!.id);
  res.json({ status, message: 'Yedekleme ayarları kaydedildi.' });
}

// ---- E-postaya yedekleme ----
export async function mailBackupInfo(_req: Request, res: Response) {
  res.json(await mailBackupStatus());
}

export async function saveMailBackup(req: Request, res: Response) {
  const status = await updateMailSettings(mailSettingsSchema.parse(req.body), req.user!.id);
  res.json({ status, message: 'E-posta yedekleme ayarları kaydedildi.' });
}

export async function saveMailAuto(req: Request, res: Response) {
  const status = await updateMailAuto(mailAutoSchema.parse(req.body), req.user!.id);
  res.json({ status, message: status.frequencyDays ? 'Otomatik e-posta yedeği ayarlandı.' : 'Otomatik e-posta yedeği kapatıldı.' });
}

export async function sendMailBackup(req: Request, res: Response) {
  const input = mailSendSchema.parse(req.body);
  await confirmAdminPassword(req.ip || 'bilinmiyor', req.user!.id, input.adminPassword);
  res.json({ ...(await sendBackupNow(req.user!.id, input)), message: 'Yedek başarıyla gönderildi.' });
}

export async function downloadBackup(req: Request, res: Response) {
  const q = backupFileQuerySchema.parse(req.query);
  const file = await backupFilePath(q.loc, q.name);
  sendFile(res, q.name, fs.readFileSync(file), q.name.endsWith('.zip') ? 'application/zip' : 'application/octet-stream');
}

/** Bilgisayardan seçilen yedek dosyasını geri yükler */
export async function restore(req: Request, res: Response) {
  if (!req.file) throw badRequest('Lütfen bir yedek dosyası seçin.');
  const result = await restoreBackup(req.file.buffer, req.user!.id, path.basename(req.file.originalname));
  res.json({ ...result, message: 'Veritabanı başarıyla geri yüklendi. Lütfen tekrar giriş yapın.' });
}

/** Yedek listesinden seçilen dosyayı geri yükler */
export async function restoreFromList(req: Request, res: Response) {
  const q = backupFileQuerySchema.parse(req.body ?? {});
  const file = await backupFilePath(q.loc, q.name);
  const result = await restoreBackup(fs.readFileSync(file), req.user!.id, q.name);
  res.json({ ...result, message: 'Veritabanı başarıyla geri yüklendi. Lütfen tekrar giriş yapın.' });
}
