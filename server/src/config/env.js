require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '..', '.env') });

const bool = (v, d) => (v === undefined || v === '' ? d : ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase()));

const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  isProd: process.env.NODE_ENV === 'production',
  port: Number(process.env.PORT || 4000),
  databaseUrl: process.env.DATABASE_URL || process.env.POSTGRES_URL || 'postgres://ddu:ddu@localhost:5432/socmis',
  dbSsl: process.env.DB_SSL, // 'true' | 'false' | undefined (auto)
  dbPoolMax: Number(process.env.DB_POOL_MAX || (process.env.VERCEL || process.env.NETLIFY ? 3 : 10)),
  jwtSecret: process.env.JWT_SECRET || 'dev-only-insecure-secret-change-me',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '8h',
  corsOrigin: process.env.CORS_ORIGIN || '', // comma separated list; empty = same-origin only
  cronSecret: process.env.CRON_SECRET || '',
  autoSetup: bool(process.env.AUTO_SETUP, true),         // create tables on first start
  seedDemo: bool(process.env.SEED_DEMO, true),           // load illustrative demo data when DB is empty
  demoPassword: process.env.DEMO_PASSWORD || 'Demo@12345',
  adminPassword: process.env.ADMIN_PASSWORD || '',       // optional: password for the first admin when SEED_DEMO=false
  timezone: 'Africa/Addis_Ababa',
};

if (env.isProd && env.jwtSecret === 'dev-only-insecure-secret-change-me') {
  console.warn('[SECURITY] JWT_SECRET is not set. Set a long random value in production!');
}
module.exports = env;
