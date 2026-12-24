<div align="center">

<img src="docs/screenshots/hero.png" alt="Reimbo" width="100%" />

# Reimbo

**Car expenses and company claims in one place. Self-hosted, free to run, works on any phone.**

![React](https://img.shields.io/badge/React-19-20232a?logo=react&logoColor=61dafb)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-20232a?logo=typescript&logoColor=3178c6)
![Vite](https://img.shields.io/badge/Vite-8-20232a?logo=vite&logoColor=ffd62e)
![Hono](https://img.shields.io/badge/Hono-API-20232a?logo=hono&logoColor=ff5b11)
![Cloudflare](https://img.shields.io/badge/Cloudflare-Workers%20%2B%20D1%20%2B%20R2-20232a?logo=cloudflare&logoColor=f38020)
![PWA](https://img.shields.io/badge/PWA-offline%20ready-20232a?logo=pwa&logoColor=5a0fc8)

</div>

Reimbo is a mobile-first web app for tracking what a car costs and claiming back what you paid for it. Snap a receipt at the pump or the workshop, and at the end of the month turn the unclaimed items into a clean PDF claim with every receipt attached.

It was built for a company car paid for in a mix of ways (own pocket, company card, sometimes both in one month), so every payment method knows whether it should be claimed, and nothing is reimbursed twice.

## Features

- **Fast capture.** Amount, payment method, category, vendor, date and odometer, with several receipt photos or PDFs per expense. Photos are resized on the phone before upload.
- **Works offline.** No signal in the car park? The expense and its photos are saved on the phone and upload by themselves when you are back online.
- **Claimable or not.** Each payment method is marked claimable (you paid) or not (company card). Company-card spend is listed in the report but kept out of the reimbursable total.
- **Claims with a paper trail.** Build a claim from unclaimed items, edit a draft, and track it through draft, submitted and reimbursed. Submitted items are locked.
- **A report your finance team will accept.** PDF with an items table, totals and a numbered receipt appendix. PDF receipts are merged in page by page as real, searchable pages. CSV and a ZIP of receipts too.
- **Search and summary.** Search by vendor, note, category or amount. Spend by category and month, and running cost per km from odometer readings.
- **Service roadmap.** Pick your car model and get the manufacturer's recommended services, each with its source. Reimbo learns how much you drive, predicts when each item is due, and groups them into workshop visits.
- **Reads your receipts.** Scan service receipts already uploaded, photos or PDFs, and Reimbo suggests what was done and at what mileage. You confirm before anything is logged. Runs on Cloudflare Workers AI in your own account, inside the free allowance.
- **Reminders before it is late.** By km or time, whichever comes first: a banner in the app and optional emails at 30 days, 7 days and when overdue.
- **Locked down.** Rate-limited sign-in, TOTP two-factor with backup codes, change password in the app, and reset by email that still needs the 2FA code.
- **Backed up.** Weekly snapshot to storage (newest 8 kept), one-tap ZIP of everything, and a restore script.
- **Installable.** Add to the home screen on iOS or Android, with light and dark themes. Several cars, each with its own history.

## Screenshots

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/light-add.png" width="230" /><br /><sub><b>Add expense</b><br />camera, photos or PDF</sub></td>
    <td align="center"><img src="docs/screenshots/light-expenses.png" width="230" /><br /><sub><b>Expenses</b><br />to claim, missing receipts</sub></td>
    <td align="center"><img src="docs/screenshots/light-claim-detail.png" width="230" /><br /><sub><b>Claim</b><br />numbered receipts, PDF export</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/light-summary.png" width="230" /><br /><sub><b>Summary</b><br />by category, month and per km</sub></td>
    <td align="center"><img src="docs/screenshots/light-service.png" width="230" /><br /><sub><b>Service</b><br />roadmap and predicted visits</sub></td>
    <td align="center"><img src="docs/screenshots/dark-expenses.png" width="230" /><br /><sub><b>Dark mode</b><br />follows the phone</sub></td>
  </tr>
</table>

<sub>Screenshots use demo data.</sub>

## How it works

```
Phone (React PWA)  ──/api──▶  Cloudflare Worker (Hono)  ──▶  D1 (SQLite)
   │  IndexedDB offline queue          │                  └──▶  R2 (receipts, backups)
   └─ PDF / CSV / ZIP built here       └── cron: weekly backup, daily reminder ──▶ Resend (optional)
```

- **One Worker does everything.** It serves the app shell straight from the edge and runs code only for `/api/*`.
- **Your own Cloudflare account.** Each copy has its own database, storage, URL and password. There is no central server.
- **Documents are built in the browser.** jsPDF draws the report, pdf-lib merges PDF receipts in, fflate zips. The server never renders anything, so it stays small and free.
- **Money is integer cents.** No floating point anywhere in totals. Dates are plain `YYYY-MM-DD`.
- **Offline queue.** Expenses saved offline sit in IndexedDB. After the first upload the server's id is stored, so a retry never creates a duplicate.
- **Auth without a library.** Password (PBKDF2 once changed), HMAC-signed cookies and RFC 6238 TOTP, all on Web Crypto. Changing the password signs out every device.

More detail in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Tech stack

| Area | Choice |
| --- | --- |
| UI | React 19, TypeScript, hand-written CSS with design tokens, Bricolage Grotesque and IBM Plex |
| Build | Vite 8, service worker for the installable offline shell |
| API | Hono on Cloudflare Workers |
| Data | Cloudflare D1 (SQLite) with versioned migrations, R2 for receipts and backups |
| Documents | jsPDF, pdf-lib and fflate, all in the browser |
| AI | Cloudflare Workers AI (Mistral Small 3.1) for reading receipts (optional) |
| Email | Resend (optional) |

## Deploy your own copy

This repo is the code only. You run your own copy on your own free Cloudflare account, so nothing is shared with the author and nobody else pays for your usage. About 15 minutes.

**Step 1. Get the code.** Click **Use this template** (or **Fork**) at the top of this page, then clone your copy and install:

```bash
git clone https://github.com/<your-username>/reimbo.git
cd reimbo
npm install
```

**Step 2. Connect Cloudflare.** Sign up free at [cloudflare.com](https://dash.cloudflare.com/sign-up), enable **R2** once in the dashboard, then run `npx wrangler login`.

**Step 3. Create your database and storage.**

```bash
npx wrangler d1 create reimbo                    # note the database_id it prints
cp wrangler.jsonc wrangler.local.jsonc           # paste that id into wrangler.local.jsonc
npx wrangler r2 bucket create reimbo-receipts
npm run db:remote                                # creates the tables
```

`wrangler.local.jsonc` is git-ignored, so your IDs never reach GitHub.

**Step 4. Deploy and set your password.**

```bash
npm run deploy                                   # prints https://reimbo.<your-subdomain>.workers.dev
npm run secret -- SESSION_SECRET                 # a long random string
npm run secret -- APP_PASSWORD                   # your sign-in password
```

**Step 5. Use it.** Open your link, sign in, add your car and payment methods in **Setup**, turn on two-factor, and add the app to your home screen.

The full guide covers Windows commands, email reminders, custom domains, updating, backups and troubleshooting: **[docs/DEPLOY.md](docs/DEPLOY.md)**.

### Run it locally

**Prerequisites:** Node 20+.

```bash
cp .dev.vars.example .dev.vars     # local-only password and secret
npm run db:local
npm run dev:api                    # API on http://localhost:8787
npm run dev:web                    # app on http://localhost:5173
node scripts/seed-demo.mjs         # optional demo data
```

### Scripts

| Command | What it does |
| --- | --- |
| `npm run dev:web` / `dev:api` | Start the app and the local API |
| `npm run build` | Type-check the app and the Worker, then build |
| `npm run deploy` | Build and deploy with your `wrangler.local.jsonc` |
| `npm run db:remote` | Apply new migrations to your deployed database |
| `npm run secret -- NAME` | Set a Worker secret |
| `npm test` | Check the service prediction and schedule library |
| `npm run check:public` | Scan for keys, emails, real URLs and your own IDs before publishing |

## Project structure

```
src/
├─ App.tsx            shell, tabs, sync triggers, toasts
├─ AddExpense.tsx     quick add, offline fallback
├─ ExpenseForm.tsx    amount, method, category, receipts (camera, photos, PDF)
├─ ExpenseList.tsx    list, filters, search, edit
├─ Summary.tsx        spend by category and month, cost per km
├─ Claims.tsx         build, edit items, status, exports
├─ pdf.ts             PDF report with receipt appendix, CSV, ZIP
├─ offline.ts         IndexedDB queue and sync
├─ Service.tsx        odometer, predicted visits, reminders, service log
├─ Roadmap.tsx        pick a car model and review its schedule
├─ Scan.tsx           read receipts, review, add to the service log
├─ Settings.tsx       cars, payment methods, 2FA, password, backup
└─ styles.css         design tokens, light and dark themes
worker/
├─ index.ts           auth, cars, payment methods, expenses, receipts, cron entry
├─ claims.ts          claims lifecycle and items
├─ service.ts         reminders, odometer, roadmap
├─ predict.ts         usage rate, due dates, visit planning (pure)
├─ schedules.ts       service schedules per car model, with sources
├─ scan.ts            receipt reading with Workers AI, daily limit
├─ receipt.ts         turns receipt text into service items (pure)
├─ twofa.ts           TOTP and backup codes
├─ password.ts        change and reset by email
├─ backup.ts          dumps and weekly snapshot
└─ reminders.ts       daily reminder email
migrations/           D1 schema, applied in order
scripts/
├─ wrangler.mjs       runs wrangler with your local config
├─ check-public.mjs   pre-publish scan for secrets
└─ restore.mjs        rebuild a database from a backup
```

## Security notes

- One user per copy. The password and 2FA protect everything, including receipt files.
- Secrets live in Cloudflare as Worker secrets. Never commit `.dev.vars` or `wrangler.local.jsonc`; both are in `.gitignore`.
- Run `npm run check:public` before pushing a public fork.
- See [SECURITY.md](SECURITY.md) for the full model and how to report a problem.

## Roadmap

- More car models in the service library (now: Toyota Prius C, Proton X70 1.8), and an optional AI lookup for the rest
- Fuel economy (litres, price per litre, km/L)
- Currency and time zone as settings (currently RM and UTC+8, see [Customising](docs/DEPLOY.md#customising-for-your-country))
- Automated tests in CI

---

<sub>Released under the [MIT License](LICENSE). Built with React, Hono and Cloudflare.</sub>
