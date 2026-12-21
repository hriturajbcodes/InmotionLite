# Fire Extinguisher Application (EquipCare)

The application connects directly to PostgreSQL. It does not use Supabase. The UI is based on the supplied older EquipCare package.

## Setup
1. Install Node.js and PostgreSQL. This package targets the existing four-table PostgreSQL schema shared with the developer. If the tables already exist, do not rerun a CREATE TABLE script.
2. Copy .env.example to .env.local and fill in DATABASE_URL. For PostgreSQL special characters in the username or password, URL-encode them. Never commit credentials.
3. Set a long random SESSION_SECRET (at least 32 characters). Set PG_SSL according to your DBA's TLS configuration. PG_SSL=true verifies the database certificate and does not bypass certificate checks.
4. Run npm install, then npm run create-admin. The command asks for email, application ID, name and password; the password is visible while typing, so use a private terminal. If you already have a compatible scrypt account you may use it; imported Supabase password hashes cannot simply be reused.
5. Run npm run dev and open http://localhost:3000. For production use npm run build followed by npm start, behind HTTPS.

Required PostgreSQL tables: users, equipment, maintenance_records and notifications. Plant and area are required when adding equipment. The database account needs SELECT/INSERT/UPDATE permissions on these tables, but does not need database-owner privileges.

## Alerts and QR
A scheduler must call GET /api/cron/alerts daily with Authorization: Bearer <CRON_SECRET>. Alerts are written to PostgreSQL; this version does not send email. Set a unique random CRON_SECRET and keep it private. QR pages are public and show the latest maintenance details; obtain approval before exposing them to the internet. The generated QR URL uses NEXT_PUBLIC_APP_URL; set it before building, and do not include a trailing slash. Use a stable HTTPS URL before printing labels.

## Important
Internet deployment requires HTTPS, company security review, backups, and an authentication rate-limiting strategy. A production deployment should be reviewed by IT; cookies are secure in NODE_ENV=production. Do not connect the browser directly to the database or expose PostgreSQL to the public internet. This package does not migrate data or Supabase users. Validate existing schema and test with non-production data first.
