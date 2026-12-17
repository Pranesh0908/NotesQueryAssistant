import { Router } from 'express';
import { z } from 'zod';
import { askQuestion } from '../controllers/chatController.js';
import { requireAuth } from '../middleware/authMiddleware.js';
import { validate } from '../middleware/validateMiddleware.js';

const router = Router();

const objectIdString = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid ID format');

const askSchema = z.object({
  question: z.string().trim().min(1, 'Question is required').max(4000),
  conversationId: objectIdString.optional(),
  documentIds: z.array(objectIdString).max(50).optional(),
});

router.use(requireAuth);
router.post('/ask', validate({ body: askSchema }), askQuestion);

export default router;
