import { Conversation } from '../models/Conversation.js';
import { Document } from '../models/Document.js';
import { aiServiceClient } from './aiServiceClient.js';
import { safeUnlink } from '../utils/fileValidation.js';
import { AppError } from '../utils/AppError.js';

/**
 * Deletes a document owned by userId across:
 * 1. ChromaDB vectors (via Python AI service)
 * 2. Local file on disk
 * 3. Conversation documentIds scope references
 * 4. MongoDB Document record
 */
export async function cascadeDeleteDocument({ documentId, userId }) {
  const doc = await Document.findOne({ _id: documentId, userId });
  if (!doc) {
    throw new AppError('Document not found.', 404, 'DOCUMENT_NOT_FOUND');
  }

  // Delete vectors in ChromaDB first so no orphaned embeddings remain if AI service errors
  await aiServiceClient.deleteDocumentVectors({
    userId: String(userId),
    documentId: String(doc._id),
  });

  await safeUnlink(doc.filePath);

  await Conversation.updateMany(
    { userId, documentIds: doc._id },
    { $pull: { documentIds: doc._id } }
  );

  await Document.deleteOne({ _id: doc._id, userId });

  return doc.toSafeJSON();
}
