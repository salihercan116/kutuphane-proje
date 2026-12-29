import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import multer from 'multer';
import { Prisma } from '@prisma/client';
import { AppError } from '../utils/errors';
import { recordError } from '../utils/errorLog';

export function notFoundApi(_req: Request, res: Response) {
  res.status(404).json({ message: 'İstenen kaynak bulunamadı.' });
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof AppError) {
    res.status(err.status).json({ message: err.message, details: err.details });
    return;
  }
  if (err instanceof ZodError) {
    res.status(400).json({
      message: err.issues[0]?.message || 'Gönderilen bilgiler geçersiz.',
      errors: err.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
    });
    return;
  }
  if (err instanceof multer.MulterError) {
    const msg = err.code === 'LIMIT_FILE_SIZE' ? 'Dosya boyutu çok büyük.' : 'Dosya yüklenemedi.';
    res.status(400).json({ message: msg });
    return;
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
    res.status(409).json({ message: 'Bu kayıt zaten mevcut.' });
    return;
  }
  if (err instanceof SyntaxError && 'body' in (err as object)) {
    res.status(400).json({ message: 'İstek verisi okunamadı.' });
    return;
  }
  if ((err as { type?: string })?.type === 'entity.too.large') {
    res.status(413).json({ message: 'Gönderilen veri çok büyük.' });
    return;
  }
  // Güvenlik: istek gövdesi (öğrenci bilgileri vb.) loglanmaz
  const e = err as Error;
  console.error(`[HATA] ${req.method} ${req.path}: ${e?.message}`);
  recordError(req.method, req.originalUrl || req.path, `${e?.name || 'Error'}: ${e?.message || ''}`);
  res.status(500).json({ message: 'Beklenmeyen bir hata oluştu. Lütfen tekrar deneyin.' });
}
