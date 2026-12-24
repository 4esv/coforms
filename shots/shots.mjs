import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
mkdirSync('/tmp/shots', { recursive: true })
let log = ''
const sh = (cmd) => { const at = Date.now(); const r = spawnSync('bash', ['-c', cmd], { encoding: 'utf8' }); log += `$ ${cmd}\n${r.stdout}${r.stderr}[exit ${r.status}, ${Date.now() - at} ms]\n\n`; writeFileSync('/tmp/shots/log.txt', log.replace(/key=[0-9a-f]{20,}/g, 'key=...')) ; return r }
sh('shellcheck deploy/demo.sh')
sh('docker --version; docker compose version')
sh('deploy/demo.sh up --url https://coforms.example.org --port 8099')
sh('deploy/demo.sh status')
sh('deploy/demo.sh update')
sh('deploy/demo.sh backup /tmp/b.json && ls -l /tmp/b.json')
sh('deploy/demo.sh reset --yes')
sh('deploy/demo.sh restore /tmp/b.json --yes')
sh('curl -si http://127.0.0.1:8099/api/v1/auth/login | head -20')
sh('docker image inspect coforms:demo -f "{{.Size}}"')
sh('deploy/demo.sh down')
sh('deploy/demo.sh up')
sh('deploy/demo.sh down --volumes --yes')
sh('docker ps -a; docker volume ls; git status --short; ls deploy')
