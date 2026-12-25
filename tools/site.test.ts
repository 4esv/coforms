import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { dryRunLines } from '../cli/groups.js'
import type { FlowDefinition } from '../engine/definition.js'
import { submitRefusal } from '../engine/submission.js'
import { FLOWS } from '../server/demo/flows/index.js'
// @ts-expect-error the generator is a plain module without types (tools/*.mjs)
import { buildSite } from './site.mjs'
import {
  AGENT,
  AGENT_NAME,
  ASKER,
  approve,
  NUMBER,
  PERSON,
  send,
  TRIP,
  take,
  turns,
} from './website/agent.js'
// @ts-expect-error the generator is a plain module without types (tools/*.mjs)
import { clean, operationsOf } from './website/reference.mjs'
import {
  ask,
  definition,
  nameOf,
  REGIONS,
  STARTERS,
  stopsOf,
  summaryOf,
  terminalOf,
} from './website/route.js'

// Issue #266, DE-1, DE-5, MVP.md 11.6: the public site. The build renders the
// first page, every guide page, the API reference, the charter documents and
// the ADRs, and each page carries what a search engine and a link preview read:
// one title of a sane length, one description, a canonical URL, Open Graph tags
// and JSON-LD. Every link of the site resolves to a file and, with an anchor,
// to a place in it. The sitemap names every page and robots.txt the sitemap.
// What the first page says about the product is held to the product.

const BASE = 'https://docs.example.test/coforms/'
const REFERENCE_PARTS = 9
const REPO = join(import.meta.dirname, '..')

type Page = {
  readonly path: string
  readonly title: string
  readonly description: string
  readonly url: string
  readonly html: string
  readonly text?: string
}

let out = ''
let pages: readonly Page[] = []

beforeAll(async () => {
  out = mkdtempSync(join(tmpdir(), 'coforms-site-'))
  pages = (await buildSite({ outDir: out, baseUrl: BASE })) as readonly Page[]
})

afterAll(() => {
  if (out !== '') rmSync(out, { recursive: true, force: true })
})

test('#266 the site renders every guide page, the charter and the ADRs with SEO metadata', () => {
  const guide = readdirSync(join(REPO, 'docs')).filter((name) => name.endsWith('.md'))
  const adrs = readdirSync(join(REPO, 'docs', 'adr')).filter(
    (name) => /^\d{4}-.*\.md$/.test(name) && !name.startsWith('0000-')
  )
  // The first page, the guide with `compare`, the reference with its index, the
  // four charter documents, and the ADRs with their index.
  expect(pages.length).toBe(1 + guide.length + 1 + REFERENCE_PARTS + 4 + 1 + adrs.length)
  expect(pages.map((page) => page.path)).toEqual(
    expect.arrayContaining([
      '',
      'docs/',
      'docs/first-form/',
      'docs/cli/',
      'docs/reference/requests/',
      'docs/mvp/',
      'docs/adr/',
    ])
  )

  for (const page of pages) {
    const file = join(out, page.path, 'index.html')
    expect(existsSync(file), `${page.path} is written`).toBe(true)
    const html = readFileSync(file, 'utf8')
    const title = html.match(/<title>([^<]*)<\/title>/)?.[1] ?? ''
    expect(title.length, `${page.path} has a title`).toBeGreaterThan(5)
    expect(title.length, `${page.path} title fits a result line`).toBeLessThanOrEqual(70)
    const description = html.match(/<meta name="description" content="([^"]*)"/)?.[1] ?? ''
    expect(description.length, `${page.path} has a description`).toBeGreaterThanOrEqual(50)
    expect(description.length, `${page.path} description fits a snippet`).toBeLessThanOrEqual(160)
    expect(html, `${page.path} has its canonical URL`).toContain(
      `<link rel="canonical" href="${BASE}${page.path}">`
    )
    expect(html).toContain('property="og:title"')
    expect(html).toContain('application/ld+json')
    expect(html).toContain('<html lang="en">')
    expect(html.match(/<h1[\s>]/g)?.length, `${page.path} has one h1`).toBe(1)
    // A link in the text goes to the page and not to its Markdown, or to GitHub.
    const text = html.slice(html.indexOf('<article'), html.lastIndexOf('</article>'))
    expect(text, `${page.path} has no markdown link left`).not.toMatch(
      /href="(?!https:\/\/github\.com\/)[^"]*\.md(#[^"]*)?"/
    )
  }
})

