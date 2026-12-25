#!/usr/bin/env node
// Issue #266, DE-1, DE-5, MVP.md 11.6: the public site. The first page says
// what CoForms is (tools/website/landing.mjs), `docs/` holds the user
// documentation, the API reference from `api/openapi.yaml`, the charter
// documents and the ADRs, and each of them is there as Markdown too, for an
// agent that reads instead of looks. Every page has the metadata that a search
// engine and a link preview read. The pages are whole without a script, load
// nothing from another host and need no inline script or style, so a strict
// content security policy serves them. Links are relative: the site works under
// any path. `node tools/site.mjs [out]` writes it; the unit test builds it into
// a temporary directory.

import { cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { marked } from 'marked'
import { parse as parseYaml } from 'yaml'
import { landingScript } from './website/bundle.mjs'
import { highlight } from './website/highlight.mjs'
import { escapeHtml, linkTo, MARK } from './website/html.mjs'
import { landingBody } from './website/landing.mjs'
import { operationsOf, referenceIndex, referencePages } from './website/reference.mjs'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const REPOSITORY_URL = 'https://github.com/4esv/coforms'
/** The address of the site, for what has to name it whole: canonical links, previews and the sitemap. */
const DEFAULT_BASE_URL = 'https://coforms.aesv.io/'
const DEFAULT_DEMO_URL = 'https://coforms.aesv.io/demo/'
const SITE_NAME = 'CoForms'
const TITLE_LIMIT = 70
const DESCRIPTION_LIMIT = 160
const FONTS = ['400', '500', '600', '700'].map((weight) => `figtree-latin-${weight}-normal.woff2`)

/** The user documentation by the part of the guide, in reading order: source under docs/, name in the sidebar. */
const PARTS = [
  [
    'Start',
    [
      ['index.md', 'Overview'],
      ['first-form.md', 'Your first form'],
      ['try.md', 'Try the demo'],
      ['concepts.md', 'Concepts'],
      ['limits.md', 'What it does not do'],
    ],
  ],
  [
    'Use it',
    [
      ['acting.md', 'Act on work'],
      ['board.md', 'Lists and reports'],
      ['away.md', 'When somebody is away'],
      ['realtime-offline.md', 'Realtime and offline'],
    ],
  ],
  [
    'Make forms',
    [
      ['builder.md', 'Build a form'],
      ['forms.md', 'Fields and conditions'],
      ['routing.md', 'Who a step goes to'],
      ['group-decisions.md', 'Group decisions'],
      ['connectors.md', 'Connections'],
    ],
  ],
  [
    'Run it',
    [
      ['quick-setup.md', 'Set it up locally'],
      ['demo.md', 'A demo server'],
      ['deployment.md', 'Deployment'],
      ['operations.md', 'Operations'],
      ['security.md', 'Security and privacy'],
    ],
  ],
  [
    'Forms as code',
    [
      ['flow-files.md', 'A form as a file'],
      ['test-a-flow.md', 'Test a form'],
      ['rules.md', 'Rules in TypeScript'],
      ['cli.md', 'Command line'],
    ],
  ],
  [
    'API and agents',
    [
      ['api.md', 'Use the API'],
      ['agents.md', 'Agents'],
      ['mcp.md', 'Use an AI assistant'],
      ['reference', 'API reference'],
    ],
  ],
]
const GUIDE = PARTS.flatMap(([, pages]) => pages)

/** The documents of the project, after the guide. */
const PROJECT = [
  ['MVP.md', 'mvp', 'Scope'],
  ['STORIES.md', 'stories', 'Acceptance tests'],
  ['CHANGELOG.md', 'changelog', 'Changelog'],
  ['CONTRIBUTING.md', 'contributing', 'Contributing'],
]

/**
 * Build the site into `outDir`. `baseUrl` is the address it is served at and
 * `demoUrl` the address of the browser edition. Returns the pages it wrote, so
 * a test can check each one.
 */
export async function buildSite({
  outDir,
  baseUrl = DEFAULT_BASE_URL,
  demoUrl = DEFAULT_DEMO_URL,
} = {}) {
  if (outDir === undefined) throw new Error('buildSite needs outDir')
  const root = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`
  const document = parseYaml(readFileSync(join(REPO, 'api', 'openapi.yaml'), 'utf8'))
  const sources = collectSources(document)
  const site = { root, demoUrl, sources, byFile: new Map(sources.map((one) => [one.file, one])) }
  const pages = [
    await landing(site, operationsOf(document).length),
    ...sources.map((source) => renderPage(source, site)),
  ]
  const write = (path, text) => {
    mkdirSync(dirname(join(outDir, path)), { recursive: true })
    writeFileSync(join(outDir, path), text)
  }
  for (const page of pages) {
    write(`${page.path}index.html`, page.html)
    if (page.text !== undefined) write(markdownPath(page.path), page.text)
  }
  // The guide stood at the root before the site had a first page.
  for (const page of pages) {
    const before = page.path.replace(/^docs\//, '')
    // `demo/` is the address of the browser edition, which a host puts beside these files.
    if (page.isNew || before === '' || before === 'demo/') continue
    write(`${before}index.html`, moved(page, before))
  }
  cpSync(join(REPO, 'docs', 'assets'), join(outDir, 'assets'), { recursive: true })
  const website = (name) => readFileSync(join(REPO, 'tools', 'website', name), 'utf8')
  for (const name of ['landing', 'docs']) {
    write(`assets/${name}.css`, `${website('base.css')}\n${website(`${name}.css`)}`)
  }
  write('assets/docs.js', website('docs.js'))
  write('assets/landing.js', await landingScript())
  const theme = join(REPO, 'node_modules', '@astryxdesign', 'theme-neutral', 'fonts')
  for (const font of [...FONTS, 'figtree.LICENSE.txt']) {
    cpSync(join(theme, font), join(outDir, 'assets', 'fonts', font), { recursive: true })
  }
  cpSync(join(REPO, 'interface/web/public/assets/icon.svg'), join(outDir, 'assets', 'icon.svg'))
  write('assets/search.json', JSON.stringify(sources.flatMap(searchEntries)))
  cpSync(join(REPO, 'api', 'openapi.yaml'), join(outDir, 'openapi.yaml'))
  write('openapi.json', JSON.stringify(document))
  write('assets/university.json', website('university.json'))
  write('llms.txt', llms(site))
  write('llms-full.txt', llmsFull(site))
  write('sitemap.xml', sitemap(pages))
  write('robots.txt', `User-agent: *\nAllow: /\nSitemap: ${root}sitemap.xml\n`)
  write('404.html', notFound(root))
  write('.nojekyll', '')
  return pages
}

/** `docs/try/` is there as `docs/try.md`, and `docs/` as `docs/index.md`. */
const markdownPath = (path) => (path === 'docs/' ? 'docs/index.md' : `${path.slice(0, -1)}.md`)

/** The first page: what CoForms is, for a person who has never heard of it. */
async function landing(site, operations) {
  // The page answers with the engine, which is TypeScript with `.js` specifiers.
  await import('./harness/ts-resolve.ts')
  const route = await import('./website/route.ts')
  const agent = await import('./website/agent.ts')
  const university = JSON.parse(
    readFileSync(join(REPO, 'tools', 'website', 'university.json'), 'utf8')
  )
  const title = 'CoForms: forms and approvals on your own server'
  const description =
    'Free, open source forms with approval workflows, on your own server. Build a form in the browser or as a file, and see who has a request and why.'
  const html = shell({
    site,
    path: '',
    title,
    shareTitle: title,
    description,
    styles: 'landing',
    script: '<script type="module" src="assets/landing.js"></script>',
    jsonLd: homeJsonLd(site.root, description),
    body: `<a class="skip" href="#content">Skip to content</a>\n${landingBody({ route, agent, university, demoUrl: site.demoUrl, counts: { operations } })}`,
  })
  return { path: '', url: site.root, title: SITE_NAME, description, html, isNew: true }
}

/** Every page of the documentation: the guide, the reference, the project's documents and the ADRs. */
function collectSources(document) {
  const docs = join(REPO, 'docs')
  const guide = GUIDE.flatMap(([file, nav]) => {
    if (file === 'reference') return referenceSources(document)
    const path = file === 'index.md' ? 'docs/' : `docs/${file.slice(0, -3)}/`
    return [source(join(docs, file), path, 'guide', nav)]
  })
  const project = PROJECT.map(([file, name, nav]) =>
    source(join(REPO, file), `docs/${name}/`, 'project', nav)
  )
  const adrPages = readdirSync(join(docs, 'adr'))
    .filter((name) => /^\d{4}-.*\.md$/.test(name) && !name.startsWith('0000-'))
    .sort()
    .map((name) => source(join(docs, 'adr', name), `docs/adr/${name.slice(0, -3)}/`, 'adr'))
  return [...guide, ...project, adrIndex(adrPages), ...adrPages]
}

/** Read one Markdown source and its title. */
function source(file, path, section, nav) {
  const markdown = readFileSync(file, 'utf8')
  const title = (markdown.match(/^#\s+(.+?)\s*$/m) ?? [])[1] ?? relative(REPO, file)
  const isNew = ['docs/first-form/', 'docs/agents/', 'docs/limits/'].includes(path)
  return { file, path, section, nav: nav ?? title, title: plainText(title), markdown, isNew }
}

/** The pages of the API reference. They have no file of their own: the OpenAPI document is the source. */
function referenceSources(document) {
  const file = join(REPO, 'api', 'openapi.yaml')
  const index = referenceIndex(document)
  const intro = `Every operation of the HTTP API, written from its [OpenAPI document](${REPOSITORY_URL}/blob/main/api/openapi.yaml). [Use the API](../docs/api.md) shows how to sign in and send a request.`
  const first = {
    file: join(REPO, 'api', 'reference.md'),
    edit: relative(REPO, file),
    path: 'docs/reference/',
    section: 'guide',
    nav: 'API reference',
    title: 'API reference',
    isNew: true,
    markdown: `# API reference\n\n<!-- description: All ${index.count} operations of the CoForms HTTP API, by part: requests, forms, the inbox, reports, people and access, with parameters, bodies and answers. -->\n\n${intro}\n`,
    more: index,
  }
  const pages = referencePages(document).map((page) => ({
    file: `${file}#${page.path}`,
    edit: relative(REPO, file),
    path: page.path,
    section: 'reference',
    nav: page.name,
    title: page.name,
    isNew: true,
    markdown: `${page.markdown.replace(/^# .*\n/, (heading) => `${heading}\n<!-- description: The CoForms API for ${page.name.toLowerCase()}. ${page.about} -->\n`)}`,
    whole: page,
  }))
  return [first, ...pages]
}

