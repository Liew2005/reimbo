# Architecture

```
Phone / desktop (PWA)
  React app + service worker + IndexedDB offline queue
        |  /api/*  (JSON, cookie auth)
        v
Cloudflare Worker (Hono)  -- one Worker serves both the static app and the API
   |-- D1 (SQLite)   expenses, claims, cars, reminders, settings, auth state
   |-- R2            receipt images, weekly backups
   '-- cron          weekly backup, daily reminder email (Resend)
```

One Worker does everything. Static files come from the Worker's `assets` binding. `run_worker_first: ["/api/*"]` sends only API paths through code, so the app shell is served straight from the edge.

## Frontend (`src/`)
- Five tabs: Add, Expenses, Claims, Service, Setup. No router library; the tab is component state.
- `api.ts` wraps `fetch`, throws `AuthError` on 401 (which returns the user to login) and lets network failures surface as `TypeError`, which the offline code relies on.
- PDF, CSV and ZIP are built in the browser (`pdf.ts`), so the server never renders documents and costs nothing. jsPDF draws the report and a placeholder page (with the R-number header) for every page of every PDF receipt; pdf-lib then embeds the real pages onto those placeholders as vector content. pdf-lib is loaded only when a claim has PDF receipts. Unreadable (e.g. encrypted) PDFs get a note pointing to the ZIP.
- Receipt photos are resized and recompressed on the phone before upload (`prepareReceipt` in `util.ts`) to stay small in R2. Decoding is done at the target size and bitmaps/canvases are released straight away, because decoding full 50 MP camera photos exhausted phone memory after a few shots.
- An expense takes up to 12 receipts, each an image (10 MB after shrinking) or a PDF (25 MB). Uploads retry on a stale connection, and offline ones are queued.
- Styling is a single CSS file driven by design tokens, with light and dark themes and reduced-motion support.

## Offline queue (`offline.ts`)
- Adding an expense while offline (or when the request fails with a network error) stores it in IndexedDB with its photos.
- `syncQueue` runs on login, on the browser `online` event, and every 30 seconds. It uploads in order and stops quietly when the network drops.
- The server-assigned expense id is saved right after the create call. If the app dies between creating the expense and uploading photos, the retry resumes with the remaining photos rather than creating a duplicate.
- A server rejection (validation error) marks the item with its message and skips it until the user retries from the "Waiting to upload" sheet.

## API (`worker/`)
| File | Responsibility |
| --- | --- |
| `index.ts` | Login, session, cars, payment methods, expenses, receipts, cron entry point |
| `claims.ts` | Claims lifecycle, claim items, settings |
| `service.ts` | Odometer readings, service reminders, roadmap, service log |
| `predict.ts` | Service prediction (pure functions, `npm test`) |
| `schedules.ts` | Manufacturer service schedules, with a source for every item |
| `twofa.ts` | TOTP setup, enable, disable, second-factor check |
| `backup.ts` | Full data dump, weekly R2 snapshot |
| `reminders.ts` | Daily email for due or overdue reminders |

Money is integer sen to avoid floating point errors. Dates are `YYYY-MM-DD` in Malaysia time.

## Authentication
1. `POST /api/login` checks the shared password (constant-time compare) and the rate limit.
2. With 2FA off, the response sets an HMAC-signed `session` cookie (HttpOnly, Secure, SameSite).
3. With 2FA on, and no valid `trusted` cookie, it sets a short-lived signed `pending` cookie and returns `{needs_2fa: true}`. `POST /api/login/2fa` then accepts a 6-digit code or a one-time backup code.
4. TOTP follows RFC 6238 (SHA-1, 6 digits, 30 s, plus or minus one step) using Web Crypto. The last used time step is stored so a code cannot be replayed.
5. Backup codes are stored only as SHA-256 hashes and are removed once used.
6. Rate limit: 5 failed attempts per IP per 15 minutes, counted across both steps, stored in `login_attempts`.

