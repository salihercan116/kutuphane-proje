import type { Request, Response } from 'express';
import { ACTION_LABELS, activityFilters, exportActivityRows, listActivity } from '../services/activity.service';
import { buildReport } from '../services/excel.service';
import { activityQuerySchema } from '../validators/activity.validator';
import { badRequest } from '../utils/errors';
import { fileStamp } from '../utils/dates';
import { sendExcel } from './helpers';

function parse(req: Request) {
  const q = activityQuerySchema.parse(req.query);
  if (q.from && q.to && q.from > q.to) throw badRequest('Başlangıç tarihi bitiş tarihinden sonra olamaz.');
  return q;
}

export async function list(req: Request, res: Response) {
  res.json(await listActivity(parse(req)));
}

export async function filters(_req: Request, res: Response) {
  res.json(await activityFilters());
}

export async function exportExcel(req: Request, res: Response) {
  const q = parse(req);
  const rows = await exportActivityRows(q);
  const applied = [
    q.action ? `İşlem Türü: ${ACTION_LABELS[q.action] ?? q.action}` : '',
    q.user ? `Kullanıcı: ${q.user}` : '',
    q.from || q.to ? `Tarih: ${q.from ?? '…'} – ${q.to ?? '…'}` : '',
    q.q ? `Arama: ${q.q}` : '',
  ].filter(Boolean);
  const buffer = await buildReport({
    title: 'İŞLEM GEÇMİŞİ',
    sheetName: 'İşlem Geçmişi',
    subtitle: applied.join('  ·  ') || undefined,
    columns: [
      { header: 'Sıra No', key: 'rowNo', width: 9 },
      { header: 'İşlem Türü', key: 'type', width: 26 },
      { header: 'Açıklama', key: 'description', width: 60, wrap: true },
      { header: 'Kullanıcı', key: 'user', width: 16, text: true },
      { header: 'Tarih', key: 'date', width: 13, text: true },
      { header: 'Saat', key: 'time', width: 10, text: true },
      { header: 'Detaylar', key: 'details', width: 60, wrap: true },
    ],
    rows,
  });
  sendExcel(res, `Islem_Gecmisi_${fileStamp()}.xlsx`, buffer);
}