/** The ADR index page, built from the ADR sources. */
function adrIndex(adrPages) {
  const dir = join(REPO, 'docs', 'adr')
  const rows = adrPages
    .map((page) => {
      const later = /^\| Status \| Superseded by ADR (\d{4}) \|$/m.exec(page.markdown)?.[1]
      const note = later === undefined ? '' : `, replaced by ${later}`
      return `- [${page.title}](${relative(dir, page.file)})${note}`
    })
    .join('\n')
  const markdown = `# Architecture decisions\n\n<!-- description: The accepted architecture decision records of CoForms, each with its context, the decision and its consequences: the store, the identity broker, the event model, realtime, local drafts, the rules sandbox and more. -->\n\nEach decision applies until a later record changes it. The records are numbered in the order they were accepted.\n\n${rows}\n`
  return {
    file: join(dir, 'index.md'),
    path: 'docs/adr/',
    section: 'adr',
    nav: 'Architecture decisions',
    edit: 'tree/main/docs/adr',
    title: 'Architecture decisions',
    markdown,
  }
}

/** The whole description that an author wrote, for a reader without a limit. */
function aboutOf(markdown) {
  const explicit = markdown.match(/<!--\s*description:\s*([\s\S]*?)\s*-->/)
  return (explicit?.[1] ?? firstParagraph(markdown)).replace(/\s+/g, ' ')
}

