// Netlify Function entry: /api/* is redirected here (see netlify.toml)
const serverless = require('serverless-http');
const app = require('../../server/src/app');

const handler = serverless(app, { binary: ['application/pdf', 'application/octet-stream'] });

exports.handler = async (event, context) => {
  context.callbackWaitsForEmptyEventLoop = false;
  // Netlify gives /.netlify/functions/api/...; Express routes expect /api/...
  const p = event.path || '/';
  if (p.startsWith('/.netlify/functions/api')) event.path = '/api' + p.slice('/.netlify/functions/api'.length);
  else if (!p.startsWith('/api')) event.path = '/api' + (p.startsWith('/') ? p : '/' + p);
  return handler(event, context);
};
