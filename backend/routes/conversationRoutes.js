import { Router } from 'express';
import { z } from 'zod';
import {
  createConversation,
  deleteConversation,
  getConversation,
  listConversations,
  updateConversation,
} from '../controllers/conversationController.js';
import { requireAuth } from '../middleware/authMiddleware.js';
import { validate } from '../middleware/validateMiddleware.js';

const router = Router();

const objectIdString = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid ID format');

const idParamSchema = z.object({
  id: objectIdString,
});

const createSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  documentIds: z.array(objectIdString).max(50).optional(),
});

const updateSchema = z
  .object({
    title: z.string().trim().min(1, 'Title cannot be empty').max(120).optional(),
    documentIds: z.array(objectIdString).max(50).optional(),
  })
  .refine((data) => data.title !== undefined || data.documentIds !== undefined, {
    message: 'Provide at least title or documentIds to update.',
  });

router.use(requireAuth);

router.post('/', validate({ body: createSchema }), createConversation);
router.get('/', listConversations);
router.get('/:id', validate({ params: idParamSchema }), getConversation);
router.patch('/:id', validate({ params: idParamSchema, body: updateSchema }), updateConversation);
router.delete('/:id', validate({ params: idParamSchema }), deleteConversation);

export default router;
