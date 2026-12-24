import { spawn, spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
spawnSync('pnpm', ['exec', 'playwright', 'install', '--with-deps', 'webkit'], { stdio: 'inherit' })
let s = readFileSync('tools/preview/prove-page.mjs', 'utf8')
s = s.replace("await step('start',", `for (const [n, o] of [['desk', DESK], ['phone', PHONE]]) for (const turn of [1, 2]) await step('late list ' + n + turn, async () => {
  const page = await open(o); await ready(page); await live(page)
  await who(page).click(); const t = Date.now()
  for (const wait of [100, 250, 400, 800, 1500]) {
    await page.waitForTimeout(wait)
    say(n + turn + ' ' + (Date.now() - t) + ' ms ' + JSON.stringify(await page.evaluate(() => { const out = []; for (let e = document.querySelector('.astryx-dropdown-menu[role=menu]:not([hidden])') ?? document.querySelector('[role=menu]'); e && e !== document.body; e = e.parentElement) { const c = getComputedStyle(e); out.push([e.tagName, c.opacity, c.visibility, c.display, c.transform.slice(0, 40), Math.round(e.getBoundingClientRect().height), e.matches(':popover-open')]) } return [out, document.getAnimations().map((a) => [a.playState, a.currentTime])] })))
    await page.screenshot({ path: join(out, n + turn + '-' + wait + '.jpg'), type: 'jpeg', quality: 70 })
  }
})
await step('start',`)
writeFileSync('tools/preview/late.mjs', s)
for (const b of ['webkit', 'chromium']) spawnSync('node', ['tools/preview/late.mjs', '/tmp/preview-site', '--out', '/tmp/shots/' + b, '--browser', b, '--only', 'late list'], { stdio: 'inherit' })
