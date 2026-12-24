import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
const OUT = '/tmp/shots'; mkdirSync(OUT, { recursive: true })
const PLAN = { ...Object.fromEntries(['request', 'access', 'inbox'].map((n) => [n, ['pnpm','exec','vitest','run','--project','integration',`integration/web-${n}.test.ts`]])),  requests: ["pnpm","exec","vitest","run","--project","integration",'integration/web-requests.test.ts'], stories: ["pnpm","exec","vitest","run","--project","browser",'web.test'], smoke: ['node','tools/ui/smoke.mjs'] }
const WEB = ['request', 'requests', 'access', 'inbox'].flatMap((name) => ['--exclude', `integration/web-${name}.test.ts`])
const DB = 'postgres://coforms:coforms@127.0.0.1:5432/coforms'
const run = (name, cmd, args) => new Promise((ok) => {
  const t = Date.now(); let s = ''
  const p = spawn(cmd, args, { env: { ...process.env, COFORMS_TEST_DATABASE_URL: DB, COFORMS_TEST_KEYCLOAK_URL: 'http://localhost:8081', COFORMS_TEST_KEYCLOAK_REALM: 'coforms-local', COFORMS_TEST_KEYCLOAK_ADMIN: 'admin', COFORMS_TEST_KEYCLOAK_ADMIN_PASSWORD: 'admin', COFORMS_TEST_CLIENT_ID: 'coforms', COFORMS_TEST_CLIENT_SECRET: 'coforms-dev-secret', COFORMS_TEST_SMTP_URL: 'smtp://127.0.0.1:1025', COFORMS_MAIL_FROM: 'coforms@test.local', COFORMS_TEST_EVIDENCE: `${OUT}/evidence`, COFORMS_SMOKE_OUT: `${OUT}/smoke` } })
  const add = (d) => { s += d }; p.stdout.on('data', add); p.stderr.on('data', add)
  const timer = setTimeout(() => p.kill('SIGKILL'), 540_000)
  p.on('close', (code) => { clearTimeout(timer); writeFileSync(`${OUT}/${name}.txt`, `$ ${cmd} ${args.join(' ')} -> ${code} in ${Date.now() - t} ms\n${s.replace(/\x1b\[[0-9;]*m/g, '').slice(-90_000)}`); ok() })
})
await run('build', 'pnpm', ['build:web'])
await run('webkit', 'pnpm', ['exec', 'playwright', 'install', '--with-deps', 'webkit'])
const prove = (b, only, n = '') => run(`edition-${b}-${only}${n}`, 'node', ['tools/preview/prove-page.mjs', '/tmp/preview-site', '--out', `${OUT}/edition-${b}`, '--browser', b, '--only', only])
await run('smoke-email', 'node', ['tools/ui/smoke.mjs', '--only', 'email'])
await prove('chromium', 'approve'); await prove('chromium', 'phone')
for (const n of [1, 2, 3]) await prove('webkit', 'late', n)
await run('stack', 'bash', ['-c', 'docker stop $(docker ps -q --filter ancestor=postgres:17); docker compose -f deploy/compose.yaml up -d --wait postgres keycloak mailpit'])
await run('pdf', 'pnpm', ['exec', 'vitest', 'run', '--project', 'integration', 'integration/pdf.test.ts', 'integration/mail.test.ts', 'integration/takeover.test.ts'])
process.exit(0)
