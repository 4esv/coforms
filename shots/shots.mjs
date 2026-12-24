import { spawn } from 'node:child_process'
const run = (c, a) => new Promise((ok) => spawn(c, a, { stdio: 'inherit' }).on('close', ok))
const prove = (b, more = [], name = b) => run('node', ['tools/preview/prove-page.mjs', '/tmp/preview-site', '--out', `/tmp/shots/${name}`, '--browser', b, ...more])
await run('pnpm', ['exec', 'playwright', 'install', '--with-deps', 'webkit'])
await prove('chromium', ['--only', 'start', '--skip', 'dark'], 'start-chromium')
await prove('chromium', ['--only', 'slow network'], 'slow-chromium')
await Promise.all([prove('chromium', ['--skip', ' pages']), prove('webkit', ['--skip', ' pages']), prove('chromium', ['--only', ' pages'], 'pages-chromium'), prove('webkit', ['--only', ' pages'], 'pages-webkit')])
