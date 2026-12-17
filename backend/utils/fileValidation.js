import fs from 'node:fs/promises';
import path from 'node:path';
import { AppError } from './AppError.js';

const PDF_MAGIC_BYTES = Buffer.from('%PDF-');

/**
 * Verifies the uploaded file begins with "%PDF-" magic bytes.
 * Deletes the invalid file immediately before throwing.
 */
export async function validatePdfMagicBytes(filePath) {
  let handle;
  try {
    handle = await fs.open(filePath, 'r');
    const buffer = Buffer.alloc(5);
    const { bytesRead } = await handle.read(buffer, 0, 5, 0);
    if (bytesRead < 5 || !buffer.equals(PDF_MAGIC_BYTES)) {
      await handle.close();
      handle = null;
      await safeUnlink(filePath);
      throw new AppError(
        'Uploaded file failed PDF magic-byte validation. Please upload a valid PDF.',
        400,
        'INVALID_PDF_SIGNATURE'
      );
    }
  } catch (err) {
    if (handle) {
      await handle.close().catch(() => {});
    }
    if (err instanceof AppError) throw err;
    await safeUnlink(filePath);
    throw new AppError('Could not read uploaded file for validation.', 400, 'FILE_VALIDATION_FAILED');
  } finally {
    if (handle) {
      await handle.close().catch(() => {});
    }
  }
}

export async function safeUnlink(filePath) {
  if (!filePath) return;
  try {
    await fs.unlink(filePath);
  } catch (err) {
    if (err.code !== 'ENOENT') {
      throw err;
    }
  }
}

export function sanitizeFilename(name) {
  const base = path.basename(String(name || 'document.pdf'));
  return base.replace(/[^\w.\- ()]/g, '_').slice(0, 200) || 'document.pdf';
}
