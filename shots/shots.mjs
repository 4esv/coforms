import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
const OUT='/tmp/shots'; mkdirSync(OUT,{recursive:true}); let log=''; const note=(m)=>{log+=m+'\n';writeFileSync(OUT+'/log.txt',log)}
const env={...process.env,COFORMS_CONFIG:'/tmp/c.toml',COFORMS_IDENTITY_PROVIDER:'demo',COFORMS_DATABASE_URL:'postgres://coforms:coforms@127.0.0.1:5432/coforms',COFORMS_PUBLIC_URL:'http://localhost:8090',COFORMS_HTTP_ADDR:'127.0.0.1:8090',COFORMS_ORGANIZATION:'Harrowfield State University',COFORMS_TIME_ZONE:'America/New_York',TZ:'America/New_York'}
const run=(c,...a)=>{const r=spawnSync(c,a,{env,encoding:'utf8',maxBuffer:1e8});note(`$ ${c} ${a.join(' ')} -> ${r.status}\n${(r.stdout+r.stderr).slice(-1500)}`)}
run('pnpm','build:web'); run('node','cli/main.ts','demo','prepare')
const s=spawn('node',['cli/main.ts','serve'],{env,stdio:'ignore'})
for(let i=0;i<80;i++){try{if((await fetch('http://localhost:8090/readyz')).ok)break}catch{}await new Promise(r=>setTimeout(r,500))}
run('node','tools/pictures.mjs','http://localhost:8090',OUT)
// the link of a first visit: the key leaves the address, and the page names the people
s.kill()
env.COFORMS_DEMO_KEY='sesame-open'; const k=spawn('node',['cli/main.ts','serve'],{env,stdio:'ignore'})
await new Promise(r=>setTimeout(r,1500)); for(let i=0;i<80;i++){try{if((await fetch('http://localhost:8090/readyz')).ok)break}catch{}await new Promise(r=>setTimeout(r,500))}
const { chromium } = await import('playwright')
try{const b=await chromium.launch();const c=await b.newContext({viewport:{width:1440,height:900}});const p=await c.newPage();const seen=[];p.on('request',q=>seen.push([q.url(),q.headers().referer]))
await p.goto('http://localhost:8090/');await p.waitForLoadState('networkidle');note('without a key: '+p.url()+' '+(await p.getByRole('heading').first().innerText()));await p.screenshot({path:OUT+'/key-asked.png'})
await p.goto('http://localhost:8090/?key=sesame-open');await p.waitForLoadState('networkidle');await p.waitForTimeout(600);note('with the link: '+p.url()+' '+(await p.getByRole('heading').first().innerText()));await p.screenshot({path:OUT+'/key-link.png'})
note('requests whose Referer held the key: '+seen.filter(([,r])=>r?.includes('sesame')).length)
await p.getByText('Eric Halvorsen').first().click();await p.locator('[data-account]').first().waitFor();note('signed in at '+p.url());await b.close()}catch(e){note('key walk failed '+e.message)}
k.kill(); process.exit(0)
