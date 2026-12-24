import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
const OUT = '/tmp/shots'; mkdirSync(OUT, { recursive: true })
const run = (name, cmd, args) => new Promise((ok) => {
  const t = Date.now(); let s = ''
  const p = spawn(cmd, args, { env: { ...process.env, COFORMS_TEST_DATABASE_URL: 'postgres://coforms:coforms@127.0.0.1:5432/coforms', COFORMS_TEST_EVIDENCE: `${OUT}/evidence`, COFORMS_SMOKE_OUT: `${OUT}/smoke`, COFORMS_TEST_JOURNEY: `${OUT}/journeys` } })
  const add = (d) => { s += d }; p.stdout.on('data', add); p.stderr.on('data', add)
  const timer = setTimeout(() => p.kill('SIGKILL'), 420_000)
  p.on('close', (code) => { clearTimeout(timer); writeFileSync(`${OUT}/${name}.txt`, `${name} -> ${code} in ${Date.now() - t} ms\n${s.replace(/\x1b\[[0-9;]*m/g, '').slice(-40_000)}`); ok() })
})
await run('build', 'pnpm', ['build:web'])
const V=['pnpm','exec','vitest','run','--project']; const PLAN={ journeys: [...V,'integration','integration/web-journey'], web: [...V,'integration','integration/web-request.test','integration/web-inbox','integration/web-requests','integration/deprovision'] }
await Promise.all(Object.entries(PLAN).map(([n,[c,...a]])=>run(n,c,a)))
await run('smoke', 'node', ['tools/ui/smoke.mjs'])
process.exit(0)
