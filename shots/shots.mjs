import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
const OUT = '/tmp/shots'; mkdirSync(OUT, { recursive: true })
const PLAN = { inbox: ["pnpm","exec","vitest","run","--project","integration","integration/web-inbox.test.ts"], request: ["pnpm","exec","vitest","run","--project","integration",'integration/web-request.test.ts'], requests: ["pnpm","exec","vitest","run","--project","integration",'integration/web-requests.test.ts'], access: ["pnpm","exec","vitest","run","--project","integration",'integration/web-access.test.ts'], stories: ["pnpm","exec","vitest","run","--project","browser",'web.test'], smoke: ['node','tools/ui/smoke.mjs'] }
const DB = 'postgres://coforms:coforms@127.0.0.1:5432/coforms'
const run = (name, cmd, args) => new Promise((ok) => {
  const t = Date.now(); let s = ''
  const p = spawn(cmd, args, { env: { ...process.env, COFORMS_TEST_DATABASE_URL: DB, COFORMS_TEST_EVIDENCE: `${OUT}/evidence`, COFORMS_SMOKE_OUT: `${OUT}/smoke` } })
  const add = (d) => { s += d }; p.stdout.on('data', add); p.stderr.on('data', add)
  const timer = setTimeout(() => p.kill('SIGKILL'), 420_000)
  p.on('close', (code) => { clearTimeout(timer); writeFileSync(`${OUT}/${name}.txt`, `$ ${cmd} ${args.join(' ')} -> ${code} in ${Date.now() - t} ms\n${s.replace(/\x1b\[[0-9;]*m/g, '').slice(-90_000)}`); ok() })
})
await run('build', 'pnpm', ['build:web'])
await Promise.all(Object.entries(PLAN).map(([name, [cmd, ...args]]) => run(name, cmd, args)))
process.exit(0)
