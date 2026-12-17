import { Router } from 'express';
import { getUserStats } from '../controllers/statsController.js';
import { requireAuth } from '../middleware/authMiddleware.js';

const router = Router();

router.use(requireAuth);
router.get('/', getUserStats);

export default router;
