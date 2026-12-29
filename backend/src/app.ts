import fs from 'fs';
import path from 'path';
import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { config } from './config';
import authRoutes from './routes/auth.routes';
import bookRoutes from './routes/book.routes';
import shelfRoutes from './routes/shelf.routes';
import categoryRoutes from './routes/category.routes';
import loanRoutes from './routes/loan.routes';
import inventoryRoutes from './routes/inventory.routes';
import systemRoutes from './routes/system.routes';
import recycleRoutes from './routes/recycle.routes';
import activityRoutes from './routes/activity.routes';
import printRoutes from './routes/print.routes';
import staffRoutes from './routes/staff.routes';
import updateRoutes from './routes/update.routes';
import { requireAdmin, requireAuth } from './middlewares/auth';
import { requirePermission } from './middlewares/permission';
import { csrfProtection, noStore, restoreGuard } from './middlewares/security';
import { errorHandler, notFoundApi } from './middlewares/error';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', false);

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          'default-src': ["'self'"],
          'img-src': ["'self'", 'data:', 'blob:'],
          'style-src': ["'self'", "'unsafe-inline'"],
          'script-src': ["'self'"],
          'connect-src': ["'self'"],
          'font-src': ["'self'", 'data:'],
          // Yerel ağda HTTP kullanıldığı için HTTPS'e zorlanmaz
          'upgrade-insecure-requests': null,
        },
      },
      hsts: false,
      crossOriginEmbedderPolicy: false,
    }),
  );

  app.use(express.json({ limit: '10mb' }));
  app.use(cookieParser());

  // ---- API ----
  const api = express.Router();
  api.use(noStore);
  api.use(csrfProtection);
  api.use(restoreGuard);
  api.use('/auth', authRoutes);
  api.use(requireAuth); // Bundan sonraki tüm API uçları oturum gerektirir
  api.use('/books', bookRoutes);
  api.use('/shelves', shelfRoutes);
  api.use('/categories', categoryRoutes);
  api.use('/loans', loanRoutes);
  api.use('/inventory', requirePermission('kitap_duzenleme'), inventoryRoutes);
  api.use('/recycle-bin', requireAdmin('Geri Dönüşüm Kutusunu yalnızca yönetici kullanabilir.'), recycleRoutes);
  api.use('/activity', activityRoutes);
  api.use('/print', printRoutes);
  api.use('/staff', staffRoutes);
  api.use('/update', requireAdmin('Güncelleme işlemlerini yalnızca yönetici yapabilir.'), updateRoutes);
  api.use('/', systemRoutes);
  api.use(notFoundApi);
  app.use('/api', api);

  // ---- Frontend (production build) ----
  const indexHtml = path.join(config.frontendDist, 'index.html');
  if (fs.existsSync(indexHtml)) {
    app.use(express.static(config.frontendDist, { index: false, maxAge: '7d', immutable: false }));
    app.get('*', (_req, res) => {
      res.set('Cache-Control', 'no-cache');
      res.sendFile(indexHtml);
    });
  } else {
    app.get('/', (_req, res) => {
      res
        .status(503)
        .type('text/plain; charset=utf-8')
        .send('Arayüz derlenmemiş. Lütfen install.bat dosyasını çalıştırın.');
    });
  }

  app.use(errorHandler);
  return app;
}
