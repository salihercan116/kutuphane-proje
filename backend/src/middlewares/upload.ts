import multer from 'multer';
import { AppError } from '../utils/errors';

const memory = multer.memoryStorage();

export const excelUpload = multer({
  storage: memory,
  limits: { fileSize: 15 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!/\.xlsx$/i.test(file.originalname)) {
      cb(new AppError(400, 'Yalnızca .xlsx uzantılı Excel dosyaları yüklenebilir.'));
      return;
    }
    cb(null, true);
  },
}).single('file');

export const backupUpload = multer({
  storage: memory,
  limits: { fileSize: 500 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!/\.(zip|db|sqlite|sqlite3)$/i.test(file.originalname)) {
      cb(new AppError(400, 'Yalnızca .zip veya .db uzantılı yedek dosyaları yüklenebilir.'));
      return;
    }
    cb(null, true);
  },
}).single('file');
