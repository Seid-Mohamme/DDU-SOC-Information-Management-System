const { AppError } = require('../lib/errors');
const env = require('../config/env');

const PG = { '23505': [409, 'DUPLICATE', 'A record with the same unique value already exists'],
  '23503': [400, 'INVALID_REFERENCE', 'A referenced record does not exist or is still in use'],
  '23514': [400, 'CONSTRAINT', 'A value violates a data rule'], '23502': [400, 'MISSING_FIELD', 'A required value is missing'],
  '22P02': [400, 'BAD_VALUE', 'A value has an invalid format'], 'P0001': [403, 'PROTECTED', 'This record is protected from modification'] };

function notFoundHandler(req, res) { res.status(404).json({ error: { code: 'NOT_FOUND', message: `No route ${req.method} ${req.path}` } }); }

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (err instanceof AppError) return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
  if (err && err.type === 'entity.too.large') return res.status(413).json({ error: { code: 'TOO_LARGE', message: 'Request body too large' } });
  if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: { code: 'BAD_JSON', message: 'Malformed JSON body' } });
  if (err && PG[err.code]) {
    const [status, code, message] = PG[err.code];
    return res.status(status).json({ error: { code, message, details: env.isProd ? undefined : err.detail || err.message } });
  }
  console.error('[error]', req.method, req.originalUrl, err);
  res.status(500).json({ error: { code: 'SERVER_ERROR', message: env.isProd ? 'Unexpected server error' : err.message } });
}
module.exports = { errorHandler, notFoundHandler };