const withoutComments = (markdown) => markdown.replace(/<!--\s*description:[\s\S]*?-->\s*/g, '')

/** Render one page of the documentation: its Markdown inside the layout. */
function renderPage(src, site) {
  const description = descriptionOf(src.markdown)
  const headings = []
  const renderer = new marked.Renderer()
  const seen = new Set()
  renderer.heading = function ({ tokens, depth }) {
    const text = this.parser.parseInline(tokens)
    const plain = plainText(text)
    let id = slugOf(plain)
    while (seen.has(id)) id = `${id}-again`
    seen.add(id)
    if (depth === 1) return `<h1 id="${id}">${text}</h1>\n`
    headings.push({ id, text: plain, depth })
    const inner = /<a /.test(text) ? text : `<a class="anchor" href="#${id}">${text}</a>`
    return `<h${depth} id="${id}">${inner}</h${depth}>\n`
  }
  renderer.link = function ({ href, title, tokens }) {
    const text = this.parser.parseInline(tokens)
    const target = rewriteHref(href, src, site)
    const titleAttr = title ? ` title="${escapeHtml(title)}"` : ''
    const rel = /^https?:\/\//.test(target) ? ' rel="noopener"' : ''
    return `<a href="${escapeHtml(target)}"${titleAttr}${rel}>${text}</a>`
  }
  renderer.code = ({ text, lang }) =>
    `<div class="block"><pre tabindex="0"><code>${highlight(text, lang ?? 'text')}</code></pre></div>\n`
  let body
  if (src.whole === undefined) {
    body = marked
      .parse(withoutComments(src.markdown), { renderer, gfm: true, async: false })
      .replace(/<table>[\s\S]*?<\/table>/g, tableOf)
      // A page names a picture from docs/, and stands deeper on the site.
      .replace(/(src|srcset)="assets\//g, `$1="${linkTo(src.path, 'assets/')}`)
    if (src.more !== undefined) {
      headings.push(...src.more.headings)
      body += src.more.body.replace(
        /href="(docs\/[^"]*)"/g,
        (_, to) => `href="${linkTo(src.path, to)}"`
      )
    }
  } else {
    body = src.whole.body
    headings.push(...src.whole.headings)
  }
  const url = `${site.root}${src.path}`
  const pageTitle = src.path === 'docs/' ? 'CoForms documentation' : `${src.title} · ${SITE_NAME}`
  const html = docsLayout({ src, body, headings, description, url, pageTitle, site })
  return { ...src, description, url, html, text: markdownOf(src, site) }
}

/**
 * A table scrolls on a narrow screen, so it takes the focus. One with more than
 * two columns becomes a list there, so each cell carries the name of its column.
 */
function tableOf(table) {
  const names = [...table.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map(([, name]) => plainText(name))
  if (names.length < 3) return `<div class="table" tabindex="0">${table}</div>`
  const rows = table.replace(/<tr>[\s\S]*?<\/tr>/g, (row) => {
    let at = 0
    return row.replace(/<td/g, () => `<td data-name="${escapeHtml(names[at++] ?? '')}"`)
  })
  return `<div class="table stack" tabindex="0">${rows}</div>`
}

/** The page as Markdown: whole addresses, and the Markdown of the page where a link goes to one. */
function markdownOf(src, site) {
  const body = withoutComments(
    src.more === undefined ? src.markdown : `${src.markdown}\n${src.more.markdown}\n`
  )
  const pictures = body
    .replace(/<picture>[\s\S]*?alt="([^"]*)"[\s\S]*?<\/picture>/g, '(Picture: $1)')
    .replace(/<img [^>]*alt="([^"]*)"[^>]*>/g, '(Picture: $1)')
  return pictures.replace(/(\]\()([^)\s]+)(\))/g, (_, before, href, after) => {
    if (/^(https?:|mailto:|#)/.test(href)) return `${before}${href}${after}`
    const [path, anchor] = href.split('#')
    const page = site.byFile.get(resolve(dirname(src.file), path))
    const to =
      page === undefined ? repositoryUrl(href, src) : `${site.root}${markdownPath(page.path)}`
    return `${before}${to}${page !== undefined && anchor ? `#${anchor}` : ''}${after}`
  })
}

/** The sections of a page for the search: title, heading, address, text. */
function searchEntries(src) {
  // The decisions and the acceptance tests are for people who change the product.
  const first = src.section === 'adr' || /docs\/(mvp|stories|changelog)\/$/.test(src.path)
  if (src.whole !== undefined) {
    return src.whole.headings.map((one) => [
      src.title,
      one.text,
      `${src.path}#${one.id}`,
      src.whole.about,
    ])
  }
  const seen = new Set()
  const sections = [{ heading: '', anchor: '', lines: [] }]
  let fenced = false
  for (const line of withoutComments(src.markdown).split('\n')) {
    if (line.startsWith('```')) fenced = !fenced
    const heading = fenced ? null : /^(#{1,4})\s+(.*)$/.exec(line)
    if (heading === null) sections.at(-1).lines.push(line)
    else if (heading[1].length > 1) {
      const text = plainText(heading[2])
      let id = slugOf(text)
      while (seen.has(id)) id = `${id}-again`
      seen.add(id)
      sections.push({ heading: text, anchor: `#${id}`, lines: [] })
    }
  }
  return (first ? sections.slice(0, 1) : sections).map(({ heading, anchor, lines }) => [
    src.title,
    heading,
    `${src.path}${anchor}`,
    plainText(
      lines
        .join(' ')
        .replace(/^```\w*/gm, ' ')
        .replace(/[|`]|-{3,}/g, ' ')
        .replace(/\s+/g, ' ')
    ).slice(0, 1200),
  ])
}

