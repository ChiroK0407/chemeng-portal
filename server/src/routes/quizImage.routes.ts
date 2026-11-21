import express, { Router } from 'express';
import * as quizImageController from '../controllers/quizImage.controller';
import { requireAdminSession } from '../middleware/adminAuth.middleware';
import { MAX_IMAGE_BYTES } from '../lib/quizImages';

const router = Router();

// Public read — see serveImage for why this must not require a session.
router.get('/:id', quizImageController.serveImage);

// Admin write. requireAdminSession runs BEFORE the body parser, so an
// unauthenticated caller can't make the server buffer up to 2 MB just to
// be told no. The raw parser only claims these three content types and
// enforces the size cap (a bigger body is rejected with 413); the app-wide
// express.json() ignores them, so there's no conflict.
router.post(
  '/',
  requireAdminSession,
  express.raw({ type: ['image/png', 'image/jpeg', 'image/webp'], limit: MAX_IMAGE_BYTES }),
  quizImageController.uploadImage
);

export default router;
