import { Router } from 'express';
import { z } from 'zod';
import { updateMessageFeedback } from '../controllers/messageController.js';
import { requireAuth } from '../middleware/authMiddleware.js';
import { validate } from '../middleware/validateMiddleware.js';

const router = Router();

const idParamSchema = z.object({
  id: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid message ID'),
});

const feedbackSchema = z.object({
  feedback: z.enum(['up', 'down']).nullable(),
});

router.use(requireAuth);

router.patch(
  '/:id/feedback',
  validate({ params: idParamSchema, body: feedbackSchema }),
  updateMessageFeedback
);

export default router;
