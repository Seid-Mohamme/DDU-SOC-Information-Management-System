# DDU Institute of Technology – School of Computing MIS (SoC-MIS)

React (Vite) + Node.js/Express + PostgreSQL. Built from the SRS, System Design and general documents.
All sample data is fictional. The official DDU logo is **not** included – add it only with authorisation.

## Modules
Academic setup · Course offerings · Class timetables (conflict detection) · Teaching workload (versioned rules, traceable) ·
Examinations and invigilation (overlap blocking, override reason) · Official letters with per-recipient tracking
(Sent → Delivered → Received → Acknowledged → Assigned → In Progress → Response → Approved → Completed → Archived) ·
Tasks · Meetings, minutes and decisions · Delegations · Document repository and templates · Notifications and reminders ·
Reports (CSV) · Administration (users, role-permission matrix, units, committees, settings, append-only audit log).
Ethiopian calendar dates are shown next to Gregorian dates.

## Demo logins (password `Demo@12345`, only when `SEED_DEMO=true`)
admin, dean, head.it, head.cs, head.se, head.ds, head.cy, registrar, pg.coord, rtt.coord, committee.chair, instructor.a … instructor.h, staff.demo

## Run locally
```bash
docker compose up -d            # PostgreSQL (or use your own and edit .env)
cp .env.example .env
npm install && npm --prefix client install
npm run dev                     # API :4000, web :5173 (tables + demo data are created automatically)
npm test                        # 23 tests against a socmis_test database
```

## Deploy (one repo, one project, either host)
You need a free PostgreSQL database first: create one at **Neon** or **Supabase** and copy its connection string.
Push this folder to a GitHub repository, then:

### Vercel
1. Import the repo → keep defaults (`vercel.json` sets build, output and API).
2. Add environment variables: `DATABASE_URL`, `JWT_SECRET` (long random), `CRON_SECRET` (random), `SEED_DEMO=true` (or `false` + `ADMIN_PASSWORD`).
3. Deploy. The first request creates the tables and demo data. Reminders run daily via Vercel Cron.

### Netlify
1. New site from Git → defaults come from `netlify.toml`.
2. Add the same environment variables.
3. Deploy. `/api/*` is served by `netlify/functions/api.js`; reminders run daily via a scheduled function.

### Before real use
Set `SEED_DEMO=false`, set `ADMIN_PASSWORD`, use a strong `JWT_SECRET`, and change every demo password.

## Environment variables
`DATABASE_URL`, `JWT_SECRET`, `CRON_SECRET`, `SEED_DEMO`, `DEMO_PASSWORD`, `ADMIN_PASSWORD`, `AUTO_SETUP`, `DB_SSL`, `DB_POOL_MAX`, `CORS_ORIGIN`, `JWT_EXPIRES_IN`.

## Structure
`server/src` API (modules, lib, db/schema.sql, jobs) · `client/src` React app · `api/` Vercel entry · `netlify/functions` Netlify entry · `server/tests` acceptance tests.
After editing `server/src/db/schema.sql` run `npm run db:embed`.

## Known limitations
- No DOCX generation (use print-to-PDF or CSV export).
- Uploads are stored in the database (3 MB cap); there is a malware-scan hook but no scanner.
- Rate limiting is in-memory (best effort on serverless).
- Reminders count calendar days; Vercel Hobby cron runs once a day.
- Workload rule thresholds are illustrative – set them to the school's policy in Administration.
- The letterhead is provisional pending an approved logo.
"# Computing-School-Management-System" 
