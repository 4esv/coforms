import { spawnSync } from 'node:child_process'
const run = (c, a) => spawnSync(c, a, { stdio: 'inherit' })
run('pnpm', ['exec', 'playwright', 'install', '--with-deps', 'webkit'])
for (const b of ['webkit', 'chromium']) run('node', ['tools/preview/prove-page.mjs', '/tmp/preview-site', '--out', `/tmp/shots/${b}-late`, '--browser', b, '--only', 'late'])
