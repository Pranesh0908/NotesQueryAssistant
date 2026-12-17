import { Router } from 'express';
import { z } from 'zod';
import { pdfUpload } from '../config/multer.js';
import {
  deleteDocument,
  getDocumentFile,
  listDocuments,
  quizDocument,
  summarizeDocument,
  uploadDocument,
} from '../controllers/documentController.js';
import { requireAuth } from '../middleware/authMiddleware.js';
import { validate } from '../middleware/validateMiddleware.js';

const router = Router();

const idParamSchema = z.object({
  id: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid document ID'),
});

const quizBodySchema = z
  .object({
    count: z.coerce.number().int().min(3).max(10).optional(),
  })
  .optional();

router.use(requireAuth);

router.post('/upload', pdfUpload.single('file'), uploadDocument);
router.get('/', listDocuments);
router.get('/:id/file', validate({ params: idParamSchema }), getDocumentFile);
router.post('/:id/summary', validate({ params: idParamSchema }), summarizeDocument);
router.post(
  '/:id/quiz',
  validate({ params: idParamSchema, body: quizBodySchema }),
  quizDocument
);
router.delete('/:id', validate({ params: idParamSchema }), deleteDocument);

export default router;
