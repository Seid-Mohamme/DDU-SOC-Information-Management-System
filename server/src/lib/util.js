const { z } = require('zod');
const { badRequest } = require('./errors');

const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function parse(schema, data) {
  const r = schema.safeParse(data);
  if (!r.success) throw badRequest('Validation failed', r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  return r.data;
}
const body = (req, schema) => parse(schema, req.body || {});
const query = (req, schema) => parse(schema, req.query || {});

function pageParams(q, defLimit = 25) {
  const page = Math.max(1, parseInt(q.page, 10) || 1);
  const limit = Math.min(200, Math.max(1, parseInt(q.limit, 10) || defLimit));
  return { page, limit, offset: (page - 1) * limit };
}
const meta = (p, total) => ({ page: p.page, limit: p.limit, total, pages: Math.max(1, Math.ceil(total / p.limit)) });

const id = z.coerce.number().int().positive();
const optId = z.preprocess((v) => (v === '' || v === null ? undefined : v), z.coerce.number().int().positive().optional());
const optStr = z.preprocess((v) => (v === '' ? undefined : v), z.string().trim().optional().nullable());
const isoDateTime = z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'Invalid date/time');
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const timeStr = z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/, 'Use HH:MM');
const priority = z.enum(['Low', 'Normal', 'High', 'Urgent']);

/** SQL: a record is overdue when due_at + grace < now and it is still open (BR-15). */
const overdueSql = (dueCol, graceHours) => `(${dueCol} + make_interval(hours => ${Number(graceHours) || 0}) < now())`;

module.exports = { ah, parse, body, query, pageParams, meta, z, id, optId, optStr, isoDateTime, dateStr, timeStr, priority, overdueSql };