/** The file that an address on a page leads to, and the anchor in it. Another host answers nothing. */
function targetOf(page: Page, href: string): { file: string; anchor?: string } | undefined {
  if (/^(https?:|mailto:)/.test(href)) return undefined
  const [path, anchor] = href.split('#')
  const from = posix.join('/', page.path)
  const to = path === '' ? from : posix.join(from, path)
  return { file: to.endsWith('/') ? `${to}index.html` : to, anchor }
}

test('#266 every link of the site leads to a file and to a place in it', () => {
  const read = new Map<string, string>()
  const wrong: string[] = []
  for (const page of pages) {
    for (const [, href] of page.html.matchAll(/(?:href|src)="([^"]*)"/g)) {
      const target = targetOf(page, href)
      if (target === undefined) continue
      const file = join(out, target.file)
      if (!existsSync(file)) {
        wrong.push(`${page.path} links to ${href}`)
        continue
      }
      if (target.anchor === undefined) continue
      if (!read.has(file)) read.set(file, readFileSync(file, 'utf8'))
      if (!read.get(file)?.includes(`id="${target.anchor}"`)) {
        wrong.push(`${page.path} links to ${href}, which has no such place`)
      }
    }
  }
  expect(wrong).toEqual([])
})

test('#266 the sitemap and robots name the pages, and an id stands once on a page', () => {
  const sitemap = readFileSync(join(out, 'sitemap.xml'), 'utf8')
  for (const page of pages) {
    expect(sitemap).toContain(`<loc>${BASE}${page.path}</loc>`)
    const ids = [...page.html.matchAll(/ id="([^"]+)"/g)].map(([, id]) => id)
    expect(new Set(ids).size, `${page.path} names each place once`).toBe(ids.length)
  }
  const robots = readFileSync(join(out, 'robots.txt'), 'utf8')
  expect(robots).toContain(`Sitemap: ${BASE}sitemap.xml`)
  expect(existsSync(join(out, '404.html'))).toBe(true)
  expect(existsSync(join(out, '.nojekyll'))).toBe(true)
})

test('#266 a page that moved into docs/ is found at its old address', () => {
  for (const old of ['try/', 'deployment/', 'adr/0003-postgresql-datastore-job-queue/']) {
    const html = readFileSync(join(out, old, 'index.html'), 'utf8')
    expect(html).toContain(`<link rel="canonical" href="${BASE}docs/${old}">`)
    const to = html.match(/http-equiv="refresh" content="0; url=([^"]+)"/)?.[1] ?? ''
    expect(existsSync(join(out, old, to, 'index.html')), `${old} leads to ${to}`).toBe(true)
  }
  // The browser edition of the product stands there on the public site.
  expect(existsSync(join(out, 'demo'))).toBe(false)
})

