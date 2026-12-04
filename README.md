# TargetMoney

A responsive web application for managing personal and small-business income, expenses, repayments, accounts, budgets, and cash flow.

## Technology

- Frontend: React, TypeScript, Vite
- Backend: Node.js, NestJS
- Database: PostgreSQL with Prisma
- Planned authentication: Google OAuth, OIDC, and email/password
- Planned subscriptions: Stripe Billing for Premium and Pro

## Current implementation

- Responsive React dashboard shell
- NestJS API foundation and health endpoint
- PostgreSQL Docker Compose configuration
- Prisma data model for users, workspaces, accounts, transactions, loans, tasks, budgets, earnings targets, and exchange rates
- Account API: list, create, edit, and archive accounts within a workspace

## Run locally

Requirements: Node.js 20+, npm, and Docker Desktop.

1. Copy `.env.example` to `.env`.
2. Start PostgreSQL: `docker compose up -d postgres`.
3. Install dependencies: `npm install`.
4. Generate Prisma Client: `npm run db:generate`.
5. Apply the development database migration: `npm run db:migrate`.
6. Start the API: `npm run dev:api`.
7. In another terminal, start the frontend: `npm run dev`.

The API health endpoint is `http://localhost:3000/api/health`.

## Important development status

This is an in-progress application, not a deployed or production-ready financial service. Authentication, workspace membership authorization, complete transaction workflows, exchange-rate conversion, forecasting, subscriptions, and production security hardening are still to be implemented. Do not enter real financial data yet.


### Apply the development database schema

After starting PostgreSQL and setting `DATABASE_URL` in `backend/.env`, run:

```bash
npm run db:generate
npm run db:push
```

`db:push` synchronises the Prisma schema with a development database. Before production deployment, establish a complete baseline migration and use reviewed migrations rather than relying on `db:push`.
