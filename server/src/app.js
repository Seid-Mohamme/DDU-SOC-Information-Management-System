const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const compression = require('compression');
const rateLimit = require('express-rate-limit');
const env = require('./config/env');
const { authenticate } = require('./middleware/authenticate');
const { errorHandler, notFoundHandler } = require('./middleware/errorHandler');
const { ah } = require('./lib/util');
const { ensureReady } = require('./db/setup');

const app = express();
app.set('trust proxy', 1); // Vercel / Netlify sit behind a proxy
app.disable('x-powered-by');
app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'same-site' } }));
if (env.corsOrigin) app.use(cors({ origin: env.corsOrigin.split(',').map((s) => s.trim()), credentials: false }));
app.use(compression());
app.use(express.json({ limit: '6mb' })); // base64 uploads are capped at max_upload_mb inside the documents module
app.use('/api', rateLimit({ windowMs: 60 * 1000, limit: 600, standardHeaders: true, legacyHeaders: false, validate: false }));

// health check does not need the database
app.get('/api/health', (req, res) => res.json({ status: 'ok', service: 'DDU SoC-MIS API', time: new Date().toISOString() }));

// first request on a cold start creates the tables (and demo data when configured)
app.use('/api', ah(async (req, res, next) => { await ensureReady(); next(); }));

const v1 = express.Router();
v1.use('/auth', require('./modules/auth'));

// scheduled job entry (Vercel Cron sends GET + Bearer CRON_SECRET; Netlify scheduled function calls runReminders directly)
v1.all('/jobs/reminders', ah(async (req, res) => {
  const bearer = (req.headers.authorization || '').replace(/^Bearer /, '');
  if (!env.cronSecret || bearer !== env.cronSecret) return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Invalid cron secret' } });
  res.json(await require('./jobs/reminders').runReminders());
}));

v1.use(authenticate); // everything below needs a valid session
v1.use('/', require('./modules/admin'));
v1.use('/notifications', require('./modules/notifications'));
v1.use('/academic', require('./modules/academic'));
v1.use('/offerings', require('./modules/offerings'));
v1.use('/timetables', require('./modules/timetables'));
v1.use('/workloads', require('./modules/workloads'));
v1.use('/exams', require('./modules/exams'));
v1.use('/letters', require('./modules/letters'));
v1.use('/tasks', require('./modules/tasks'));
v1.use('/meetings', require('./modules/meetings'));
v1.use('/decisions', require('./modules/decisions'));
v1.use('/delegations', require('./modules/delegations'));
v1.use('/templates', require('./modules/templates'));
v1.use('/documents', require('./modules/documents'));
v1.use('/search', require('./modules/search'));
v1.use('/dashboard', require('./modules/reports').dashboard);
v1.use('/reports', require('./modules/reports'));
// authorised users can trigger the reminder run manually (e.g. demo / admin button)
v1.post('/admin/run-reminders', require('./middleware/authenticate').requirePerm('settings.manage'), ah(async (req, res) => res.json(await require('./jobs/reminders').runReminders())));
// design-doc aliases
v1.post('/meetings/:id/decisions', require('./middleware/authenticate').requirePerm('decision.manage'), (req, res, next) => { req.url = `/from-meeting/${req.params.id}`; require('./modules/decisions').handle(req, res, next); });

app.use('/api/v1', v1);
app.use('/api', notFoundHandler);
app.use(errorHandler);
module.exports = app;
