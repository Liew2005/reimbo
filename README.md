<div align="center">

<img src="public/icon.svg" width="84" alt="Reimbo icon">

# Reimbo

**Self-hosted car expense tracker and claim report builder.**
Snap receipts, log every ringgit, and turn a month of spending into a clean PDF claim with every receipt attached.

[![License: MIT](https://img.shields.io/badge/license-MIT-14532d.svg)](LICENSE)
![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers%20·%20D1%20·%20R2-F38020?logo=cloudflare&logoColor=white)
![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![PWA](https://img.shields.io/badge/PWA-offline%20ready-5A0FC8?logo=pwa&logoColor=white)

[Features](#features) · [Deploy your own](#deploy-your-own) · [Architecture](#architecture) · [Local development](#local-development) · [Security](SECURITY.md)

</div>

---

## Why

Company car costs (servicing, parts, add-ons, fuel, tolls) get paid in a mix of ways: your own pocket, a company card, sometimes both in one month. Claiming back the right ones means digging through receipts and spreadsheets. Reimbo keeps everything in one place and produces the paperwork.

It runs on **your own Cloudflare account** inside the free tier. No servers to maintain, no subscription, and your data never leaves your account.

## Screenshots

<sub>Fictional demo data. Light and dark themes follow the phone setting.</sub>

| Expenses | Summary | Claim and receipts | Service |
| --- | --- | --- | --- |
| <img src="docs/screenshots/light-expenses.png" width="200" alt="Expenses list"> | <img src="docs/screenshots/light-summary.png" width="200" alt="Spending summary"> | <img src="docs/screenshots/light-claim-detail.png" width="200" alt="Claim with receipts"> | <img src="docs/screenshots/light-service.png" width="200" alt="Service reminders"> |
| <img src="docs/screenshots/dark-expenses.png" width="200" alt="Expenses list, dark"> | <img src="docs/screenshots/dark-summary.png" width="200" alt="Spending summary, dark"> | <img src="docs/screenshots/dark-claim-detail.png" width="200" alt="Claim with receipts, dark"> | <img src="docs/screenshots/dark-service.png" width="200" alt="Service reminders, dark"> |

<img src="docs/screenshots/desktop-expenses.png" width="720" alt="Desktop expenses view">

## Features

**Capture**
- Add an expense in seconds from the phone, with several receipt photos or PDFs per expense.
- Photos are resized on the device before upload: fast on mobile data and small in storage.
- **Works offline:** expenses saved with no signal (photos included) upload automatically when you're back online.

**Claims**
- Payment methods are *claimable* (you paid) or not (company card). Company-card spend is listed but kept out of the reimbursable total.
- Build a claim from unclaimed items, edit a draft's items, then track it through draft → submitted → reimbursed. Submitted items are locked.
- **PDF report** with an items table, totals and a numbered receipt appendix. PDF receipts are merged in page by page as real, searchable pages. Also exports CSV and a ZIP of receipts.

**Insight**
- Search by vendor, note, category or amount.
- Spend by category and month, plus running cost per km from odometer readings.
- Service reminders by km or date, with an in-app banner and an optional daily email.

**Platform**
- Installable PWA for Android, iOS and desktop, with light and dark themes.
- Multiple cars, each with its own expenses and service history.
- Rate-limited sign-in, TOTP two-factor with backup codes, password change and email reset (still gated by 2FA).
- Weekly automatic backup to R2 (newest 8 kept), one-tap ZIP export, and a restore script.

## Deploy your own

Each deployment is a private, single-user copy with its own database, storage, URL and password.

**You need:** Node.js 20+, a free Cloudflare account with R2 enabled. About 15 minutes.

```bash
git clone https://github.com/<your-github-username>/reimbo.git && cd reimbo
npm install
npx wrangler login

npx wrangler d1 create reimbo                 # copy the database_id it prints
cp wrangler.jsonc wrangler.local.jsonc        # then paste the id into wrangler.local.jsonc
npx wrangler r2 bucket create reimbo-receipts

npm run db:remote                             # create the tables
npm run deploy                                # prints https://reimbo.<your-subdomain>.workers.dev
npm run secret -- SESSION_SECRET              # a long random string
npm run secret -- APP_PASSWORD                # your sign-in password
```

Open the URL, sign in, add your car and payment methods in **Setup**, turn on two-factor, and add the app to your home screen.

📖 **Full step-by-step guide, with email reminders, custom domains, updates, backups and troubleshooting: [docs/DEPLOY.md](docs/DEPLOY.md)**

> Your IDs live in `wrangler.local.jsonc` and your secrets in Cloudflare, never in git. `npm run check:public` scans for leaks before you push to a public fork.

## Architecture

```mermaid
flowchart LR
  subgraph Phone["Phone / browser (PWA)"]
    UI["React app"]
    IDB[("IndexedDB<br/>offline queue")]
    PDF["jsPDF + pdf-lib<br/>report builder"]
  end
  subgraph CF["Your Cloudflare account"]
    W["Worker<br/>Hono API + static assets"]
    D1[("D1<br/>SQLite")]
    R2[("R2<br/>receipts, backups")]
    Cron["Cron triggers"]
  end
  Resend["Resend<br/>(optional email)"]

  UI -- "/api" --> W
  UI <--> IDB
  UI --> PDF
  W --> D1
  W --> R2
  Cron --> W
  W -.-> Resend
```

- **One Worker** serves the app shell from the edge and handles `/api/*`. Static requests never run code.
- **Documents are built in the browser** (PDF, CSV, ZIP), so the server stays tiny and free.
- **Money is integer cents**; dates are `YYYY-MM-DD`.
- **Auth** is a shared password plus TOTP on Web Crypto, with HMAC-signed cookies. No auth dependency.

More detail: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Tech stack

| Layer | Choice |
| --- | --- |
| Frontend | React 19, TypeScript, Vite, hand-written CSS with design tokens |
| API | [Hono](https://hono.dev) on Cloudflare Workers |
| Database | Cloudflare D1 (SQLite) with versioned migrations |
| Storage | Cloudflare R2 |
| Documents | jsPDF, pdf-lib, fflate (all client-side) |
| Email | Resend (optional) |
| Auth | PBKDF2, HMAC cookies, RFC 6238 TOTP, written against Web Crypto |

## Local development

```bash
cp .dev.vars.example .dev.vars
npm run db:local
npm run dev:api        # API on :8787
npm run dev:web        # app on :5173, proxies /api
node scripts/seed-demo.mjs   # optional fictional data
```

| Script | What it does |
| --- | --- |
| `npm run build` | Type-check app and Worker, then build |
| `npm run deploy` | Build and deploy using `wrangler.local.jsonc` |
| `npm run db:remote` | Apply new migrations to your deployed database |
| `npm run secret -- NAME` | Set a Worker secret |
| `npm run check:public` | Fail if keys, emails, real URLs or your IDs would be published |

## Project layout

```
src/          React app: screens, offline queue, PDF builder
worker/       Hono API: auth, expenses, claims, service, 2FA, backup, reminders
migrations/   D1 schema, applied in order
scripts/      wrangler wrapper, leak check, restore, demo seed, screenshots, test scripts
public/       manifest, service worker, icons
docs/         deploy guide, architecture notes, screenshots
```

## Roadmap

See [PLAN.md](PLAN.md). Ideas include fuel economy tracking (km/L), automated tests in CI, and optional multi-user accounts.

## Contributing

Issues and pull requests are welcome. Please run `npm run build` and `npm run check:public` before opening a PR.

## License

[MIT](LICENSE) © Liew Yu Yuan
