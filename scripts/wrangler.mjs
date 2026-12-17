// Runs wrangler with your own config when you have one.
// wrangler.jsonc is the public template; wrangler.local.jsonc (git-ignored) holds your real IDs.
// Usage: node scripts/wrangler.mjs <wrangler args...>
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'

const args = process.argv.slice(2)
const local = 'wrangler.local.jsonc'
if (existsSync(local) && !args.some((a) => a === '--config' || a === '-c' || a.startsWith('--config='))) args.push('--config', local)
else if (!existsSync(local) && args.some((a) => a === 'deploy' || a === '--remote')) {
  console.error(`\n${local} not found. Create it first (see docs/DEPLOY.md, step 4) so your deployment uses your own database.\n`)
  process.exit(1)
}

const win = process.platform === 'win32'
const r = spawnSync(win ? 'npx.cmd' : 'npx', ['wrangler', ...args], { stdio: 'inherit', shell: win })
process.exit(r.status ?? 1)
