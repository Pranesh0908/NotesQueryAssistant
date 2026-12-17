import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import { Document } from '../models/Document.js';
import { aiServiceClient } from '../services/aiServiceClient.js';
import { cascadeDeleteDocument } from '../services/cascadeDeleteService.js';
import { triggerAsyncIngestion } from '../services/documentIngestionService.js';
import { AppError } from '../utils/AppError.js';
import { safeUnlink, sanitizeFilename, validatePdfMagicBytes } from '../utils/fileValidation.js';

function parseTags(rawTags) {
  if (!rawTags) return [];
  if (Array.isArray(rawTags)) {
    return rawTags.map((t) => String(t).trim()).filter(Boolean).slice(0, 10);
  }
  if (typeof rawTags === 'string') {
    const trimmed = rawTags.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          return parsed.map((t) => String(t).trim()).filter(Boolean).slice(0, 10);
        }
      } catch {
        // Fallback to comma-separated parsing
      }
    }
    return trimmed
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 10);
  }
  return [];
}

async function getOwnedReadyDocument(documentId, userId) {
  const doc = await Document.findOne({ _id: documentId, userId });
  if (!doc) {
    throw new AppError('Document not found.', 404, 'DOCUMENT_NOT_FOUND');
  }
  if (doc.status !== 'ready') {
    throw new AppError(
      `Document "${doc.originalName}" is not ready yet (status: ${doc.status}).`,
      400,
      'DOCUMENT_NOT_READY'
    );
  }
  return doc;
}

export async function uploadDocument(req, res, next) {
  try {
    if (!req.file) {
      throw new AppError('Please attach a PDF file under the "file" field.', 400, 'FILE_REQUIRED');
    }

    await validatePdfMagicBytes(req.file.path);

    const document = await Document.create({
      userId: req.user.id,
      originalName: sanitizeFilename(req.file.originalname),
      filePath: req.file.path,
      size: req.file.size,
      status: 'processing',
      tags: parseTags(req.body?.tags),
    });

    triggerAsyncIngestion(document);

    return res.status(202).json({
      document: document.toSafeJSON(),
    });
  } catch (err) {
    if (req.file?.path) {
      await safeUnlink(req.file.path).catch(() => {});
    }
    return next(err);
  }
}

export async function listDocuments(req, res, next) {
  try {
    const documents = await Document.find({ userId: req.user.id }).sort({ uploadedAt: -1 });
    return res.status(200).json({
      documents: documents.map((doc) => doc.toSafeJSON()),
    });
  } catch (err) {
    return next(err);
  }
}

export async function summarizeDocument(req, res, next) {
  try {
    const doc = await getOwnedReadyDocument(req.params.id, req.user.id);

    const result = await aiServiceClient.summarizeDocument({
      userId: req.user.id,
      documentId: String(doc._id),
    });

    const suggestedQuestions = Array.isArray(result?.suggestedQuestions)
      ? result.suggestedQuestions.map((q) => String(q).trim()).filter(Boolean).slice(0, 5)
      : doc.suggestedQuestions || [];

    if (suggestedQuestions.length > 0 && (!doc.suggestedQuestions || doc.suggestedQuestions.length === 0)) {
      doc.suggestedQuestions = suggestedQuestions;
      await doc.save();
    }

    return res.status(200).json({
      documentId: String(doc._id),
      originalName: doc.originalName,
      summary: result?.summary || '',
      suggestedQuestions,
    });
  } catch (err) {
    return next(err);
  }
}

export async function quizDocument(req, res, next) {
  try {
    const doc = await getOwnedReadyDocument(req.params.id, req.user.id);
    const count = req.body?.count ?? 5;

    const result = await aiServiceClient.generateQuiz({
      userId: req.user.id,
      documentId: String(doc._id),
      count,
    });

    return res.status(200).json({
      documentId: String(doc._id),
      originalName: doc.originalName,
      items: Array.isArray(result?.items) ? result.items : [],
    });
  } catch (err) {
    return next(err);
  }
}

export async function getDocumentFile(req, res, next) {
  try {
    const doc = await Document.findOne({ _id: req.params.id, userId: req.user.id });
    if (!doc) {
      throw new AppError('Document not found.', 404, 'DOCUMENT_NOT_FOUND');
    }

    let stat;
    try {
      stat = await fs.stat(doc.filePath);
    } catch (err) {
      if (err.code === 'ENOENT') {
        throw new AppError('PDF file is no longer available on disk.', 404, 'FILE_NOT_FOUND');
      }
      throw err;
    }

    const fileSize = stat.size;
    const safeName = doc.originalName.replace(/["\r\n]/g, '');

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
    res.setHeader('Accept-Ranges', 'bytes');

    const rangeHeader = req.headers.range;
    if (rangeHeader) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
      if (!match) {
        return res.status(416).set('Content-Range', `bytes */${fileSize}`).end();
      }

      const start = match[1] ? Number.parseInt(match[1], 10) : 0;
      const end = match[2] ? Number.parseInt(match[2], 10) : fileSize - 1;

      if (
        Number.isNaN(start) ||
        Number.isNaN(end) ||
        start < 0 ||
        end >= fileSize ||
        start > end
      ) {
        return res.status(416).set('Content-Range', `bytes */${fileSize}`).end();
      }

      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
      res.setHeader('Content-Length', end - start + 1);

      const stream = createReadStream(doc.filePath, { start, end });
      req.on('close', () => stream.destroy());
      stream.on('error', (err) => {
        if (!res.headersSent) next(err);
        else res.end();
      });
      return stream.pipe(res);
    }

    res.status(200);
    res.setHeader('Content-Length', fileSize);
    const stream = createReadStream(doc.filePath);
    req.on('close', () => stream.destroy());
    stream.on('error', (err) => {
      if (!res.headersSent) next(err);
      else res.end();
    });
    return stream.pipe(res);
  } catch (err) {
    return next(err);
  }
}

export async function deleteDocument(req, res, next) {
  try {
    const deleted = await cascadeDeleteDocument({
      documentId: req.params.id,
      userId: req.user.id,
    });

    return res.status(200).json({
      message: 'Document deleted successfully.',
      document: deleted,
    });
  } catch (err) {
    return next(err);
  }
}