test('#266 a page needs no other host and nothing that a strict policy refuses', () => {
  for (const page of pages) {
    expect(page.html, page.path).not.toMatch(/<[^>]+ style="/)
    expect(page.html, page.path).not.toMatch(
      /<style|<script(?![^>]*(?: src=|application\/ld\+json))/
    )
    expect(page.html, page.path).not.toMatch(/<(?:script|img|source)[^>]+(?:src|srcset)="https?:/)
    expect(page.html, page.path).not.toMatch(/<link rel="stylesheet"[^>]+href="https?:/)
  }
  for (const name of ['landing.css', 'docs.css']) {
    expect(readFileSync(join(out, 'assets', name), 'utf8')).not.toMatch(/url\("?https?:|@import/)
  }
})

test('#266 every page of the guide is there as Markdown, and llms.txt names them', () => {
  const list = readFileSync(join(out, 'llms.txt'), 'utf8')
  const links = [...list.matchAll(/\]\(([^)]+)\)/g)].map(([, url]) => url)
  expect(links.length).toBeGreaterThan(35)
  for (const url of links) {
    expect(existsSync(join(out, url.slice(BASE.length))), url).toBe(true)
  }
  for (const page of pages.filter((one) => one.text !== undefined)) {
    expect(page.text, page.path).toMatch(/^# \S/)
    expect(page.text, `${page.path} has no relative link`).not.toMatch(
      /\]\((?!https?:|mailto:|#)[^)\s]+\)/
    )
  }
  expect(readFileSync(join(out, 'llms-full.txt'), 'utf8')).toContain('# Your first form')
  const document = JSON.parse(readFileSync(join(out, 'openapi.json'), 'utf8'))
  expect(document.openapi).toMatch(/^3\.1/)
})

test('#266 the search knows the sections of the guide', () => {
  const sections = JSON.parse(
    readFileSync(join(out, 'assets', 'search.json'), 'utf8')
  ) as string[][]
  const addresses = sections.map(([, , address]) => address)
  expect(addresses).toContain('docs/routing/#reminders-and-escalation')
  expect(addresses).toContain('docs/reference/requests/#readInstance')
  for (const address of addresses) {
    const [path, anchor] = address.split('#')
    const html = readFileSync(join(out, path, 'index.html'), 'utf8')
    if (anchor !== undefined) expect(html, address).toContain(`id="${anchor}"`)
  }
})

test('#266 DX-1 the reference shows every operation of the OpenAPI document once', () => {
  const document = JSON.parse(readFileSync(join(out, 'openapi.json'), 'utf8'))
  const operations = operationsOf(document) as { id: string; part: string }[]
  const index = readFileSync(join(out, 'docs/reference/index.html'), 'utf8')
  for (const { id, part } of operations) {
    const html = readFileSync(join(out, 'docs/reference', part, 'index.html'), 'utf8')
    expect(html.split(`<h2 id="${id}">`), id).toHaveLength(2)
    expect(index, id).toContain(`${part}/#${id}"`)
  }
  const first = readFileSync(join(out, 'index.html'), 'utf8')
  expect(first).toContain(`<a href="docs/reference/">${operations.length} API operations</a>`)
})

test('#266 the reference leaves out the ids that the document keeps for its authors', () => {
  expect(clean('Reads the log (I4, AC-1) for `org` (I8, `MVP.md` 5.6).')).toBe(
    'Reads the log for `org`.'
  )
  expect(clean('A row (one for each step) stays.')).toBe('A row (one for each step) stays.')
  for (const page of pages.filter((one) => one.path.startsWith('docs/reference/'))) {
    expect(page.html, page.path).not.toMatch(/\((?:I\d+|[A-Z]{2}-\d+|ADR \d{4})[,)]/)
  }
})

test('#266 DR-1 the travel form of the first page answers what the engine and the terminal answer', () => {
  const trip = { starter: 'monica', region: 'Domestic', total: 2000 }
  const states = (change: object) => stopsOf({ ...trip, ...change }).map((stop) => stop.state)
  expect(states({})).toEqual(['goes', 'goes', 'skipped', 'skipped'])
  expect(states({ total: 2050 })).toEqual(['goes', 'goes', 'skipped', 'goes'])
  expect(states({ region: 'International' })).toEqual(['goes', 'goes', 'goes', 'skipped'])
  expect(states({ starter: 'margaret' })).toEqual(['goes', 'nobody', 'skipped', 'skipped'])
  expect(summaryOf(trip)).toBe('This trip takes 2 of 4 steps: Request, Manager approval.')
  for (const starter of STARTERS) {
    for (const region of REGIONS) {
      const own = { starter, region, total: 3200 }
      const answer = {
        flow: 'travel',
        version: '2',
        actor: starter,
        now: 0,
        ...ask(own),
      } as unknown as Parameters<typeof dryRunLines>[1]
      const printed = dryRunLines('travel-authorization', answer, nameOf)
      // The page asks who, where and how much, so a terminal also says what a submit still needs.
      expect(terminalOf(own)).toBe(
        printed
          .filter(
            (line: string) => !/^(?:(?:email|timer): |a submit would be refused: )/.test(line)
          )
          .join('\n')
      )
    }
  }
  // The trip that the agent sends is whole, so the page leaves out nothing about it.
  expect(submitRefusal(definition as FlowDefinition, TRIP, AGENT)).toBeUndefined()
  const first = readFileSync(join(out, 'index.html'), 'utf8')
  for (const starter of STARTERS) expect(first).toContain(`<option value="${starter}"`)
  for (const region of REGIONS) expect(first).toContain(`value="${region}"`)
})

test('#266 AS-2 the agent of the first page sends a request, may not approve it, and the log names who did what', () => {
  const desk = send()
  expect(desk.instance.currentStep).toBe('manager_approval')
  const refused = take(desk, AGENT)
  expect(refused.refused).toBe('step manager_approval: travel-assistant is not an assignee')
  expect(refused.desk.log).toHaveLength(2)
  const decided = approve(desk, PERSON)
  expect(decided.refused).toBeUndefined()
  expect(decided.desk.instance.currentStep ?? null).toBeNull()
  expect(decided.desk.log.map(({ actor, type }) => `${actor} ${type}`)).toEqual([
    `${AGENT} instance.started@1`,
    `${AGENT} instance.submitted@1`,
    `${PERSON} step.claimed@1`,
    `${PERSON} step.completed@1`,
  ])
  // The command line prints the dry run in these words.
  const answer = {
    flow: 'travel',
    version: '2',
    actor: AGENT,
    now: 0,
    ...ask({ starter: ASKER, region: String(TRIP.region), total: Number(TRIP.total) }),
  } as unknown as Parameters<typeof dryRunLines>[1]
  const words = dryRunLines('travel-authorization', answer, nameOf)
  const [first, , last] = turns(desk)
  expect(first.text.split('\n').slice(-2)).toEqual(
    words.filter((line: string) => line.includes('skipped when'))
  )
  expect(first.text).toContain(`as ${AGENT_NAME}`)
  expect(last.text).toContain(`task claim ${NUMBER}`)
  const html = readFileSync(join(out, 'index.html'), 'utf8')
  expect(html).toContain('403 step manager_approval: travel-assistant is not an assignee')
})

test('#266 the six months of the first page name the forms of the demo and their steps', () => {
  const { forms, requests } = JSON.parse(
    readFileSync(join(out, 'assets', 'university.json'), 'utf8')
  ) as {
    forms: { slug: string; title: string; steps: { key: string }[] }[]
    requests: [number, [number, number, number][]][]
  }
  expect(forms.map(({ slug, title }) => `${slug} ${title}`)).toEqual(
    Object.values(FLOWS).map(({ key, title }) => `${key} ${title}`)
  )
  for (const [form, stays] of requests) {
    for (const [at, from, to] of stays) {
      expect(at).toBeLessThan(forms[form].steps.length)
      expect(to < 0 || to >= from).toBe(true)
    }
  }
  expect(readFileSync(join(out, 'index.html'), 'utf8')).toContain(
    `${requests.length} requests on ${forms.length} forms`
  )
})

/** The text of the code block with this label on the first page. */
function shown(label: string): string {
  const html = readFileSync(join(out, 'index.html'), 'utf8')
  const code = html.split(`aria-label="${label}"`)[1].match(/<code>([\s\S]*?)<\/code>/)?.[1] ?? ''
  return plain(code)
}

const pageOf = (path: string) => pages.find((page) => page.path === path) as Page

function plain(html: string): string {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
}

test('#266 DX-3 the failed test on the first page is what the command prints for the form beside it', () => {
  const folder = mkdtempSync(join(tmpdir(), 'coforms-shown-'))
  try {
    const form = readFileSync(join(REPO, 'examples', 'time-off.flow.ts'), 'utf8')
    const changed = form.replace("{ var: 'days' }, 2]", "{ var: 'days' }, 5]")
    // The page shows the step with the line before and after the change.
    const rows = pageOf('')
      .html.split('aria-label="The manager step in TypeScript"')[1]
      .split('</code>')[0]
      .split('<span class="row')
      .slice(1)
      .map((row) => `    ${plain(row.slice(row.indexOf('>') + 1).trimEnd()).slice(2)}`)
    const step = (skip: number) =>
      rows.filter((_, index) => index < 5 || index === skip || index === 8).join('\n')
    expect(form).toContain(step(5))
    expect(form).toContain(step(6))
    expect(changed).toContain(step(7))
    writeFileSync(join(folder, 'time-off.flow.ts'), changed)
    const cases = readFileSync(join(REPO, 'examples', 'time-off.cases.json'), 'utf8')
    writeFileSync(join(folder, 'time-off.cases.json'), cases)
    const run = spawnSync(process.execPath, [join(REPO, 'cli', 'main.ts'), 'flow', 'test'], {
      cwd: folder,
      encoding: 'utf8',
    })
    expect(run.status).toBe(1)
    expect(`$ coforms flow test\n${run.stdout.trimEnd()}`).toBe(
      shown('The output of a failed test')
    )
    writeFileSync(join(folder, 'time-off.flow.ts'), form)
    const holds = spawnSync(process.execPath, [join(REPO, 'cli', 'main.ts'), 'flow', 'test'], {
      cwd: folder,
      encoding: 'utf8',
    })
    expect(holds.status).toBe(0)
    expect(`$ coforms flow test\n${holds.stdout.trimEnd()}`).toBe(
      shown('The output of a test that holds')
    )
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

test('#300 every repository link of the site names a file that exists', () => {
  const repository = 'https://github.com/4esv/coforms'
  for (const page of pages) {
    const html = readFileSync(join(out, page.path, 'index.html'), 'utf8')
    for (const match of html.matchAll(/href="([^"#]+)(#[^"]*)?"/g)) {
      const file = match[1].match(`^${repository}/(?:blob|tree)/main/(.*)$`)?.[1]
      if (file === undefined) continue
      expect(existsSync(join(REPO, file)), `${page.path} links to ${file}`).toBe(true)
    }
  }
})

test('#266 every picture of the site is written, has words for it, and has a size', () => {
  for (const page of pages) {
    for (const [, url] of page.html.matchAll(/(?:src|srcset)="([^"]+)"/g)) {
      expect(existsSync(join(out, page.path, url)), `${page.path} shows ${url}`).toBe(true)
    }
    for (const [image] of page.html.matchAll(/<img [^>]*>/g)) {
      expect(image, page.path).toMatch(/alt="[^"]{20,}"/)
      expect(image, page.path).toMatch(/width="\d+" height="\d+"/)
    }
  }
})

test('#300 a block that scrolls takes the keyboard focus', () => {
  for (const page of pages) {
    expect(
      page.html.match(/<pre>|(?<!<div class="table(?: stack)?" tabindex="0">)<table>/),
      page.path
    ).toBe(null)
  }
})

test('#300 the text comes before the sidebar, so a phone shows it first', () => {
  for (const page of pages.filter((one) => one.path !== '')) {
    expect(page.html.indexOf('<main '), page.path).toBeLessThan(page.html.indexOf('<aside '))
  }
})

test('#300 the site names the product CoForms', () => {
  for (const page of pages) {
    expect(page.html, page.path).toContain('<meta property="og:site_name" content="CoForms">')
    expect(page.html, page.path).toMatch(/<a class="brand"[^>]*>.*CoForms<\/a>/)
  }
})