/** The description: the `<!-- description: -->` comment, or the first paragraph. */
function descriptionOf(markdown) {
  return truncate(aboutOf(markdown), DESCRIPTION_LIMIT)
}

function firstParagraph(markdown) {
  const lines = markdown.replace(/<!--[\s\S]*?-->/g, '').split('\n')
  const paragraph = []
  let seenHeading = false
  for (const line of lines) {
    if (/^#/.test(line)) {
      seenHeading = true
      continue
    }
    if (!seenHeading) continue
    if (line.trim() === '' || /^[>|\-*`\d]/.test(line.trim())) {
      if (paragraph.length > 0) break
      continue
    }
    paragraph.push(line.trim())
  }
  return plainText(paragraph.join(' '))
}

function truncate(text, limit) {
  if (text.length <= limit) return text
  const cut = text.slice(0, limit - 1)
  const space = cut.lastIndexOf(' ')
  return `${cut.slice(0, space > 40 ? space : cut.length).replace(/[,;:]$/, '')}…`
}

/** Markdown inline syntax to plain text, for titles and descriptions. */
function plainText(text) {
  return text
    .replace(/<[^>]+>/g, '')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\*\*([^*]*)\*\*/g, '$1')
    .replace(/\*([^*]*)\*/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim()
}

function slugOf(text) {
  return (
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s-]/gu, '')
      .trim()
      .replace(/\s+/g, '-') || 'section'
  )
}

/**
 * Rewrite a Markdown link: a relative `.md` link to a page of the site becomes
 * its address, a relative link to any other repository file becomes its GitHub
 * URL, and anything else stays.
 */
function rewriteHref(href, src, site) {
  if (/^(https?:|mailto:|#)/.test(href)) return href
  const [path, anchor] = href.split('#')
  const page = site.byFile.get(resolve(dirname(src.file), path))
  if (page === undefined) return repositoryUrl(href, src)
  return linkTo(src.path, `${page.path}${anchor ? `#${anchor}` : ''}`)
}

function repositoryUrl(href, src) {
  const [path, anchor] = href.split('#')
  const repoPath = relative(REPO, resolve(dirname(src.file), path))
  if (repoPath.startsWith('..')) {
    throw new Error(`${relative(REPO, src.file)} links outside the repository: ${href}`)
  }
  const kind = /\.[^/]+$/.test(repoPath) ? 'blob' : 'tree'
  return `${REPOSITORY_URL}/${kind}/main/${repoPath}${anchor ? `#${anchor}` : ''}`
}

/** The HTML document around any page: what a browser, a search engine and a link preview need. */
function shell({ site, path, title, shareTitle, description, styles, script, jsonLd, body, text }) {
  const url = `${site.root}${path}`
  const to = (target) => linkTo(path, target)
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(truncate(title, TITLE_LIMIT))}</title>
<meta name="description" content="${escapeHtml(description)}">
<link rel="canonical" href="${escapeHtml(url)}">
<meta name="robots" content="index, follow">
<meta name="theme-color" content="#1f56b5">
<meta property="og:type" content="${path === '' ? 'website' : 'article'}">
<meta property="og:site_name" content="${SITE_NAME}">
<meta property="og:title" content="${escapeHtml(shareTitle)}">
<meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:url" content="${escapeHtml(url)}">
<meta property="og:image" content="${escapeHtml(site.root)}assets/social.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="The CoForms inbox: requests by due date, and the chosen one with the buttons to decide.">
<meta property="og:locale" content="en_US">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" type="image/svg+xml" href="${to('assets/icon.svg')}">
<link rel="preload" as="font" type="font/woff2" crossorigin href="${to('assets/fonts/figtree-latin-400-normal.woff2')}">
<link rel="stylesheet" href="${to(`assets/${styles}.css`)}">
${text === undefined ? '' : `<link rel="alternate" type="text/markdown" href="${to(text)}">\n`}<link rel="sitemap" type="application/xml" href="${to('sitemap.xml')}">
<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>
${script}
</head>
<body data-root="${to('')}">
${body}
</body>
</html>
`
}

/** One page of the documentation: the bar, the text, the parts of the page and the map. */
function docsLayout({ src, body, headings, description, pageTitle, site }) {
  const to = (target) => linkTo(src.path, target)
  const breadcrumbs = [
    { name: SITE_NAME, item: site.root },
    { name: 'Documentation', item: `${site.root}docs/` },
  ]
  if (src.section === 'adr' && src.path !== 'docs/adr/') {
    breadcrumbs.push({ name: 'Architecture decisions', item: `${site.root}docs/adr/` })
  }
  if (src.path !== 'docs/') breadcrumbs.push({ name: src.title, item: `${site.root}${src.path}` })
  const shown = headings.filter((one) => one.depth <= 3)
  const parts =
    shown.length < 2
      ? ''
      : `<nav class="parts" aria-label="On this page"><h2>On this page</h2><ul>${shown
          .map(
            (one) =>
              `<li${one.depth === 3 ? ' class="inner"' : ''}><a href="#${one.id}">${escapeHtml(one.text)}</a></li>`
          )
          .join('')}</ul></nav>`
  const edit = src.edit ?? relative(REPO, src.file)
  const editUrl = `${REPOSITORY_URL}/${edit.startsWith('tree/') ? edit : `blob/main/${edit}`}`
  return shell({
    site,
    path: src.path,
    title: pageTitle,
    shareTitle: src.path === 'docs/' ? pageTitle : src.title,
    description,
    styles: 'docs',
    script: `<script type="module" src="${to('assets/docs.js')}"></script>`,
    jsonLd: articleJsonLd(src, `${site.root}${src.path}`, description, breadcrumbs),
    text: markdownPath(src.path),
    body: `<a class="skip" href="#content">Skip to content</a>
<header class="bar"><div class="wide">
<a class="menu" id="menu" href="#pages">Menu</a>
<a class="brand" href="${to('')}">${MARK}${SITE_NAME}</a>
<button class="find" id="find" type="button" hidden>Search <kbd>/</kbd></button>
<nav aria-label="Primary"><a href="${to('docs/')}">Docs</a><a href="${escapeHtml(site.demoUrl)}">Demo</a><a href="${REPOSITORY_URL}" rel="noopener">GitHub</a></nav>
</div></header>
<div class="page">
<main id="content" class="content">
<article>
${body}</article>
${pager(src, site)}<footer class="foot">
<p><a href="${to(markdownPath(src.path))}">This page as Markdown</a>. <a href="${escapeHtml(editUrl)}" rel="noopener">Its source on GitHub</a>. CoForms is open source under the MIT license.</p>
</footer>
</main>
<aside class="side" id="pages" aria-label="Documentation">
<p class="out"><a href="${escapeHtml(site.demoUrl)}">Demo</a> <a href="${REPOSITORY_URL}" rel="noopener">GitHub</a></p>
${navigation(src, site)}
</aside>
${parts}
</div>
<dialog id="search-box" aria-label="Search the documentation">
<input id="search-text" type="search" role="combobox" aria-expanded="true" aria-controls="results" aria-label="Search the documentation" placeholder="Search the documentation" autocomplete="off" spellcheck="false">
<ul class="results" id="results" role="listbox" aria-label="Results"></ul>
<p class="none" id="none">Type a word, such as reminder, grant or backup.</p>
</dialog>`,
  })
}

/** The page before and the page after in the guide, so it reads from start to end. */
function pager(current, site) {
  const guide = site.sources.filter((one) => one.section === 'guide')
  const at = guide.indexOf(current)
  if (at < 0) return ''
  const link = (page, rel, words) =>
    page === undefined
      ? ''
      : `<a rel="${rel}" href="${linkTo(current.path, page.path)}"><span>${words}</span> ${escapeHtml(page.nav)}</a>`
  return `<nav class="pager" aria-label="Pages">${link(guide[at - 1], 'prev', 'Before')}${link(guide[at + 1], 'next', 'Next')}</nav>\n`
}

/** The map: the guide by part and the documents of the project, with the current page marked. */
function navigation(current, site) {
  const docs = join(REPO, 'docs')
  const reference = site.sources.filter((one) => one.section === 'reference')
  const inReference = current.path.startsWith('docs/reference/')
  const groups = [
    ...PARTS.map(([heading, pages]) => [
      heading,
      pages.flatMap(([file]) =>
        file === 'reference'
          ? [
              site.byFile.get(join(REPO, 'api', 'reference.md')),
              ...(inReference ? reference.map((page) => ({ ...page, deep: true })) : []),
            ]
          : [site.byFile.get(join(docs, file))]
      ),
    ]),
    [
      'Project',
      [
        ...PROJECT.map(([file]) => site.byFile.get(join(REPO, file))),
        site.byFile.get(join(docs, 'adr', 'index.md')),
      ],
    ],
  ]
  return groups
    .map(([heading, pages]) => {
      const items = pages
        .map((page) => {
          const here = page.path === current.path ? ' aria-current="page"' : ''
          return `<li${page.deep ? ' class="deep"' : ''}><a href="${linkTo(current.path, page.path)}"${here}>${escapeHtml(page.nav)}</a></li>`
        })
        .join('\n')
      return `<section><h2>${heading}</h2>\n<ul>\n${items}\n</ul>\n</section>`
    })
    .join('\n')
}

/** What an agent reads first (llmstxt.org): what this is, what it is not, and every page as Markdown. */
function llms(site) {
  const list = (pages) =>
    pages
      .map(
        (page) =>
          `- [${page.title}](${site.root}${markdownPath(page.path)}): ${aboutOf(page.markdown)}`
      )
      .join('\n')
  const of = (section) => site.sources.filter((one) => one.section === section)
  const parts = PARTS.map(([heading, pages]) => {
    const own = pages.flatMap(([file]) =>
      file === 'reference'
        ? [site.byFile.get(join(REPO, 'api', 'reference.md')), ...of('reference')]
        : [site.byFile.get(join(REPO, 'docs', file))]
    )
    return `## ${heading}\n\n${list(own)}`
  })
  return `# ${SITE_NAME}

> CoForms is free, open source software (MIT) for forms that several people decide on. It runs on your own server with PostgreSQL. A form is built in the browser or kept as a file with tests, each step goes to the people who have to decide, and everything the interface does is in one HTTP API.

- Version 0.1.0 is released, the main branch is ahead of it, and nobody runs it in production yet.
- A request stands at one step at a time. Several offices can decide on that step at the same time, and there are no branches with steps of their own.
- An agent works for one person with a key of its own, and never decides. It uses the Model Context Protocol (\`POST /mcp\` or \`coforms mcp\`), the HTTP API or the \`coforms\` command, which answers in JSON with \`--json\`.
- The API, the command and the files say flow and instance for what people call a form and a request.
- The API as one OpenAPI 3.1 document: ${site.root}openapi.json
- Every page below in one file: ${site.root}llms-full.txt
- A demo in the browser, with invented data: ${site.demoUrl}

${parts.join('\n\n')}

## Optional

${list([...of('project'), site.byFile.get(join(REPO, 'docs', 'adr', 'index.md'))])}
`
}

/** The guide in one file, in reading order. */
function llmsFull(site) {
  return site.sources
    .filter((one) => one.section === 'guide')
    .map((one) => `<!-- ${site.root}${one.path} -->\n\n${markdownOf(one, site).trim()}\n`)
    .join('\n')
}

/** A page at the address that a page had before, for the links that people already have. */
function moved(page, before) {
  const to = linkTo(before, page.path)
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escapeHtml(page.title)} has moved</title>
<meta name="robots" content="noindex">
<meta http-equiv="refresh" content="0; url=${to}">
<link rel="canonical" href="${escapeHtml(page.url)}">
</head>
<body><p>This page is now at <a href="${to}">${escapeHtml(page.title)}</a>.</p></body>
</html>
`
}

function homeJsonLd(root, description) {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite',
        name: SITE_NAME,
        url: root,
        description,
      },
      {
        '@type': 'SoftwareApplication',
        name: SITE_NAME,
        applicationCategory: 'BusinessApplication',
        operatingSystem: 'Linux, Docker',
        license: 'https://opensource.org/licenses/MIT',
        url: root,
        codeRepository: REPOSITORY_URL,
        description,
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
      },
    ],
  }
}

function articleJsonLd(src, url, description, breadcrumbs) {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'TechArticle',
        headline: src.title,
        description,
        url,
        isPartOf: { '@type': 'WebSite', name: SITE_NAME },
        author: { '@type': 'Organization', name: 'CoForms contributors', url: REPOSITORY_URL },
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: breadcrumbs.map((crumb, index) => ({
          '@type': 'ListItem',
          position: index + 1,
          name: crumb.name,
          item: crumb.item,
        })),
      },
    ],
  }
}

function sitemap(pages) {
  const urls = pages.map((page) => `  <url><loc>${escapeHtml(page.url)}</loc></url>`).join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`
}

/** The answer to an address that does not exist can stand at any depth, so its links are whole paths. */
function notFound(root) {
  const base = new URL(root).pathname
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Page not found · ${SITE_NAME}</title>
<meta name="robots" content="noindex">
<link rel="stylesheet" href="${base}assets/docs.css">
</head>
<body>
<header class="bar"><div class="wide"><a class="brand" href="${base}">${MARK}${SITE_NAME}</a></div></header>
<div class="page"><main class="content"><article><h1>There is no page at this address</h1><p>Go to the <a href="${base}">first page</a> or the <a href="${base}docs/">documentation</a>.</p></article></main></div>
</body>
</html>
`
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const outDir = resolve(process.argv[2] ?? join(REPO, 'site'))
  const baseUrl = process.env.SITE_URL ?? DEFAULT_BASE_URL
  const demoUrl = process.env.SITE_DEMO_URL ?? DEFAULT_DEMO_URL
  const pages = await buildSite({ outDir, baseUrl, demoUrl })
  process.stdout.write(`wrote ${pages.length} pages to ${outDir} for ${baseUrl}\n`)
}
