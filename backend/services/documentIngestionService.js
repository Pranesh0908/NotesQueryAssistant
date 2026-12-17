import { Document } from '../models/Document.js';
import { aiServiceClient } from './aiServiceClient.js';
import { logger } from '../utils/logger.js';

/**
 * Runs PDF ingestion asynchronously after the upload endpoint responds.
 * Updates Document.status to "ready" (with pageCount) or "failed" (with errorMessage).
 */
export function triggerAsyncIngestion(document) {
  const docId = String(document._id);
  const userId = String(document.userId);
  const filePath = document.filePath;

  setImmediate(async () => {
    try {
      const result = await aiServiceClient.processPdf({
        userId,
        documentId: docId,
        filePath,
      });

      const suggestedQuestions = Array.isArray(result?.suggestedQuestions)
        ? result.suggestedQuestions.map((q) => String(q).trim()).filter(Boolean).slice(0, 5)
        : [];

      const updated = await Document.findOneAndUpdate(
        { _id: docId, userId },
        {
          $set: {
            status: 'ready',
            pageCount: Number(result?.pageCount) || 0,
            suggestedQuestions,
            errorMessage: null,
          },
        },
        { new: true }
      );

      if (!updated) {
        // Document was deleted while processing; clean up any vectors created.
        await aiServiceClient.deleteDocumentVectors({ userId, documentId: docId }).catch(() => {});
      }
    } catch (err) {
      const errorMessage =
        err.response?.data?.detail ||
        (err.code === 'ECONNREFUSED'
          ? 'AI ingestion service is unavailable.'
          : err.message || 'Failed to process PDF.');

      logger.warn('Async PDF ingestion failed', { documentId: docId, userId, errorMessage });

      await Document.findOneAndUpdate(
        { _id: docId, userId },
        {
          $set: {
            status: 'failed',
            errorMessage,
          },
        }
      ).catch(() => {});
    }
  });
}
