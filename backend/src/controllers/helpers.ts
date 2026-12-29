import type { NextFunction, Request, RequestHandler, Response } from 'express';

/** async controller hatalarını hata yakalayıcıya iletir */
export const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler =>
  (req: Request, res: Response, next: NextFunction) => {
    fn(req, res).catch(next);
  };

export function sendExcel(res: Response, filename: string, buffer: Buffer) {
  sendFile(res, filename, buffer, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}

export function sendFile(res: Response, filename: string, buffer: Buffer, type: string) {
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '');
  res.setHeader('Content-Type', type);
  res.setHeader('Content-Disposition', `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`);
  res.setHeader('Content-Length', buffer.length);
  res.setHeader('Cache-Control', 'no-store');
  res.end(buffer);
}