### Changing and resetting the password
- Until it is changed in the app, the `APP_PASSWORD` secret is the password. After that, a salted PBKDF2-SHA256 hash (100k iterations, the Workers maximum) in `auth_kv` takes over and the secret is ignored.
- **Change** (Setup tab) needs the current password, and an authenticator or backup code when 2FA is on.
- **Forgot password** emails a single-use link that expires in 15 minutes. Only a hash of the token is stored, only the newest link works, and at most 3 emails go out per hour. The link opens the sign-in screen's reset form and is removed from the address bar straight away.
- **2FA is never bypassed.** With 2FA on, a reset also needs an authenticator or backup code, so access to the inbox alone is not enough.
- Both flows bump an `auth_epoch` counter that is part of the key signing every session, pending and trusted-device token. One increment signs out all devices and clears every "trust this device" cookie.
- Failed attempts at the current password, the reset token or the 2FA code share the login rate limit. A "your password was changed" email goes out after each change.
- `scripts/test-password.mjs` covers change, reset, expiry, single use, and the 2FA interactions.

2FA secrets live in `auth_kv`, a table the API never returns. They are kept out of `settings` because `GET /api/settings` returns every row there.

## Backups
- Cron `0 19 * * SUN` writes `backups/YYYY-MM-DD.json` to R2 and keeps the newest 8.
- Setup has a "Download backup" button that builds a ZIP of `data.json` and every receipt in the browser.
- `scripts/restore.mjs` turns a dump into SQL for `wrangler d1 execute`.

## Reminders
Cron `0 1 * * *` (09:00 Malaysia) emails through Resend. Each item is mailed about 30 days before its predicted date, again at 7 days, then weekly once overdue. The last stage sent is stored in `auth_kv` and cleared when the item is done. Cars with km-based items and an odometer reading older than 30 days get a nudge at most once a month.

## Service prediction (`predict.ts`)
1. **Clean:** odometer readings and expense odometers are merged. The longest run that never goes backwards and never exceeds 1,000 km a day is kept; the rest are shown as ignored typos.
2. **Rate:** km per day over the last 90 days, falling back to older readings, the figure typed in by the user, then the car's lifetime average.
3. **Due date:** the km target is turned into a date at that rate, and the earlier of km and months wins. An item is only "overdue" on a passed date or a real reading, never on an estimate.
4. **Visits:** items are projected two years ahead and anything within 45 days is merged into one workshop visit. Road tax and insurance are left out.

An item with no history stays "Set last done" rather than being guessed, unless the car has not reached its first interval yet.

### Reading receipts (`scan.ts`, `receipt.ts`)
- **The AI only copies.** Mistral Small 3.1 on Workers AI returns the item lines, mileage, plate and whether labour was charged. PDFs with text go through `toMarkdown` first. Which reminder a line belongs to is decided by fixed rules in `receipt.ts`, covered by `npm test`, so "oil separator" or "radiator cap" never counts as a fluid change.
- **Nothing is logged without confirmation.** Bills with parts but no labour start unticked, because buying a part does not mean it was fitted. A mileage that does not fit the other readings is dropped with a warning, as is a different plate.
- **Free by design.** A receipt costs about 90 neurons of the 10,000 free per day. Results are cached in `receipts.scan`, and the app stops at 60 reads a day.
- The model was picked by testing against real Malaysian receipts, including creased and sideways photos.

### Adding a car model
Add a block to `SCHEDULES` in `worker/schedules.ts` using the manufacturer's own schedule, link the source for every item, and run `npm test`.

## Configuration
- `wrangler.jsonc` is a template with a placeholder database ID. Each deployer copies it to the git-ignored `wrangler.local.jsonc`; `scripts/wrangler.mjs` passes that file to every wrangler command, and refuses to deploy without it.
- Secrets (`APP_PASSWORD`, `SESSION_SECRET`, optional `RESEND_API_KEY`, `REMINDER_EMAIL`, `MAIL_FROM`) are Worker secrets. A middleware returns a clear "Server not configured" error if a required one is missing.
- `scripts/check-public.mjs` scans everything git would publish for secrets, emails, real `workers.dev` URLs, the deployer's own database ID and any patterns in `.public-check.local`.

## Decisions worth noting
- **Cloudflare only:** D1 and R2 free tiers are far above single-user needs, and one `wrangler deploy` ships everything.
- **Client-side PDFs:** avoids a rendering service and keeps the Worker small.
- **Shared password plus TOTP, not accounts:** the app has one user. Accounts would add a lot of surface for no benefit.
- **Hand-rolled TOTP:** about 60 lines on Web Crypto, no dependency in the Worker bundle, covered by `scripts/test-2fa.mjs`.
