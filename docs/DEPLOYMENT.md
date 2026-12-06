# Deployment Guide — Vercel + Neon

> **On hold (Dec 2026):** the client decided to host on **OVH**. This guide describes the earlier Vercel + Neon preparation and is **not** the deployment plan any more. It will be rewritten once the OVH plan type is known (see [PLAN 11.1b](./PLAN.md)). Two things here have since changed: there is a new production variable, `PASSWORD_VAULT_KEY` (see `.env.example`), and staff no longer change their password at first sign-in (only the Owner from the production seed does).

**Product:** Joy Palma Imports — Inventory & Sales Intelligence System
**For:** the person putting the app online for the first time. No previous Vercel or Neon experience needed.
**Time:** about 45 minutes.

The app runs on **Vercel** (the website and its server code), stores its data in **Neon** (a PostgreSQL database), and keeps uploaded pictures (the logo, product photos) in **Vercel Blob**. Everything is already configured in the code. You only create the accounts, copy a few values between them, and click Deploy.

> Screens change from time to time. If a button has a slightly different name, look for the closest match. The steps stay the same.

---

## Contents

1. [Before you start](#1-before-you-start)
2. [Create the database (Neon)](#2-create-the-database-neon)
3. [Create the Vercel project](#3-create-the-vercel-project)
4. [Add file storage (Vercel Blob)](#4-add-file-storage-vercel-blob)
5. [Set the environment variables](#5-set-the-environment-variables)
6. [First deploy](#6-first-deploy)
7. [Create the Owner account (production seed, once)](#7-create-the-owner-account-production-seed-once)
8. [Sign in as the Owner and change the password](#8-sign-in-as-the-owner-and-change-the-password)
9. [Custom domain (optional)](#9-custom-domain-optional)
10. [Backups and restoring](#10-backups-and-restoring)
11. [Deploying updates](#11-deploying-updates)
12. [Making the GitHub repository private](#12-making-the-github-repository-private)
13. [Go-live checklist](#13-go-live-checklist)
- [Reference: every environment variable](#reference-every-environment-variable)
- [Reference: how production is set up in the code](#reference-how-production-is-set-up-in-the-code)
- [Troubleshooting](#troubleshooting)

---

## 1. Before you start

You need:

- The **GitHub account** that owns the repository `DavidSapa77/joy-palma-imports`.
- A computer with this project set up (see the [README](../README.md#local-setup)). You need it once, in step 7, to create the Owner account. It needs Node.js 22 and `pnpm install` done.
- An email address and a temporary password for the **Owner** (the business owner's own account). The password must be at least 10 characters. The owner replaces it at first sign-in.

Keep a private note (for example in a password manager) as you go. You will copy the two Neon connection strings and an `AUTH_SECRET` value. **Never paste them into GitHub, chat or email.** The repository is public.

**Regions.** Ghana is closest to Western Europe. The database is created in **AWS Europe (Frankfurt)**, and the app's server code runs in Vercel's Frankfurt region **`fra1`**. The second part is already set in [`vercel.json`](../vercel.json). Keeping both in the same city keeps every page fast, because each page makes several database queries.

---

## 2. Create the database (Neon)

1. Go to **https://neon.com** and click **Sign up**. The simplest option is **Continue with GitHub**, using the same GitHub account. The Free plan is enough to start.
2. In the Neon Console, click **New Project**.
3. Fill in the form:
   - **Project name:** `joy-palma-imports`
   - **Postgres version:** **17**, under the **Postgres database** section; expand it if needed. Development uses 17 too.
   - **Region:** choose **AWS Europe (Frankfurt)**. The label is `aws-eu-central-1` in some places. **The region can't be changed later**, so double-check it.
4. Click **Create project**. You land on the project's **Overview** page. Neon has created a database (usually called `neondb`) on a branch called `production`.
5. Copy the two connection strings:
   1. Click **Connect** (top of the project page). A window **Connect to your branch** opens.
   2. Leave **Branch**, **Compute**, **Database** and **Role** as they are.
   3. With **Connection pooling** switched **on**, the default, copy the connection string. The host contains **`-pooler`**. Save it in your note as **`DATABASE_URL` (pooled)**.
   4. Switch **Connection pooling** **off** and copy the string again. The host no longer contains `-pooler`. Save it as **`DIRECT_URL` (direct)**.

   They look like this (yours have a real user, password and host):

   ```
   DATABASE_URL  postgresql://neondb_owner:AbC123@ep-cool-name-a1b2c3d4-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require
   DIRECT_URL    postgresql://neondb_owner:AbC123@ep-cool-name-a1b2c3d4.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require
   ```

6. Add two settings to the end of each string, after what is already there:
   - to **`DATABASE_URL`** add **`&pgbouncer=true&connect_timeout=15`**
   - to **`DIRECT_URL`** add **`&connect_timeout=15`**

   Why: `pgbouncer=true` tells Prisma (the app's database library) that it is talking to Neon's connection pooler. `connect_timeout=15` gives a sleeping database time to wake up. On the Free plan Neon pauses the database after 5 minutes without use, and the first request afterwards waits a moment while it starts.

**Why two strings?** The app's pages use the **pooled** one, which lets many short-lived server functions share a few database connections. Database updates (migrations) need a **direct** connection, so the build uses `DIRECT_URL`.

---

## 3. Create the Vercel project

1. Go to **https://vercel.com** and click **Sign Up**. Choose **Continue with GitHub** with the GitHub account that owns the repository. The **Hobby** (free) plan works while you try it out. For a business, Vercel's terms require the paid **Pro** plan; see the checklist in §13.
2. In the Vercel dashboard click **Add New…** → **Project** (or **New Project**).
3. Under **Import Git Repository**, find **joy-palma-imports** and click **Import**.
   - Not in the list? Click **Adjust GitHub App Permissions** (or **Configure GitHub App**). On GitHub, under **Repository access**, choose **Only select repositories**, pick `joy-palma-imports`, and click **Save**. Go back to Vercel.
4. On the **Configure Project** screen:
   - **Project Name:** `joy-palma-imports`. The first address will be `joy-palma-imports.vercel.app`, or similar if it's taken.
   - **Framework Preset:** **Next.js**, detected automatically.
   - **Root Directory:** leave as `./`.
   - **Build and Output Settings:** **leave everything as it is.** The repository's [`vercel.json`](../vercel.json) already sets the install command, the build command (`pnpm build:production`) and the region.
   - **Environment Variables:** skip for now. Step 5 adds them all in one place.
5. Click **Deploy**. **This first build is expected to fail**, with an error about `DIRECT_URL` or `DATABASE_URL`, because the database settings aren't added yet. That's fine: Vercel has now created the project. Click **Continue to Dashboard** (or open the project from the Vercel dashboard) and go on to step 4.

---

## 4. Add file storage (Vercel Blob)

Uploaded pictures can't be saved on Vercel's own disk. It is read-only, and every server instance has its own copy. The app saves them in a **private** Vercel Blob store instead.

1. Open the project in Vercel and click the **Storage** tab.
2. Click **Create Storage** (or **Create Database**) → choose **Blob** → **Continue**.
3. Fill in the form:
   - **Name:** `joy-palma-uploads`
   - **Access:** choose **Private**. Important: this can't be changed later. A private store means a picture can't be downloaded without the app's key, even if someone learned its address.
   - **Region:** **Frankfurt (fra1)** if it is offered.
4. Click **Create**.
5. Connect it to the project. Vercel asks right away, or open the store's **Projects** tab → **Connect to Project**:
   - **Project:** `joy-palma-imports`
   - **Environments:** tick **Production**. Ticking Preview and Development too is fine.
   - Tick **Add a read-write token env var to this connection**, so the project gets a `BLOB_READ_WRITE_TOKEN` variable.
   - Click **Connect**.

That's all. Vercel adds the storage variables to the project itself. The app switches to Blob storage automatically when it sees them.

---

## 5. Set the environment variables

Environment variables are the settings the app reads when it runs. Secrets live only here, never in the code.

1. Make the auth secret. It is a long random value that protects sign-in sessions. On your computer, run one of these:
   - Git Bash / macOS / Linux: `openssl rand -base64 32`
   - Any system with Node.js: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`

   Copy the output into your note as **`AUTH_SECRET`**.

   Run the same command a second time and copy that output as **`PASSWORD_VAULT_KEY`**. It encrypts the copies of staff passwords the Owner can look at (Admin → Users → **Show password**). It must be a new value for production, never the one in your `.env`.
2. In Vercel, open the project → **Settings** → **Environment Variables**.
3. Add these four, one at a time. Type the **Key**, paste the **Value**, set the **Environments**, click **Save**.

   | Key | Value | Environments |
   |---|---|---|
   | `DATABASE_URL` | the **pooled** string from step 2 (with `&pgbouncer=true&connect_timeout=15`) | **Production only** |
   | `DIRECT_URL` | the **direct** string from step 2 (with `&connect_timeout=15`) | **Production only** |
   | `AUTH_SECRET` | the value from 5.1 | **Production only** |
   | `PASSWORD_VAULT_KEY` | the second value from 5.1 | **Production only** |

   Mark all four as **Sensitive** (or **Secret**) if Vercel offers it. Their values are then hidden after saving.

   **Why "Production only":** every build runs the database migrations. If a test (Preview) build of some other branch could reach the real database, it could change it. Without these variables, a Preview build stops early instead. Deploy to production only from `main` (§11).
4. Check the list. You should see `DATABASE_URL`, `DIRECT_URL`, `AUTH_SECRET`, `PASSWORD_VAULT_KEY`, and the Blob ones added in step 4 (`BLOB_READ_WRITE_TOKEN`, often also `BLOB_STORE_ID`).
5. **Do not add** any of these. They are for development and testing only, or are dangerous in production: `SEED_DEMO`, `SEED_OWNER_PASSWORD`, `SEED_OWNER_EMAIL`, `SEED_OWNER_NAME`, `SHADOW_DATABASE_URL`, `TEST_DATABASE_URL`, `UPLOAD_DIR`, `NEXT_DIST_DIR`, `AUTH_RECHECK_MS`, `E2E_*`, `AUTH_URL`. The [reference table](#reference-every-environment-variable) explains each one.

---

## 6. First deploy

1. Go to the project's **Deployments** tab.
   - If there is no deployment yet, go back to the project's **Overview** and use **Deploy**. Or push any commit to `main`.
   - If there is a failed one, click the **⋯** (three dots) next to it → **Redeploy** → **Redeploy**.
2. Click the deployment to watch the **Build Logs**. The build does three things in order:
   1. `prisma generate` prepares the database library.
   2. `prisma migrate deploy` **creates all the tables** in Neon. The first time, it lists every migration it applies. Later builds say "No pending migrations".
   3. `next build` builds the app.
3. After 2–4 minutes the status turns **Ready**. Click **Visit** (or the `….vercel.app` address). You should see the **Sign in** page. Nobody can sign in yet: there are no accounts. That's the next step.

---

## 7. Create the Owner account (production seed, once)

The production seed creates **only** two things: the business **Settings** row and the **Owner** account. It never creates demo users, products or sales, and it refuses to run if `SEED_DEMO` is set to anything but `false`.

On your computer, in the project folder:

1. Create a file named **`.env.production-seed`** in the project's top folder. It is git-ignored like every `.env*` file, so it is never uploaded. Put this in it:

   ```
   DIRECT_URL="paste the DIRECT string from step 2 here"
   SEED_OWNER_EMAIL="owner@example.com"
   SEED_OWNER_PASSWORD="a-temporary-password-of-10+-characters"
   SEED_OWNER_NAME="Joy Palma"
   ```

   Use the owner's real email: it is their sign-in name.

2. Run:

   ```bash
   pnpm db:seed:production
   ```

   You should see:

   ```
   • Settings read from .env.production-seed
   • Database: ep-cool-name-a1b2c3d4.eu-central-1.aws.neon.tech / neondb
   ✓ Settings ready
   ✓ Owner account created (a new password must be chosen at first sign-in)
   ✓ Done. 1 user account in this database.
   ```

   Check that the **Database** line shows your Neon host, not `localhost`.
3. **Delete `.env.production-seed`.** It contains the database password. If you need it again, recreate it.

Running the seed a second time is safe. An existing Owner keeps their password and is only made sure to be an active Owner. Settings the owner changed in the app are never overwritten.

> If it says *"The database has no tables yet"*, the first deploy (step 6) hasn't finished successfully. Fix that first.

---

## 8. Sign in as the Owner and change the password

1. Open the app's address and sign in with `SEED_OWNER_EMAIL` and the temporary password.
2. The app goes straight to **Set a new password**. Choose a new password, at least 10 characters, that only the owner knows. The temporary one stops working.
3. Open **Admin → Settings** and fill in the business name, address, phone and logo. Check the time zone (default **Africa/Accra**) and currency (**GHS ₵**).
4. Upload the logo once to check that file storage works. It should appear in the sidebar and on the sign-in page.
5. **Create staff accounts:** **Admin → Users → Add user** (name, optional phone, role, email — suggested `<firstname>.joypalmaimports@gmail.com` — and a password you type or **Generate**). The sign-in details are shown once; give them to the person privately. They sign in with them straight away and can't change the password themselves (only the Owner can). There is no sign-up page: accounts only ever come from here.

---

## 9. Custom domain (optional)

For an address like `stock.joypalma.com` instead of `….vercel.app`:

1. You need a domain you control, bought from a registrar such as Namecheap or GoDaddy.
2. In Vercel: project → **Settings** → **Domains** → **Add** (or **Add Existing**). Type the domain, for example `stock.joypalma.com`, and confirm.
3. Vercel shows the DNS record to create at your registrar. Copy the **exact values Vercel shows**; they are specific to your project.
   - A **subdomain** like `stock.joypalma.com` needs a **CNAME** record.
   - The **bare domain** `joypalma.com` needs an **A** record. Vercel will also offer to add `www`.
4. In your registrar's DNS settings, add the record. DNS changes take from a few minutes up to 48 hours. Vercel's Domains page shows **Valid Configuration** when it works.
5. **HTTPS is automatic.** Vercel issues the certificate itself, and the app tells browsers to always use HTTPS (HSTS).

Nothing in the app needs changing for a new domain. Sign-in works on whatever address the app is opened from.

---

## 10. Backups and restoring

**How Neon backs up.** Neon keeps a continuous history of every change to the database. You can rewind the whole database to **any moment** inside the history window:

| Neon plan | How far back you can restore |
|---|---|
| Free | up to **6 hours** |
| Launch (paid) | up to **7 days** (default 1 day: raise it under **Settings → Postgres → History window**, then **Save**) |
| Scale (paid) | up to 30 days |

Paid plans also offer **snapshots**: saved copies of the database at one moment, kept until you delete them. Scheduled daily snapshots are paid-only.

**Recommendation for go-live:** the Free plan's 6 hours is short for a business. If a mistake is only noticed the next morning, it can't be undone. Use the **Launch** plan with a **7-day** history window, and turn on a daily snapshot schedule if your plan offers it. See also the weekly export below.

**To restore** (for example, wrong data was entered or something was deleted by mistake):

1. **Write down the time** just before the problem happened. Times in Neon are shown in your browser's time zone.
2. Neon Console → your project → select the **production** branch → **Backup & Restore**.
3. Choose **Restore from history** (tab **From history**), and pick the date and time from step 1.
4. Optional: use **Time Travel Assist** to look at the data at that moment before restoring.
5. Click **Next**, then **Restore** to confirm.

What happens: the whole database goes back to that moment. **Everything recorded after it is lost**, so note any sales made since then and re-enter them. Neon first saves the current state as a backup branch named `production_old_<time>`, so the restore itself can be undone. The connection strings don't change; the app reconnects by itself after a brief interruption.

**Extra safety (recommended weekly):** download a full copy you keep yourself. With PostgreSQL 17 installed on your computer (see the README), run:

```bash
pg_dump "<the DIRECT connection string>" --format=custom --file joy-palma-YYYY-MM-DD.dump
```

Store the file somewhere safe and private. It contains all business data.

---

## 11. Deploying updates

Every push to the **`main`** branch on GitHub deploys automatically:

1. A developer pushes to `main`, for example with `git push origin main`.
2. Vercel builds it: `prisma migrate deploy` applies any **new** database changes, then the app is built.
3. When the build is **Ready**, the new version goes live. If the build fails, the old version simply stays live and nothing breaks.

To **undo a bad release**: **Deployments** → find the last good one → **⋯** → **Promote to Production** (or **Instant Rollback**). Note that database changes already applied by a newer build are not undone this way. This project only adds to the database, so older versions keep working.

Changing an environment variable does **not** redeploy by itself. After changing one: **Deployments** → **⋯** on the latest → **Redeploy**.

Pushes to branches other than `main` create **Preview** builds. Because the database variables are Production-only (§5), those builds stop early and never touch the real data.

---

## 12. Making the GitHub repository private

Do this before handover, as the PLAN risks table recommends.

1. On GitHub: repository → **Settings** → **General** → scroll to **Danger Zone** → **Change repository visibility** → **Change to private** → confirm.
2. Vercel keeps deploying. Its GitHub App was given access to this repository in step 3, and that access doesn't depend on visibility. To double-check, open GitHub → your profile picture → **Settings** → **Applications** → **Installed GitHub Apps** → **Vercel** → **Configure**. `joy-palma-imports` should be listed under **Repository access**, or **All repositories** should be selected.
3. Push a small commit to `main` (or **Redeploy**) and check that the deployment builds.

Notes:

- On Vercel's **Hobby** plan, private repositories work only when they belong to a **personal** GitHub account like this one, not a GitHub organisation, and only commits by the account owner deploy. If more developers will push, or the repository moves to an organisation, use **Pro**.
- The CI badge in the README stops showing to the public; that's expected.

---

## 13. Go-live checklist

**Accounts and plans**
- [ ] Neon project in **AWS Europe (Frankfurt)**; plan chosen with a restore window you are comfortable with (recommended: Launch, 7 days).
- [ ] Vercel project imported from `DavidSapa77/joy-palma-imports`; **Pro** plan for business use (Hobby is for non-commercial use under Vercel's terms).
- [ ] Function region: project → **Settings** → **Functions** shows **Frankfurt (fra1)**.

**Configuration**
- [ ] `DATABASE_URL` (pooled, `-pooler`, `&pgbouncer=true&connect_timeout=15`), `DIRECT_URL` (direct) and `AUTH_SECRET` set for **Production** only.
- [ ] Private Blob store connected (`BLOB_READ_WRITE_TOKEN` present).
- [ ] None of `SEED_DEMO`, `SEED_OWNER_*`, `SHADOW_DATABASE_URL`, `TEST_DATABASE_URL`, `UPLOAD_DIR`, `AUTH_RECHECK_MS` in Vercel.
- [ ] Latest deployment **Ready**; build log shows the migrations applied.

**Accounts**
- [ ] Production seed run once; it printed your Neon host; `.env.production-seed` deleted.
- [ ] Owner signed in and set their own password.
- [ ] Settings filled in (business name, address, phone, logo, receipt footer, low-stock default, lead time).
- [ ] Staff accounts created with the right roles; each person signed in and chose a password.
- [ ] **No demo accounts**: Admin → Users shows only real people (no `@example.com`).

**Smoke test (as the Owner, on a phone and a laptop)**
- [ ] Create a product **with a photo**; the photo shows on the product page.
- [ ] Receive stock; quantity goes up.
- [ ] Record a sale; the receipt prints; stock goes down.
- [ ] Dashboard shows the sale; a report opens and exports CSV.
- [ ] Sign out; opening the address shows the sign-in page.
- [ ] Void the test sale (and archive the test product) so real figures start clean.

**Safety**
- [ ] Restore steps (§10) read; first weekly `pg_dump` saved.
- [ ] GitHub repository switched to **private** (§12) and a deploy still works.
- [ ] Custom domain (optional) shows **Valid Configuration**, and the site opens over `https://`.

---

## Reference: every environment variable

### Set in Vercel (Production)

| Variable | Required | What it is for |
|---|---|---|
| `DATABASE_URL` | yes | Neon **pooled** connection string (host contains `-pooler`), plus `&pgbouncer=true&connect_timeout=15`. Used by the running app for every query. |
| `DIRECT_URL` | yes | Neon **direct** connection string (no `-pooler`), plus `&connect_timeout=15`. Used by `prisma migrate deploy` during the build; migrations can't run through the pooler. |
| `AUTH_SECRET` | yes | Random secret (32 bytes, base64) that encrypts sign-in sessions. Changing it signs everyone out. Never reuse the development value. |
| `PASSWORD_VAULT_KEY` | recommended | Random key (32 bytes, base64) that encrypts the copies of **staff** passwords for Admin → Users → Show password (Owner passwords are never kept). Production must have its own value; never put it in the database, the repo or a chat. **Missing:** Show password is off with a clear message; everything else works. **Lost or changed:** stored copies can't be shown any more — the Owner resets each such password once to store it again. Sign-in never depends on it. |
| `BLOB_READ_WRITE_TOKEN` | yes | Added by Vercel when the **private** Blob store is connected with "read-write token" ticked (§4). Its presence makes the app store uploads in Vercel Blob instead of on disk. |
| `BLOB_STORE_ID` | automatic | Added by Vercel when the store is connected. On Vercel it is enough on its own, using Vercel's built-in sign-in token. If both are missing on Vercel, uploads fail with "File storage isn't set up". |
| `AUTH_TRUST_HOST` | **not needed** | The app already trusts the host it is opened on (`trustHost: true` in `src/lib/auth.config.ts`), which Auth.js requires behind Vercel's proxy. |
| `VERCEL`, `VERCEL_ENV`, `VERCEL_URL`, `VERCEL_OIDC_TOKEN` | automatic | Set by Vercel itself. Don't add or change them. |

### Only on your computer, for the production seed (`.env.production-seed`, §7)

| Variable | What it is for |
|---|---|
| `DIRECT_URL` | The production database, Neon direct string. |
| `SEED_OWNER_EMAIL` | The Owner's email, which is their sign-in. |
| `SEED_OWNER_PASSWORD` | A temporary password, at least 10 characters; must be changed at first sign-in. |
| `SEED_OWNER_NAME` | Optional display name (default "Joy Palma"). |

### Must NOT be set in production

| Variable | Why not |
|---|---|
| `SEED_DEMO` | Development only: makes `pnpm db:seed` create demo users with a shared, publicly known password. The production seed refuses to run if it is anything but `false`. |
| `SEED_OWNER_EMAIL` / `SEED_OWNER_PASSWORD` / `SEED_OWNER_NAME` in Vercel | Not used by the running app. A password stored in Vercel is a password that can leak. |
| `SHADOW_DATABASE_URL` | Scratch database for `prisma migrate dev`, which **wipes** it. Production only runs `migrate deploy`. |
| `TEST_DATABASE_URL` | Integration/E2E tests reset this database. |
| `UPLOAD_DIR`, `NEXT_DIST_DIR` | Local disk folders for development and tests. |
| `AUTH_RECHECK_MS` | Test-only speed-up of permission re-checks. |
| `E2E_*` | End-to-end test settings. |
| `AUTH_URL` | Not needed; it would pin sign-in redirects to one address and break the custom domain or the `.vercel.app` address. |

---

## Reference: how production is set up in the code

| What | Where | Notes |
|---|---|---|
| Build command | `vercel.json` → `pnpm build:production` = `prisma generate && prisma migrate deploy && next build` | Migrations are applied before the new version goes live. Local `pnpm build` stays a plain `next build`. |
| Install command | `vercel.json` → `pnpm install --frozen-lockfile` | Exactly the versions in `pnpm-lock.yaml`. `postinstall` runs `prisma generate`. |
| Node.js version | `package.json` → `"engines": { "node": "22.x" }` | Vercel uses the latest Node 22, matching `.nvmrc` and CI. |
| Function region | `vercel.json` → `"regions": ["fra1"]` | Frankfurt, next to the Neon database. Hobby allows one region; that's all we use. |
| Production seed | `pnpm db:seed:production` → `prisma/seed-production.ts` | Settings + Owner only; refuses with `SEED_DEMO`; reads `.env.production-seed`, never `.env`. |
| File storage | `src/server/uploads/storage.ts` | `local` driver (disk, development and tests) or `vercel-blob` (private store), chosen by `BLOB_READ_WRITE_TOKEN` (or `BLOB_STORE_ID` on Vercel). |
| Security headers | `next.config.ts`, `src/middleware.ts` | HSTS is sent only by the production build. |

**File storage: why a private store, served through our own routes.** Uploaded files are never linked directly. The database stores the app's own address (`/files/products/product-….jpg`, `/files/logo/logo-….png`), and the routes under `src/app/files/` fetch the file from storage and send it on:

- **Product photos** need a signed-in user with permission to view products. This is checked on every request, so a photo stops being visible the moment someone is deactivated, which a shareable link could not guarantee.
- The file's type is checked again by its content before it is served (PNG, JPEG or WebP only, `nosniff`), the same as on upload (≤ 1 MB, content-sniffed, SVG refused).
- The Blob store itself is **private**. Even if a storage address leaked, the file can't be downloaded without the store's token, which only the server has. File names are random (96 bits) and never reused.
- The cost is that each picture passes through the app's server once per browser. Pictures are small (≤ 1 MB) and the browser keeps them (`Cache-Control: private, max-age=1 year, immutable`), so that's a few requests per device.
- The **logo** route stays public by design: the logo shows on the sign-in page before anyone signs in. It holds nothing confidential.

**Nothing else writes to the disk at runtime.** Sessions are encrypted cookies; sign-in rate limits, audit log and every record live in the database. The cached business settings use Next.js's data cache, which Vercel stores for you. Uploads were the only files, and they now go to Blob.

---

## Troubleshooting

| Symptom | Likely cause / fix |
|---|---|
| Build fails at `prisma migrate deploy` with "Environment variable not found: DIRECT_URL" | The variable is missing or not ticked for **Production** (§5). A **Preview** build failing like this is expected. |
| Build fails with "P1001: Can't reach database server" | Wrong host or password in `DIRECT_URL`, or `connect_timeout` too short while Neon wakes up. Re-copy it from Neon's **Connect** window. |
| Site shows "Server error" on every page; logs mention `MissingSecret` | `AUTH_SECRET` is missing. Add it and **Redeploy**. |
| Uploading a logo or photo says "Something went wrong"; logs say "File storage isn't set up" | The Blob store isn't connected to the project for Production (§4). Connect it and **Redeploy**. |
| Pictures uploaded but don't show | Check the Blob store is **Private** and connected. If it was created **Public**, create a new private one and connect that. Access type can't be changed. |
| First page after a quiet period takes a few seconds | Neon's Free plan pauses the database after 5 minutes idle; the first request wakes it. Paid plans can turn that off. |
| `pnpm db:seed:production` says "Refusing to run: SEED_DEMO …" | Remove `SEED_DEMO` from `.env.production-seed` and from your terminal's environment. |
| Everyone is signed out | `AUTH_SECRET` was changed. Expected; just sign in again. |

Logs: Vercel project → **Logs** (runtime errors) or the deployment's **Build Logs**.
