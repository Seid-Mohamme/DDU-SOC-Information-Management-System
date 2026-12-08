// Vercel serverless entry: every /api/* request is rewritten here (see vercel.json)
const app = require('../server/src/app');
module.exports = app;
