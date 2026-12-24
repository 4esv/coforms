import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
mkdirSync('/tmp/shots', { recursive: true })
let log = ''
const sh = (cmd, env = {}) => { const r = spawnSync('bash', ['-c', cmd], { encoding: 'utf8', env: { ...process.env, ...env }, maxBuffer: 1e9 }); log += `$ ${cmd}\n${r.stdout}${r.stderr}\n[${r.status}]\n`; writeFileSync('/tmp/shots/log.txt', log) }
sh('docker stop $(docker ps -q)')
sh('docker compose -f deploy/compose.yaml up -d --wait postgres keycloak mailpit 2>&1 | tail -5')
const files = 'sharing-diff interface tracker realtime-ui pdf mail timeline send-back'
sh(`pnpm exec vitest run --project integration ${files.split(' ').map((f) => `integration/${f}.test.ts`).join(' ')}`, {
  COFORMS_TEST_DATABASE_URL: 'postgres://coforms:coforms@127.0.0.1:5432/coforms', COFORMS_TEST_KEYCLOAK_URL: 'http://localhost:8081', COFORMS_TEST_KEYCLOAK_REALM: 'coforms-local', COFORMS_TEST_KEYCLOAK_ADMIN: 'admin', COFORMS_TEST_KEYCLOAK_ADMIN_PASSWORD: 'admin', COFORMS_TEST_CLIENT_ID: 'coforms', COFORMS_TEST_CLIENT_SECRET: 'coforms-dev-secret', COFORMS_TEST_SMTP_URL: 'smtp://127.0.0.1:1025', COFORMS_MAIL_FROM: 'coforms@test.local' })
