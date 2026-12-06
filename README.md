# Joy Palma Imports — Inventory & Sales Intelligence System

[![CI](https://github.com/DavidSapa77/joy-palma-imports/actions/workflows/ci.yml/badge.svg)](https://github.com/DavidSapa77/joy-palma-imports/actions/workflows/ci.yml)

A web app that replaces Joy Palma Imports Limited's physical sales book. Staff record stock and sales; the system does the calculations and shows the owner which products sell the most, which don't, and what customers are asking for — so she imports what actually sells.

## Who can use it

This is a private, staff-only app. There is **no public website and no sign-up**: opening the site's address shows the sign-in page (or the dashboard if you're already signed in).

- **Accounts are only created by the Owner**, under **Admin → Users → Add user** (name, optional phone, role, email — suggested as `<firstname>.joypalmaimports@gmail.com` — and a password the Owner types or generates). The Owner hands the email and password to the person, who signs in with them straight away. Only the Owner can change passwords.
- What each person can do comes from their **role** (Owner, Manager, Sales Staff, Viewer — [PRD §4.1](docs/PRD.md#41-permission-matrix)) plus any **per-user permission overrides** the Owner sets under Admin → Users → **Permissions** ([PRD §4.2](docs/PRD.md#42-per-user-permission-overrides-client-decision-task-93)).
- Forgotten passwords are reset by the Owner (Admin → Users → Reset password), which also signs the person out everywhere. Nobody is ever deleted: people who leave are deactivated.
- The very first Owner account is created by the seed from `SEED_OWNER_EMAIL` / `SEED_OWNER_PASSWORD`.
- How to use the app, for staff and the owner: **[docs/USER_GUIDE.md](docs/USER_GUIDE.md)**.

## Project documents

| Document                                  | Purpose                                                                    |
| ----------------------------------------- | -------------------------------------------------------------------------- |
| [PRD](docs/PRD.md)                        | What we're building and why: features, roles, permissions, business rules  |
| [Database Model](docs/DATABASE_MODEL.md)  | Tables, Prisma schema, transaction flows, report queries                   |
| [UI/UX Specification](docs/UI_UX_SPEC.md) | Brand, navigation, every screen, states, accessibility                     |
| [Build Plan](docs/PLAN.md)                | Phased task list from setup to deployment                                  |
| [Deployment](docs/DEPLOYMENT.md)          | Vercel + Neon guide — on hold: hosting moves to OVH, guide to be rewritten |
| [User Guide](docs/USER_GUIDE.md)          | For staff and the owner: sales, stock, staff accounts, reading reports     |

## Stack

Next.js 15 · TypeScript · Tailwind CSS · shadcn/ui · Prisma · PostgreSQL · Auth.js · Vitest · Playwright · hosting on OVH (plan to be decided)

## Local setup

### Prerequisites

- **Node.js 22 LTS** (22.12 or newer). The repo has an `.nvmrc`, so with nvm run `nvm use`.
- **pnpm 10.** The exact version is pinned in `package.json`; the easiest way to get it is
  `corepack enable` (Corepack ships with Node 22).
- **PostgreSQL 17** installed locally for development (production hosting: see [Production](#production-ovh)).

### 1. Install dependencies

```bash
git clone https://github.com/DavidSapa77/joy-palma-imports.git
cd joy-palma-imports
pnpm install
```

### 2. Install PostgreSQL and create the databases

Development uses a **local PostgreSQL 17** server. On Windows (Windows will show an admin prompt):

```powershell
winget install PostgreSQL.PostgreSQL.17
```

The installer sets a password for the `postgres` superuser, so keep it safe. PostgreSQL then runs as the Windows service `postgresql-x64-17` on port 5432, and `psql` lives in `C:\Program Files\PostgreSQL\17\bin`. On macOS use [Postgres.app](https://postgresapp.com) or `brew install postgresql@17`; on Linux use your package manager.

Create an app user and three databases:

```bash
psql -h localhost -U postgres -c "CREATE ROLE joy_palma LOGIN CREATEDB PASSWORD 'choose-a-password';"
psql -h localhost -U postgres -c "CREATE DATABASE joy_palma_dev OWNER joy_palma;"
psql -h localhost -U postgres -c "CREATE DATABASE joy_palma_test OWNER joy_palma;"
psql -h localhost -U postgres -c "CREATE DATABASE joy_palma_shadow OWNER joy_palma;"
```

`joy_palma_test` is reserved for integration and E2E tests. `joy_palma_shadow` is scratch space for `prisma migrate dev`, which wipes it on every run (`SHADOW_DATABASE_URL`), so Prisma never uses the dev or test database for that. Production and CI only run `prisma migrate deploy` and don't need it.

### 3. Configure environment variables

```bash
cp .env.example .env
```

Fill in `.env`:

| Variable              | What to put there                                                              |
| --------------------- | ------------------------------------------------------------------------------ |
| `DATABASE_URL`        | `postgresql://joy_palma:<password>@localhost:5432/joy_palma_dev?schema=public` |
| `DIRECT_URL`          | Same as `DATABASE_URL` locally (used by Prisma Migrate)                        |
| `TEST_DATABASE_URL`   | Same, but with the `joy_palma_test` database                                   |
| `SHADOW_DATABASE_URL` | Same, but with the `joy_palma_shadow` database                                 |
| `AUTH_SECRET`         | Output of `openssl rand -base64 32`                                            |
| `SEED_OWNER_EMAIL`    | Email for the first Owner account                                              |
| `SEED_OWNER_PASSWORD` | Password for the first Owner account                                           |
| `SEED_DEMO`           | `true` to load demo users, products and 12 months of sales; else `false`       |

`.env` is git-ignored — never commit it. Only `.env.example` is tracked.

### 4. Create the database tables and seed data

```bash
pnpm db:migrate   # applies Prisma migrations to the database in DIRECT_URL
pnpm db:seed      # creates settings + the Owner account (and demo data if SEED_DEMO=true)
```

`pnpm install` runs `prisma generate` automatically.

**About the seed** ([`prisma/seed.ts`](prisma/seed.ts)):

- Always upserts the Settings row and the Owner account. If the Owner already exists, the password is left unchanged.
- With `SEED_DEMO=true` it also creates demo users, 6 categories, 33 products, 3 stock-ins, ~400 sales over the last 12 months (seasonal), a few voids, past adjustments and price changes, and 40 customer requests (sales are Cash or MoMo). Stock and sales go through the same services the app uses, so stock movements, receipt numbers and price snapshots are real.
- Safe to run again: the demo inventory is only created when the database has no products, stock-ins or sales yet.
- It finishes by checking that every product's stock equals the sum of its stock movements, then prints totals.

Demo logins (development only): `manager@example.com`, `sales1@example.com`, `sales2@example.com`, `viewer@example.com`. All share the demo password defined in `prisma/seed-data.ts` (`DEMO_PASSWORD`).

### 5. Run the app

```bash
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000) and sign in with `SEED_OWNER_EMAIL` / `SEED_OWNER_PASSWORD`.

**Testing on a phone:** same Wi-Fi, open `http://<computer-IP>:3000` (e.g. `http://192.168.100.7:3000`; find the IP with `ipconfig` on Windows or `ipconfig getifaddr en0` on macOS). `pnpm dev` listens on every network interface (`-H 0.0.0.0`; Next.js prints `Network: http://0.0.0.0:3000`, use the computer's IP instead), and sign-in redirects are relative, so the phone stays on that address. The first time, allow Node.js through the Windows firewall for **private** networks. Don't set `AUTH_URL` for local development: it would pin redirects to one host.

## Production (OVH)

**Hosting will be on OVH** (client decision, Dec 2026). The deployment guide will be rewritten once the OVH plan type is known (see [PLAN 11.1b](docs/PLAN.md)). Until then, [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) still describes the earlier Vercel + Neon preparation, which is not a decision any more. What does not depend on the host:

- Build with `pnpm build:production` = `prisma generate && prisma migrate deploy && next build`, on Node 22 (`engines`). `AUTH_SECRET` and `PASSWORD_VAULT_KEY` must be new random values in production.
- `pnpm db:seed:production` creates only the Settings row and the Owner (who must change the password at first sign-in); it refuses to run with `SEED_DEMO`.

Earlier Vercel + Neon preparation (kept in the code, unused for now):

- **Neon** PostgreSQL in AWS Europe (Frankfurt); Vercel functions in **`fra1`** (set in [`vercel.json`](vercel.json)), the closest regions to Ghana.
- `DATABASE_URL` → Neon **pooled** string (host contains `-pooler`), used at runtime; `DIRECT_URL` → Neon **direct** string, used by migrations; `AUTH_SECRET` → a new random value.
- Uploaded logo and product photos go to a **private Vercel Blob** store when `BLOB_READ_WRITE_TOKEN` is set (local disk otherwise), and are still served only through the app's own `/files/…` routes.

## Scripts

| Command                   | Does                                                                |
| ------------------------- | ------------------------------------------------------------------- |
| `pnpm dev`                | Start the dev server                                                |
| `pnpm build`              | Production build                                                    |
| `pnpm build:production`   | Production build: `prisma generate`, `prisma migrate deploy`, build |
| `pnpm start`              | Run the production build                                            |
| `pnpm lint`               | ESLint                                                              |
| `pnpm typecheck`          | TypeScript type check (`tsc --noEmit`)                              |
| `pnpm test`               | Unit tests (Vitest)                                                 |
| `pnpm test:integration`   | Integration tests against `TEST_DATABASE_URL` (migrates it first)   |
| `pnpm test:e2e`           | End-to-end tests (Playwright) at 360px and 1280px — see below       |
| `pnpm db:migrate`         | Create/apply Prisma migrations (development)                        |
| `pnpm db:seed`            | Seed the database                                                   |
| `pnpm db:seed:production` | Production seed: Settings + Owner only (docs/DEPLOYMENT.md §7)      |
| `pnpm db:generate`        | Regenerate the Prisma Client                                        |
| `pnpm db:studio`          | Browse the database in Prisma Studio                                |
| `pnpm format`             | Format all files with Prettier                                      |
| `pnpm format:check`       | Check formatting without writing                                    |

## End-to-end tests

`pnpm test:e2e` builds the app into `.next-e2e` (separate from `pnpm dev`), starts it on port 3100 against **`TEST_DATABASE_URL`** (never the dev database), creates throwaway `@test.local` users and runs every test at 360px and 1280px. First time only, install the browser: `pnpm exec playwright install chromium`. Set `E2E_SCREENSHOT_DIR` to choose where screenshots go (default `test-results/screenshots`).

**Midnight-safe:** tests that use "today" run in a business time zone where it is around midday when the run starts ([`tests/support/business-clock.ts`](tests/support/business-clock.ts)), so they can't fail around midnight (UTC or business time). Playwright writes that zone to the Settings row and uses it for the browsers; set `E2E_TIME_ZONE` to pin one. Integration tests that use the real clock do the same per file (`tests/integration/business-zone.ts`); tests with a fixed date keep Africa/Accra.

## Performance check

Times every heavy page of a production build against a large dataset (~50,000 sale lines over two years). It uses the **test** database, which it wipes first; the next `pnpm test:integration` / `pnpm test:e2e` rebuilds it. Results and targets: [docs/SECURITY_REVIEW.md](docs/SECURITY_REVIEW.md) §11.

```bash
pnpm perf:seed     # fill joy_palma_test with the large dataset
pnpm perf:build    # production build into .next-e2e (never .next)
pnpm perf:start    # serve it on port 3100 against the test database (leave running)
pnpm perf:check    # in another terminal: cold + 5 warm fetches per page, fails at 3 s
```

## Continuous integration

GitHub Actions ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs on every push and pull request using Node 22: install → lint → typecheck → unit tests, plus a second job that runs the integration tests against a throwaway PostgreSQL 17 service. Keep it green before merging.

## Conventions

- Money is stored as integers in **pesewas** (₵1.00 = 100). Never use floats for money.
- Every mutation is a Server Action: session → `requirePermission()` → Zod → `prisma.$transaction` → audit log → `revalidatePath`.
- Nothing is hard-deleted: sales are voided, products archived, users deactivated.
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org) (`feat:`, `fix:`, `chore:`, `docs:`, `test:`).

See [docs/PLAN.md](docs/PLAN.md) for the full conventions and folder structure.

## Status

Phases 0–10 done (the full app, tests, security and performance review); then simplified to the client's decisions (Dec 2026: selling price only, one Stock page, owner-managed accounts, Cash/MoMo only, global search). Deployment: hosting on OVH, guide to be rewritten once the plan type is known — see the [Build Plan](docs/PLAN.md).
