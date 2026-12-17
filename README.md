# IndusFlow (CMMS)

IndusFlow is a full-stack Computerized Maintenance Management System (CMMS) for industrial operations. It covers workshops/machines, maintenance workflows, production tracking, operations, analytics, and role-based access.

> Portfolio/public-source version: this repository is prepared for independent local setup. It contains **no production credentials, no database dumps, and no company data**.

## Features

- Authentication with role-based access (admin, production chief, maintenance worker, workshop head)
- Workshop and machine management
- Maintenance tasks, logs, interventions, preventive scheduling
- Operations hub (work orders, preventive plans, spare parts, technician profiles, safety inspections, document metadata)
- Production workspace and reports
- Warehouse, analytics, audit trail
- Optional Gmail integration for notifications (requires your own OAuth setup)
- Maintenance export (XLSX)

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite 8, React Router, Recharts, Lucide
- **Backend:** Node.js, Express 5, MySQL (`mysql2`), JWT auth, bcryptjs, dotenv, CORS, rate limiting
- **Database:** MySQL 8.x

## Repository Structure

```text
.
├── spa-el-fath-frontend/   # React/Vite frontend
├── spa-el-fath-backend/    # Express/MySQL API
├── database/
│   └── schema.sql          # Structure-only base schema (NO DATA)
├── package.json            # Convenience scripts
└── README.md
```

## Prerequisites

- Node.js 20.19+ or 22.12+ (recommended for Vite 8)
- npm
- MySQL 8.x

## Quick Start (local)

### 1) Clone and install

```bash
git clone <YOUR_REPO_URL>
cd <YOUR_REPO_FOLDER>
npm run install:all
```

Or install separately:

```bash
cd spa-el-fath-backend && npm install
cd ../spa-el-fath-frontend && npm install
```

### 2) Configure environment

Create backend env file:

```bash
cd spa-el-fath-backend
copy .env.example .env   # Windows
# cp .env.example .env   # macOS/Linux
```

Edit `spa-el-fath-backend/.env` with your own local values:

- `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`
- `JWT_SECRET` (use a random secret, 32+ chars)
- `FRONTEND_URL` (default `http://localhost:5173`)

Create frontend env file:

```bash
cd ../spa-el-fath-frontend
copy .env.example .env   # Windows
# cp .env.example .env   # macOS/Linux
```

Set `VITE_API_URL` to your backend URL (default `http://localhost:3000`).

### 3) Create and initialize the database

Create an empty MySQL database (example name: `indusflow`), then import the base schema:

```bash
mysql -u <user> -p -e "CREATE DATABASE IF NOT EXISTS indusflow CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
mysql -u <user> -p indusflow < database/schema.sql
```

Then run migrations from the backend folder:

```bash
cd spa-el-fath-backend
npm run db:migrate
```

Useful migration commands:

```bash
npm run db:migrate -- --status
npm run db:migrate -- --verify
```

> Note: `database/schema.sql` is a structure-only baseline (no data) provided for fresh installs. The migration system in `spa-el-fath-backend/sql/` is additive. If you hit a migration mismatch on a fresh DB, check `spa-el-fath-backend/sql/MIGRATIONS.md` and apply the relevant migration manually with `npm run db:migrate:one -- <file.sql>`.

### 4) Create an admin user

After DB is initialized, create the first admin (script prompts for values):

```bash
cd spa-el-fath-backend
node scripts/create-admin.js
```

### 5) Run the app

Backend (terminal 1):

```bash
cd spa-el-fath-backend
npm run dev
```

Frontend (terminal 2):

```bash
cd spa-el-fath-frontend
npm run dev
```

Or from repo root:

```bash
npm run dev
```

- Frontend: http://localhost:5173
- Backend: http://localhost:3000
- Health: http://localhost:3000/api/health

## Environment Variables

### Backend (`spa-el-fath-backend/.env`)

See `spa-el-fath-backend/.env.example`. Main variables:

- `PORT` - API port (default 3000)
- `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`
- `JWT_SECRET` - required, min 32 chars
- `FRONTEND_URL` - frontend origin for CORS/cookies
- `GMAIL_*` - optional, only for Gmail notification integration
- `MAINTENANCE_STORAGE_DIR` - optional private attachment storage path

### Frontend (`spa-el-fath-frontend/.env`)

See `spa-el-fath-frontend/.env.example`:

- `VITE_API_URL` - backend base URL
- `VITE_DEMO_MODE` - keep `false` for normal authenticated use
- `VITE_MACHINE_MANUALS_ENABLED` - keep `false` unless manual storage is configured

## Security Notes

- Never commit `.env` files or secrets.
- Do not commit database dumps/backups/exports.
- Use a strong unique `JWT_SECRET` per environment.
- This public version excludes all real data and credentials.

## Limitations / Notes

- This is a cleaned public-source version of an internal project; some flows may require configuration (email, file storage) to be fully functional.
- No demo seed data is included. You create your own admin and data.
- No license is included yet. Publishing/using this code may require owner authorization.

## Development

```bash
# backend syntax/tests (as provided by project)
cd spa-el-fath-backend
npm run check

# frontend build
cd spa-el-fath-frontend
npm run build
```
