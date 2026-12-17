// Fails if anything private is about to go public. Run before every push: npm run check:public
// Scans every file git would publish (tracked + new, not ignored) for:
//  - secrets (API keys, tokens, private keys) and real-looking emails / workers.dev URLs
//  - your own D1 database ID (read from wrangler.local.jsonc)
//  - your own extra patterns, one per line, in .public-check.local (git-ignored), e.g. your subdomain
import { execSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'

const files = execSync('git ls-files --cached --others --exclude-standard', { encoding: 'utf8' }).split('\n').filter(Boolean)
const problems = []

const NEVER = ['.dev.vars', 'wrangler.local.jsonc', '.public-check.local']
for (const f of files) if (NEVER.includes(f)) problems.push(`${f}: this file must never be committed`)

const rules = [
  [/re_[A-Za-z0-9_]{20,}/, 'Resend API key'],
  [/gh[pousr]_[A-Za-z0-9]{30,}/, 'GitHub token'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'private key'],
  [/https?:\/\/(?!reimbo\.<)[a-z0-9-]+\.(?!your-subdomain)[a-z0-9-]+\.workers\.dev/i, 'real workers.dev URL'],
  [/[A-Za-z0-9._%+-]+@(?!example\.(com|org)|resend\.dev|users\.noreply\.github\.com|yourdomain\.com)[A-Za-z0-9.-]+\.[a-z]{2,}/, 'email address'],
  [/"database_id"\s*:\s*"(?!00000000-0000-0000-0000-000000000000)[0-9a-f-]{36}"/, 'real D1 database_id'],
]

const own = []
if (existsSync('wrangler.local.jsonc')) {
  const id = readFileSync('wrangler.local.jsonc', 'utf8').match(/"database_id"\s*:\s*"([0-9a-f-]{36})"/)?.[1]
  if (id && !/^0{8}-/.test(id)) own.push(id)
}
if (existsSync('.public-check.local')) {
  own.push(...readFileSync('.public-check.local', 'utf8').split(/\r?\n/).map((s) => s.trim()).filter((s) => s && !s.startsWith('#')))
}

const BINARY = /\.(png|jpe?g|gif|webp|ico|pdf|zip|woff2?)$/i
for (const f of files) {
  if (BINARY.test(f) || f === 'package-lock.json' || f === 'scripts/check-public.mjs' || !existsSync(f)) continue
  const lines = readFileSync(f, 'utf8').split('\n')
  lines.forEach((line, i) => {
    for (const [re, what] of rules) if (re.test(line)) problems.push(`${f}:${i + 1}: ${what}`)
    for (const p of own) if (line.toLowerCase().includes(p.toLowerCase())) problems.push(`${f}:${i + 1}: matches a private pattern`)
  })
}

if (problems.length) {
  console.error('Not safe to publish:\n  ' + problems.join('\n  '))
  process.exit(1)
}
console.log(`check:public OK. ${files.length} files scanned, ${own.length} private pattern(s) checked.`)
