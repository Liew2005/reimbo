# Deploy your own Reimbo

This guide sets up a private copy of Reimbo on **your own** Cloudflare account. Your copy has its own database, its own receipt storage, its own URL and its own password. Nothing is shared with anyone else's copy.

Time needed: about 15 minutes. Cost: free for personal use (see [Costs](#costs)).

- [What you need](#what-you-need)
- [1. Get the code](#1-get-the-code)
- [2. Install](#2-install)
- [3. Sign in to Cloudflare](#3-sign-in-to-cloudflare)
- [4. Create the database and your config](#4-create-the-database-and-your-config)
- [5. Create the receipt storage](#5-create-the-receipt-storage)
- [6. Set up the tables](#6-set-up-the-tables)
- [7. Deploy](#7-deploy)
- [8. Set your password and secret](#8-set-your-password-and-secret)
- [9. First sign-in](#9-first-sign-in)
- [Optional: email reminders and password reset](#optional-email-reminders-and-password-reset)
- [Optional: custom domain](#optional-custom-domain)
- [Updating](#updating)
- [Backups and restore](#backups-and-restore)
- [Local development](#local-development)
- [Customising for your country](#customising-for-your-country)
- [Troubleshooting](#troubleshooting)
- [Costs](#costs)

---

## What you need

| | |
| --- | --- |
| **Node.js 20 or newer** | [nodejs.org](https://nodejs.org). Check with `node -v`. |
| **Git** | [git-scm.com](https://git-scm.com). Or download the ZIP from GitHub. |
| **A Cloudflare account** | Free at [dash.cloudflare.com/sign-up](https://dash.cloudflare.com/sign-up). |
| **R2 enabled on that account** | In the dashboard, open **R2 Object Storage** and enable it once. Cloudflare may ask for a payment method to activate R2; the free tier still applies. |
| *Optional:* a Resend account | Only for email reminders and "Forgot password". See [below](#optional-email-reminders-and-password-reset). |

Commands below work in macOS/Linux terminals and Windows PowerShell unless noted.

## 1. Get the code

Fork the repository on GitHub (button at the top right), then clone **your fork**:

```bash
git clone https://github.com/<your-github-username>/reimbo.git
cd reimbo
```

Forking makes updates easy later (GitHub's **Sync fork** button). If you don't use GitHub, download the ZIP and unzip it instead.

## 2. Install

```bash
npm install
```

## 3. Sign in to Cloudflare

```bash
npx wrangler login
```

A browser window opens. Allow access, then come back to the terminal. `npx wrangler whoami` should now show your account.

## 4. Create the database and your config

Create the D1 database:

```bash
npx wrangler d1 create reimbo
```

The output includes a `database_id` like `xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx`. Copy it.

Now make your own config file from the template:

```bash
# macOS / Linux
cp wrangler.jsonc wrangler.local.jsonc
# Windows PowerShell
Copy-Item wrangler.jsonc wrangler.local.jsonc
```

Open `wrangler.local.jsonc` and replace `00000000-0000-0000-0000-000000000000` with your `database_id`.

> **Why a separate file?** `wrangler.local.jsonc` is git-ignored, so your IDs never end up on GitHub, even if you make your fork public. All the `npm run` commands use it automatically. Leave `wrangler.jsonc` as the template.

## 5. Create the receipt storage

```bash
npx wrangler r2 bucket create reimbo-receipts
```

If this fails with a message about R2 not being enabled, enable R2 in the dashboard (see [What you need](#what-you-need)) and run it again.

## 6. Set up the tables

```bash
npm run db:remote
```

Answer **y** when asked to apply the migrations.

## 7. Deploy

```bash
npm run deploy
```

This type-checks, builds the app and uploads it. At the end you'll see your URL:

```
https://reimbo.<your-subdomain>.workers.dev
```

If this is your first Worker, Wrangler may ask you to pick a `workers.dev` subdomain first.

## 8. Set your password and secret

The app needs two secrets. Each command asks you to type the value.

**Session secret**, a long random string that signs sign-in cookies. Generate one:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

Then save it:

```bash
npm run secret -- SESSION_SECRET
```

**Your sign-in password:**

```bash
npm run secret -- APP_PASSWORD
```

Secrets take effect straight away. No redeploy is needed. You can change your password later inside the app (Setup → Change password), after which this secret is no longer used.

> **Windows tip:** if pasting into the prompt gives trouble, put the value in a file with no trailing newline and run
> `cmd /c "npx wrangler secret put APP_PASSWORD --config wrangler.local.jsonc < pw.txt"`, then delete the file.

## 9. First sign-in

1. Open your URL on your phone and sign in.
2. **Setup:** add your car(s) and payment methods. Mark each method as *claimable* (you paid, company reimburses) or not (company card). Enter your name for the claim report header.
3. **Turn on two-factor:** Setup → Two-factor. Scan the QR code with an authenticator app and keep the backup codes somewhere safe.
4. **Install it:** in your browser menu, choose **Add to Home screen** (Android) or **Share → Add to Home Screen** (iPhone).

You're done.

---

## Optional: email reminders and password reset

Reimbo sends two kinds of email through [Resend](https://resend.com): a daily service-reminder summary, and "Forgot password" links. Without these secrets the app works normally; the emails are just skipped.

1. Create a Resend account and an API key.
2. Set the secrets:

   ```bash
   npm run secret -- RESEND_API_KEY
   npm run secret -- REMINDER_EMAIL     # the address that receives reminders and reset links
   ```

3. *(Optional)* By default mail is sent from Resend's test sender `onboarding@resend.dev`, which can only deliver to the email you signed up to Resend with. To send to any address, [verify a domain in Resend](https://resend.com/docs/dashboard/domains/introduction), then:

   ```bash
   npm run secret -- MAIL_FROM          # e.g.  Reimbo <reimbo@yourdomain.com>
   ```

## Optional: custom domain

If your domain is on Cloudflare: dashboard → **Workers & Pages** → **reimbo** → **Settings** → **Domains & Routes** → **Add** → **Custom domain**.

## Updating

When new versions are released:

1. On GitHub, open your fork and click **Sync fork**, then pull it locally (`git pull`). Without a fork: download the new code and copy your `wrangler.local.jsonc` across.
2. Run:

   ```bash
   npm install
   npm run db:remote   # applies any new migrations; safe to run when there are none
   npm run deploy
   ```

   Upgrading from before 1.2? Copy the `"ai"` line from `wrangler.jsonc` into your `wrangler.local.jsonc` first, or receipt scanning stays off.

Your data is untouched by updates. Migrations only add to the schema.

## Backups and restore

- **Automatic:** every Sunday at 19:00 UTC a full JSON snapshot is written to your R2 bucket under `backups/`. The newest 8 are kept.
- **Manual:** Setup → **Download backup** gives you a ZIP of all data and every receipt.

To restore a snapshot into a fresh database:

```bash
node scripts/restore.mjs data.json > restore.sql
node scripts/wrangler.mjs d1 execute reimbo --remote --file restore.sql
```

Receipt files go back with `node scripts/wrangler.mjs r2 object put reimbo-receipts/<r2_key> --file <file> --remote`, where `r2_key` is listed in `data.json`.

## Local development

```bash
cp .dev.vars.example .dev.vars   # Windows: Copy-Item .dev.vars.example .dev.vars
npm run db:local                 # create the local SQLite database
npm run dev:api                  # API on http://localhost:8787
npm run dev:web                  # app on http://localhost:5173 (proxies /api)
```

Sign in with the `APP_PASSWORD` in `.dev.vars`. Local data lives in `.wrangler/` and never touches your deployed copy.

To fill the local app with fictional demo data: `node scripts/seed-demo.mjs` (with `dev:api` running).

Test scheduled jobs locally:

```bash
npx wrangler dev --test-scheduled --port 8787
curl "http://127.0.0.1:8787/cdn-cgi/handler/scheduled?cron=0+19+*+*+SUN"
```

Before pushing to a public fork, run `npm run check:public`. It scans everything git would publish for keys, tokens, emails, real `workers.dev` URLs and your own database ID, and fails if it finds any. Add any other private strings (one per line) to `.public-check.local`, which is git-ignored.

## Customising for your country

Reimbo was built in Malaysia. To adapt it:

| What | Where |
| --- | --- |
| Currency label (`RM`) and number format (`en-MY`) | `src/util.ts` (`rm`, `money`, `km`, `fmtDate`), `src/pdf.ts` (`money`) |
| "Today" for claim numbers and backups (UTC+8) | `todayMY` in `worker/env.ts` |
| Times of the weekly backup and daily reminder (UTC) | `triggers.crons` in `wrangler.local.jsonc` |
| Expense categories | `src/types.ts` |

Amounts are stored as integer cents, so any two-decimal currency works.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| `wrangler.local.jsonc not found` | Do [step 4](#4-create-the-database-and-your-config). |
| R2 error when creating the bucket | Enable R2 in the Cloudflare dashboard first. |
| Sign-in always says wrong password | `APP_PASSWORD` not set, or set with a trailing newline. Set it again (step 8). |
| "Server not configured" on the sign-in screen | `SESSION_SECRET` or `APP_PASSWORD` is missing. Set it (step 8). |
| "Too many attempts" | 5 failed sign-ins per 15 minutes per network. Wait 15 minutes. |
| Reminder or reset emails never arrive | Check `RESEND_API_KEY` and `REMINDER_EMAIL`. With the default sender, `REMINDER_EMAIL` must be your Resend sign-up address. |
| Lost your phone **and** your 2FA backup codes | Run `node scripts/wrangler.mjs d1 execute reimbo --remote --command "DELETE FROM auth_kv WHERE key LIKE 'totp%' OR key LIKE 'backup%'"`. This turns 2FA off; set it up again in Setup. |
| Forgot the password and email isn't set up | Run `node scripts/wrangler.mjs d1 execute reimbo --remote --command "DELETE FROM auth_kv WHERE key = 'pw_hash'"`. The `APP_PASSWORD` secret works again. |
| Old version still showing on the phone | Close the app fully and open it twice. The service worker updates on the next launch. |

## Costs

Reimbo is built to fit Cloudflare's free tiers with a lot of room to spare for one person: Workers (requests), D1 (database) and R2 (10 GB of storage free each month). Receipts are compressed on the phone before upload, so 10 GB is tens of thousands of receipts. Check the current limits on [Cloudflare's pricing pages](https://developers.cloudflare.com/workers/platform/pricing/).

Receipt scanning uses Workers AI, which includes a free daily allowance. The app stops at 60 receipts a day to stay inside it. Remove the `"ai"` line from your config if you don't want receipts read by AI.

Resend's free plan covers a daily reminder email comfortably.
