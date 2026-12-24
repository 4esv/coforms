import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
process.env.PAGES=',try/,concepts/,test-a-flow/,cli/,builder/'
const OUT='/tmp/shots'; mkdirSync(OUT,{recursive:true}); const log=[]
const sh=(c)=>{const t=Date.now();const r=spawnSync('bash',['-c',c],{encoding:'utf8',maxBuffer:1e8});log.push(`$ ${c}\n-> ${r.status} in ${((Date.now()-t)/1000).toFixed(1)}s\n${(r.stdout+r.stderr).slice(-1800)}`);writeFileSync(OUT+'/log.txt',log.join('\n\n'));return r}
sh('docker build -f deploy/Dockerfile -t coforms:local .')
sh('docker compose -f deploy/compose.demo.yaml up -d --wait')
sh('docker compose -f deploy/compose.demo.yaml logs setup | tail -20; docker compose -f deploy/compose.demo.yaml ps -a')
sh('curl -s -o /dev/null -w "%{http_code}" http://localhost:8080/')
sh('docker run --rm -v $PWD/examples:/flows -w /flows coforms:local flow test')
sh('node tools/pictures.mjs http://localhost:8080 /tmp/shots')
sh('COFORMS_SMTP_URL=smtp://mailpit:1025 docker compose -f deploy/compose.demo.yaml --profile mail up -d --wait 2>&1 | tail -3; curl -s -o /dev/null -w "%{http_code}" http://localhost:8025/')
sh('COFORMS_CREDENTIALS=/tmp/cr node cli/main.ts login --server http://localhost:8080 --as "Dilys Morgan"')
sh('docker compose -f deploy/compose.demo.yaml --profile mail down --volumes')
sh('cp /tmp/shots/*.webp docs/assets/; node tools/site.mjs /tmp/site')
sh(`node -e "
const {chromium}=require('playwright');(async()=>{const b=await chromium.launch();const http=require('http'),fs=require('fs');
http.createServer((q,r)=>{let p='/tmp/site'+q.url.replace('/coforms','').split('?')[0];if(p.endsWith('/'))p+='index.html';if(!fs.existsSync(p)){r.writeHead(404);return r.end()}r.writeHead(200,{'content-type':p.endsWith('css')?'text/css':p.endsWith('svg')?'image/svg+xml':p.endsWith('webp')?'image/webp':'text/html'});r.end(fs.readFileSync(p))}).listen(8099);
for(const [l,o] of [['phone',{viewport:{width:390,height:844},deviceScaleFactor:1.5}],['desk',{viewport:{width:1280,height:900}}],['dark',{viewport:{width:1280,height:900},colorScheme:'dark'}]]){const c=await b.newContext(o);const g=await c.newPage();await g.route('https://4esv.github.io/**',r=>r.continue({url:r.request().url().replace('https://4esv.github.io','http://localhost:8099')}).catch(()=>r.abort()));
for(const u of (process.env.PAGES||'').split(',')){await g.goto('http://localhost:8099/coforms/'+u);await g.waitForTimeout(300);await g.screenshot({path:'/tmp/shots/site-'+l+'-'+(u.replaceAll('/','')||'home')+'.jpg',type:'jpeg',quality:70,fullPage:true});const w=await g.evaluate(()=>[document.documentElement.scrollWidth,innerWidth]);if(w[0]>w[1])console.log('OVERFLOW',l,u,w)}}
await b.close();process.exit(0)})()"`)
process.exit(0)
