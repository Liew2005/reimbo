# Security

## Model

Reimbo is a **single-user, self-hosted** app. Every deployment is separate: its own Cloudflare account, database, storage, password and secrets. There is no central server and no shared data between copies.

| Area | How it is protected |
| --- | --- |
| Sign-in | Shared password (constant-time compare), stored as salted PBKDF2-SHA256 once changed in the app |
| Brute force | 5 failed attempts per IP per 15 minutes, across password, 2FA and reset |
| Two-factor | TOTP (RFC 6238) with replay protection, hashed one-time backup codes, optional 30-day trusted device |
| Sessions | HMAC-signed, `HttpOnly`, `Secure`, `SameSite` cookies; changing the password signs out every device |
| Password reset | Single-use email link, 15-minute expiry, only its hash stored; still requires the 2FA code when 2FA is on |
| Receipts | Private R2 bucket, served only to a signed-in session |
| Receipt scanning | Runs on Workers AI in the deployer's own Cloudflare account, only when asked; receipt text is treated as data and nothing is saved without confirmation |
| Secrets | Cloudflare Worker secrets only; never in the repository (`npm run check:public` guards this) |

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#authentication) for details.

## Your responsibilities as a deployer

- Use a long `APP_PASSWORD` and a random `SESSION_SECRET` (at least 32 characters).
- Turn on two-factor in Setup and keep the backup codes offline.
- Keep `wrangler.local.jsonc` and `.dev.vars` out of git (both are ignored by default).
- Update when new versions are released.

## Reporting a vulnerability

Please do not open a public issue. Use GitHub's **Report a vulnerability** button on the repository's **Security** tab, with steps to reproduce. You'll get a reply as soon as possible.
