# Reimbo: plan

Track car spending (service, parts, add-ons, fuel, tolls), keep every receipt, and produce a claim report for the company. Works on phone and web, free to run, supports multiple cars.

## Decisions
- Company car now, personal car later: multi-car from day one.
- Company-card purchases appear in the report, marked "paid by company card" and excluded from the reimbursable total.
- No company claim template: generic clean format.
- Single user: shared password, signed cookie, optional 2FA.
- Stack, all Cloudflare free tier: React + Vite PWA, Hono on a Worker, D1, R2.
- Money is stored as integer sen. Dates use Malaysia time.
- Receipt reading for expense entry was dropped (manual entry is fast enough). It is used only to fill the service log, with Workers AI rather than Gemini: no extra key, and it stays in the same account.

## Data model
- `cars`: name, plate, notes, archived
- `payment_methods`: name, `claimable` (1 = reimburse me, 0 = paid by company), archived
- `expenses`: car, payment method, date, amount (sen), category, vendor, odometer, note, claim_id
- `receipts`: expense, R2 key, type, size
- `claims`: claim_no, title, status (draft / submitted / reimbursed), dates
- `reminders`, `odometer` readings: service reminders by km or date
- `settings`: claimant name and similar
- `login_attempts`: rate limiting
- `auth_kv`: private 2FA secrets and reminder bookkeeping (kept apart from `settings`, which the API returns whole)

## Phases
1. **MVP (done):** login, cars, payment methods, quick add with receipt photos, expense list with filters, "To claim" view, edit/delete, installable PWA.
2. **Claims (done):** build a claim from unclaimed items, status tracking, locked items, PDF report with numbered receipt appendix, CSV and ZIP export.
3. **Service (done):** odometer log, reminders by km or date, due banner, overdue badge on the tab.
4. **Security (done):** login rate limit (5 per 15 min per IP), TOTP 2FA with backup codes and trusted-device cookie.
4b. **Passwords (done):** change password in Setup, forgot-password by email, both honouring 2FA, sign-out of all devices on change.
5. **Safety net (done):** weekly R2 snapshot (keep 8), client-side ZIP backup, restore script, daily reminder email via Resend.
6. **Polish (done):** redesigned UI (light/dark), PNG app icons, search, summary by category and month, running cost per km, offline queue with auto-upload.
7. **Open source (done):** self-deploy guide, template `wrangler.jsonc` with a git-ignored `wrangler.local.jsonc`, config check on start-up, `check:public` leak scanner, configurable email sender.
8. **Service roadmap (done):** per-model schedules with sources (Prius C, X70 1.8 6AT and 7DCT), usage-based prediction, two-year visit plan, service log, staged reminder emails, odometer nudge.
9. **Receipt scanning (done):** Workers AI copies the text, fixed rules decide what it means, the user confirms. Cached per receipt, 60 a day.
10. **Ideas, not started:**
   - AI lookup of schedules for cars not in the library (needs the user's own API key, review before saving)
   - More models in the library
   - Fuel tracking (litres, price per litre, km/L)
   - Currency and time zone as settings instead of code
   - Automated tests (Vitest for the Worker, Playwright for the offline flow)
   - Multi-user accounts, if it is ever shared with others

## Known gaps
- Offline mode queues new expenses only. Editing or deleting offline is not supported.
- Offline start needs one earlier online visit so cars and payment methods are cached.
- Single shared password: fine for one person, not for a team.
- Tests are manual scripts, not a CI suite.
- Without `MAIL_FROM`, email uses Resend's shared `onboarding@resend.dev` sender, which can only mail the Resend account owner. A verified domain is needed to send elsewhere.
- Currency (RM) and time zone (UTC+8) are fixed in code; see "Customising for your country" in docs/DEPLOY.md.
