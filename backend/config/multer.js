import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { env } from './env.js';
import { AppError } from '../utils/AppError.js';

const storage = multer.diskStorage({
  destination(req, _file, cb) {
    const userId = String(req.user?.id || 'anonymous');
    const userUploadDir = path.join(env.UPLOAD_ROOT, userId);
    fs.mkdir(userUploadDir, { recursive: true }, (err) => {
      if (err) return cb(err);
      return cb(null, userUploadDir);
    });
  },
  filename(_req, _file, cb) {
    cb(null, `${crypto.randomUUID()}.pdf`);
  },
});

function fileFilter(_req, file, cb) {
  const ext = path.extname(file.originalname || '').toLowerCase();
  const isPdfMime = file.mimetype === 'application/pdf';
  const isPdfExt = ext === '.pdf';

  if (!isPdfMime || !isPdfExt) {
    return cb(
      new AppError('Only PDF files are allowed.', 400, 'INVALID_FILE_TYPE', {
        mimetype: file.mimetype,
        originalname: file.originalname,
      })
    );
  }

  return cb(null, true);
}

export const pdfUpload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: env.MAX_FILE_SIZE_BYTES,
    files: 1,
  },
});
