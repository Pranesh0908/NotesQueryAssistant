import multer from 'multer';
import { ZodError } from 'zod';
import { isDBConnected } from '../config/db.js';
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';

export function requireDbReady(_req, _res, next) {
  if (!isDBConnected()) {
    return next(
      new AppError(
        'Database connection is temporarily unavailable. Please try again shortly.',
        503,
        'DATABASE_UNAVAILABLE'
      )
    );
  }
  return next();
}

export function notFoundHandler(req, _res, next) {
  next(new AppError(`Route not found: ${req.method} ${req.originalUrl}`, 404, 'NOT_FOUND'));
}

export function errorHandler(err, req, res, _next) {
  let statusCode = err.statusCode || 500;
  let code = err.code || 'INTERNAL_ERROR';
  let message = err.message || 'An unexpected error occurred.';
  let details = err.details || undefined;

  if (err instanceof ZodError) {
    statusCode = 400;
    code = 'VALIDATION_ERROR';
    message = 'Validation failed.';
    details = err.flatten().fieldErrors;
  } else if (err instanceof multer.MulterError) {
    statusCode = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    code = err.code === 'LIMIT_FILE_SIZE' ? 'FILE_TOO_LARGE' : 'UPLOAD_ERROR';
    message =
      err.code === 'LIMIT_FILE_SIZE'
        ? 'File exceeds the maximum allowed size of 20 MB.'
        : err.message;
  } else if (err.name === 'CastError') {
    statusCode = 400;
    code = 'INVALID_ID';
    message = 'Invalid resource identifier.';
  } else if (err.code === 11000) {
    statusCode = 409;
    code = 'DUPLICATE_RESOURCE';
    message = 'A record with that unique value already exists.';
  } else if (
    err.name === 'MongoServerSelectionError' ||
    err.name === 'MongoNetworkError' ||
    err.name === 'MongooseServerSelectionError'
  ) {
    statusCode = 503;
    code = 'DATABASE_UNAVAILABLE';
    message = 'Database service is unavailable. Please try again later.';
  } else if (err.isAxiosError) {
    if (err.code === 'ECONNABORTED' || err.code === 'ETIMEDOUT') {
      statusCode = 504;
      code = 'AI_SERVICE_TIMEOUT';
      message = 'The AI service timed out while processing your request.';
    } else if (err.code === 'ECONNREFUSED' || !err.response) {
      statusCode = 503;
      code = 'AI_SERVICE_UNAVAILABLE';
      message = 'The AI service is currently unavailable. Please try again shortly.';
    } else {
      statusCode = err.response.status >= 500 ? 502 : err.response.status;
      code = 'AI_SERVICE_ERROR';
      message = err.response.data?.detail || 'AI service returned an error.';
    }
  }

  if (statusCode >= 500) {
    logger.error('Request failed', {
      method: req.method,
      path: req.originalUrl,
      statusCode,
      code,
      message: err.message,
    });
  }

  return res.status(statusCode).json({
    error: {
      code,
      message,
      ...(details ? { details } : {}),
    },
  });
}
