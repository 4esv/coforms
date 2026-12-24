import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
const OUT = '/tmp/shots'; mkdirSync(OUT, { recursive: true })
let s = readFileSync('tools/ui/smoke.mjs', 'utf8')
s = s.replace("name: 'dark', options: { viewport: { width: 1440, height: 900 }", "name: 'dark', options: { viewport: { width: 1280, height: 800 }")
const MEASURE = `
      const found = await page.evaluate(() => {
        const shown = (e) => e.checkVisibility({ checkOpacity: true }) && e.closest('.sr-only, [aria-hidden="true"]') === null
        const cut = []
        for (const e of document.querySelectorAll('main *, [role=main] *, nav *, header *')) {
          const c = getComputedStyle(e)
          if (c.textOverflow === 'ellipsis' && c.overflowX !== 'visible' && e.scrollWidth > e.clientWidth + 1 && shown(e) && e.getBoundingClientRect().top < innerHeight) cut.push((e.closest('th') ? 'HEAD ' : '') + e.textContent.trim().slice(0, 70))
        }
        const rows = [...document.querySelectorAll('tbody tr[data-row], li[data-row], [data-row]')].filter((e) => { const b = e.getBoundingClientRect(); return b.height > 0 && b.bottom <= innerHeight - 20 && shown(e) })
        const small = innerWidth < 500 ? [...document.querySelectorAll('button, a[href], input, select, [role=tab]')].filter((e) => { const b = e.getBoundingClientRect(); return shown(e) && b.width > 0 && (b.height < 40) && b.top < innerHeight && b.bottom > 0 && getComputedStyle(e).position !== 'absolute' && b.width > 4 }).map((e) => (e.getAttribute('aria-label') || e.textContent || e.name || e.type).trim().slice(0, 24) + ' ' + Math.round(e.getBoundingClientRect().height)) : []
        const lum = (rgb) => { const f = rgb.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2] }
        const cv = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
        const paint = (over, colour) => { cv.fillStyle = 'rgb(' + over.join(',') + ')'; cv.fillRect(0, 0, 1, 1); cv.fillStyle = colour; cv.fillRect(0, 0, 1, 1); return [...cv.getImageData(0, 0, 1, 1).data].slice(0, 3) }
        const weak = new Set()
        for (const e of document.querySelectorAll('body *')) {
          if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim() !== '') || !shown(e) || e.closest('[disabled], [aria-disabled=true]')) continue
          const box = e.getBoundingClientRect(); if (box.width === 0 || box.top > innerHeight) continue
          const chain = []; for (let a = e; a; a = a.parentElement) chain.unshift(getComputedStyle(a).backgroundColor)
          let back = [255, 255, 255]; for (const b of chain) back = paint(back, b)
          const text = paint(back, getComputedStyle(e).color)
          const [a, b] = [lum(text), lum(back)]; const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
          if (ratio < 4.5) weak.add(e.textContent.trim().slice(0, 30) + ' ' + ratio.toFixed(1))
        }
        const current = [...document.querySelectorAll('[aria-current=page]')].filter(shown).map((e) => e.textContent.trim().slice(0, 20))
        const primary = [...document.querySelectorAll('.astryx-button[data-variant=primary]')].filter(shown).map((e) => e.textContent.trim())
        return { cut: [...new Set(cut)], rows: rows.length, small: [...new Set(small)], weak: [...weak], current, primary, pad: [...document.querySelectorAll('tbody tr')][0]?.getBoundingClientRect().height }
      })
      notes.push(look + ' ' + path + ' rows=' + found.rows + ' h=' + (found.pad ?? '') + ' current=' + found.current.join('|') + ' primary=' + found.primary.join('|') + (found.cut.length ? '\\n   CUT ' + found.cut.join(' ## ') : '') + (found.small.length ? '\\n   SMALL ' + found.small.join(', ') : '') + (found.weak.length ? '\\n   WEAK ' + found.weak.join(', ') : ''))
`
s = s.replace("const faults = []", "const faults = []\nconst notes = []")
s = s.replace("      const file = `${look}", MEASURE + "      const file = `${look}")
const SCENES = readFileSync('shots/scenes.txt', 'utf8')
s = s.replace("    await context.close()\n  }\n} finally", SCENES + "    await context.close()\n  }\n} finally")
s = s.replace("const report = [", "writeFileSync(join(out, 'notes.txt'), notes.join('\\n'))\nconst report = [")
writeFileSync('tools/ui/smoke-u.mjs', s)
const DB = 'postgres://coforms:coforms@127.0.0.1:5432/coforms'
const run = (name, cmd, args) => new Promise((ok) => {
  const t = Date.now(); let s = ''
  const p = spawn(cmd, args, { env: { ...process.env, COFORMS_TEST_DATABASE_URL: DB, COFORMS_MAIL_FROM: 'coforms@test.local', COFORMS_TEST_EVIDENCE: `${OUT}/evidence`, COFORMS_SMOKE_OUT: `${OUT}/smoke` } })
  const add = (d) => { s += d }; p.stdout.on('data', add); p.stderr.on('data', add)
  const timer = setTimeout(() => p.kill('SIGKILL'), 420_000)
  p.on('close', (code) => { clearTimeout(timer); writeFileSync(`${OUT}/${name}.txt`, `$ ${cmd} ${args.join(' ')} -> ${code} in ${Date.now() - t} ms\n${s.replace(/\x1b\[[0-9;]*m/g, '').slice(-60_000)}`); ok() })
})
await run('build', 'pnpm', ['build:web'])
const suites = true ? [] : ['request', 'requests', 'access', 'inbox'].map((n) => run(n, 'pnpm', ['exec', 'vitest', 'run', '--project', 'integration', `integration/web-${n}.test.ts`]))
await Promise.all([run('smoke', 'node', ['tools/ui/smoke-u.mjs', '--only', 'zzzz-none']), ...suites])
process.exit(0)
