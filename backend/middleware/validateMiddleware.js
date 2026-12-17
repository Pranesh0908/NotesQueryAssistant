import { AppError } from '../utils/AppError.js';

export function validate({ body, params, query }) {
  return (req, _res, next) => {
    try {
      if (body) {
        req.body = body.parse(req.body);
      }
      if (params) {
        req.params = params.parse(req.params);
      }
      if (query) {
        req.query = query.parse(req.query);
      }
      return next();
    } catch (err) {
      if (err.name === 'ZodError') {
        return next(
          new AppError('Validation failed.', 400, 'VALIDATION_ERROR', err.flatten().fieldErrors)
        );
      }
      return next(err);
    }
  };
}
