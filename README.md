# CashPilot AI

**Live app:** [https://code-benders.vercel.app](https://code-benders.vercel.app)

CashPilot AI is an invoice, cash, and receivables app for a small graphic design studio. It uses Next.js and Prisma with PostgreSQL. Prisma Postgres is the recommended managed database for a Vercel deployment.

## Features

- Invoices and payments, with copy-only reminder drafts: `/invoices`
- Dashboard showing who owes money and since when: `/dashboard`
- 30/60/90-day cash forecast and payment-delay simulator: `/forecast`
- Action Center alerts: `/dashboard`
- Online AI assistant through Groq when configured, enabled by default and switchable off in chat

## Local development

Requirements: Node.js 22.13 or later and a PostgreSQL database. A Neon development database works well.

1. Install dependencies:

   ```bash
   npm install
   ```

2. Copy `.env.example` to `.env` and set `DATABASE_URL` to the direct PostgreSQL connection string and `DATABASE_URL_POOLED` to the provider's pooled connection string. Add `GROQ_API_KEY` only if you want to enable the optional AI assistant.

   `APP_ORIGIN` should be the exact site origin (for example, `http://localhost:3000` locally or `https://code-benders.vercel.app` in Vercel). For multiple trusted origins, use a comma-separated `APP_ORIGINS` value. When Groq is configured, online AI starts enabled; users can turn it off in the assistant.

3. Apply the committed migrations:

   ```bash
   npm run db:deploy
   ```

   For schema changes during development, use `npm run db:migrate`.

4. Start the app:

   ```bash
   npm run dev
   ```

Open http://localhost:3000.

## Move existing local SQLite data

The previous local database at `prisma/dev.db` is not deleted by this update. Stop the local app and back up the SQLite file before migrating. Create an empty PostgreSQL database, set its direct and pooled connection strings as `DATABASE_URL` and `DATABASE_URL_POOLED`, apply the PostgreSQL migrations, then import:

```bash
npm run db:deploy
npm run db:import-sqlite
```

The import reads `prisma/dev.db` and inserts all records in a single transaction. It refuses to run unless explicitly confirmed and stops if the PostgreSQL target already contains records. It does not delete or modify the SQLite source. Review the printed row counts after import.

The old SQLite migration history is retained in `prisma/migrations-sqlite-legacy/` for reference. New migrations must be created from the PostgreSQL schema.

`prisma/schema.sqlite.prisma` exists only for the isolated E2E harness, which uses a disposable SQLite database. Do not use it for Vercel deployments.

## Deploy to Vercel

1. Add this repository as a Vercel project.
2. In Vercel Marketplace, connect a Prisma Postgres database to the project. The integration provides the direct `DATABASE_URL` and pooled `DATABASE_URL_POOLED` values for connected environments.
3. Deploy the project. Vercel's Production build applies pending Prisma migrations using the direct database connection, then seeds the fictional demo workspace only if every application table is empty. Later deployments never replace existing records. Preview builds do not run migrations or seed data.
CashPilot currently has no sign-in and uses one shared business profile. Anyone who can reach the deployment URL can view and change that workspace. Use fake/demo data if the deployment is publicly reachable.

## Demo data

The Vercel Production build seeds `prisma/seed.ts` fictional records once in a completely empty database. Locally, `npm run seed:demo` deletes and recreates records in the configured database; use it only with a disposable database.

## AI disclosure

Groq is optional and external. With no API key, or without consent, nothing is sent to Groq. With consent enabled, only the minimum facts needed for each question are sent.

## Known limitations

- No bank sync. Payments are entered manually.
- No GST compliance.
- PDFs show "Rs." instead of the rupee symbol because the built-in PDF font lacks the rupee glyph.
- Bills are full-payment only; partial payments are not supported.
- Reminders are copy-only and are never sent by the app.
