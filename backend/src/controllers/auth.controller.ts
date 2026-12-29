import type { Request, Response } from 'express';
import { config } from '../config';
import * as auth from '../services/auth.service';
import { loginSchema, setupSchema } from '../validators/auth.validator';
import { logActivity } from '../services/activity.service';

function setSessionCookie(res: Response, token: string, expiresAt: Date) {
  res.cookie(config.sessionCookie, token, {
    httpOnly: true,
    sameSite: 'strict',
    secure: false, // Yerel ağda HTTP üzerinden çalışır
    path: '/',
    expires: expiresAt,
  });
}

export async function status(_req: Request, res: Response) {
  // Windows başlatıcısı (KutuphaneUygulamasi.exe) bu portta kendi sunucusunun mu çalıştığını bu değerle anlar
  res.setHeader('X-Kys-Veri', config.instanceKey);
  res.json(await auth.publicInfo());
}

export async function setup(req: Request, res: Response) {
  const input = setupSchema.parse(req.body);
  const user = await auth.setupAdmin(input);
  const session = await auth.createSession(user.id);
  setSessionCookie(res, session.token, session.expiresAt);
  res.status(201).json({ user });
}

export async function login(req: Request, res: Response) {
  const { username, password } = loginSchema.parse(req.body);
  const result = await auth.login(req.ip || 'bilinmiyor', username, password);
  setSessionCookie(res, result.token, result.expiresAt);
  res.json({ user: result.user });
}

export async function logout(req: Request, res: Response) {
  const token = req.cookies?.[config.sessionCookie];
  const user = await auth.getSessionUser(token);
  if (user) await logActivity(user.id, 'LOGOUT', 'Sistemden çıkış yapıldı.', undefined, { username: user.username });
  await auth.destroySession(token);
  res.clearCookie(config.sessionCookie, { path: '/', httpOnly: true, sameSite: 'strict' });
  res.json({ message: 'Çıkış yapıldı.' });
}

export async function me(req: Request, res: Response) {
  res.json({ user: req.user });
}
