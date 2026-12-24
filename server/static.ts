// Issue #224, DX-4, I12, ADR 0025: the release server serves the interface at
// the site root, so a person who opens the configured URL reaches the app.
// `pnpm build:web` writes `interface/dist`: one page, and files whose names
// hold their hash, so a browser keeps them for good. Every address that is not
// a file, the API or a route of its own answers the page, because the screens
// have addresses (`/requests/REQ-1042`).
//
// The interface before it stays under `/classic/` until the rebuild is
// complete. It is TypeScript without a build step (ADR 0009), so the server
// strips the types of its modules under `/app` and `/client` on the way out.

import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import type { Context, Hono } from 'hono'
import { pagePolicy } from './guard.js'

/** The content type of an interface asset, or undefined for an unknown extension. */
const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.ts': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
}

/**
 * The directory that holds the interface. A source checkout keeps it beside
 * `server/`; the release image copies `interface/` beside `dist/`
 * (deploy/Dockerfile), so the same module reads both layouts. The build also
 * emits `dist/interface/client/` for the CLI, so the test is the index page and
 * not the directory.
 */
function interfaceDirectory(): string {
  for (const candidate of ['../interface/', '../../interface/']) {
    const path = fileURLToPath(new URL(candidate, import.meta.url))
    if (existsSync(resolve(path, 'app/index.html'))) return path
  }
  return fileURLToPath(new URL('../interface/', import.meta.url))
}

/**
 * Resolve one URL path to a file inside `interface/`, and refuse any path that
 * escapes it or names an extension the interface does not serve (I12, ADR
 * 0009). `/classic/` and `/app/` are the classic index page, `/app/*` is the app and
 * `/client/*` is the generated client, so a module specifier relative to
 * `/app/app.js` finds `/client/client.js`.
 */
function interfaceAsset(urlPath: string): { file: string; type: string } | undefined {
  let path: string
  try {
    path = decodeURIComponent(urlPath)
  } catch {
    return undefined
  }
  if (path.includes('\0')) return undefined
  const relativePath = interfaceRelative(path)
  if (relativePath === undefined) return undefined
  const root = interfaceDirectory()
  const file = resolve(root, relativePath)
  const fromRoot = relative(root, file)
  if (
    fromRoot === '' ||
    fromRoot === '..' ||
    fromRoot.startsWith(`..${sep}`) ||
    isAbsolute(fromRoot)
  ) {
    return undefined
  }
  // A module specifier names the emitted `.js` file (the TypeScript ESM
  // convention). There is no build step (ADR 0009), so the source stands in
  // for its output and the server strips its types below.
  const candidate =
    !existsSync(file) && file.endsWith('.js') ? `${file.slice(0, -'.js'.length)}.ts` : file
  if (!existsSync(candidate)) return undefined
  const type = CONTENT_TYPES[candidate.slice(candidate.lastIndexOf('.'))]
  if (type === undefined) return undefined
  return { file: candidate, type }
}

/** The path inside `interface/` that a URL names, or undefined for another route. */
function interfaceRelative(path: string): string | undefined {
  if (path === '/classic/' || path === '/app' || path === '/app/') return 'app/index.html'
  // The service worker is served at the root, so its scope covers every page (RT-4, #262).
  if (path === '/sw.js') return 'app/sw.js'
  if (path.startsWith('/app/') || path.startsWith('/client/')) return path.replace(/^\/+/, '')
  return undefined
}

/** Strip the types from one app module, so a browser receives the JavaScript it runs (ADR 0009). */
function transpile(source: string): string {
  return stripTypeScriptTypes(source, { mode: 'strip' })
}

/** Serve one file of the classic interface, or 404. */
function serveInterface(c: Context) {
  const asset = interfaceAsset(c.req.path)
  if (asset === undefined) return c.json({ error: 'not found' }, 404)
  let source: string
  try {
    source = readFileSync(asset.file, 'utf8')
  } catch {
    return c.json({ error: 'not found' }, 404)
  }
  return c.body(asset.file.endsWith('.ts') ? transpile(source) : source, 200, {
    'content-type': asset.type,
    ...(asset.file.endsWith('.html') ? { 'content-security-policy': pagePolicy(c, source) } : {}),
  })
}

/** The directory of the build, or undefined when nobody built it. */
function builtDirectory(): string | undefined {
  const path = resolve(interfaceDirectory(), 'dist')
  return existsSync(resolve(path, 'index.html')) ? path : undefined
}

/** What the page says when the build is missing: a developer reads it, so it names the command. */
const NOT_BUILT =
  'The interface is not built. Run `pnpm build:web`, or `pnpm dev:web` while you work on it. ' +
  'The classic interface is at /classic/.\n'

/** Serve the page of the interface; the screen comes from the address (ADR 0025). */
function servePage(c: Context) {
  const root = builtDirectory()
  if (root === undefined) return c.text(NOT_BUILT, 503)
  const html = readFileSync(resolve(root, 'index.html'), 'utf8')
  const etag = `"${createHash('sha256').update(html).digest('base64url').slice(0, 22)}"`
  // The page names the hashed files, so a browser asks for it each time.
  const headers = {
    etag,
    'cache-control': 'no-cache',
    'content-security-policy': pagePolicy(c, html),
  }
  if (c.req.header('if-none-match') === etag) return c.body(null, 304, headers)
  return c.html(html, 200, headers)
}

/** The compressed files of the build, by name; the build does not change under a running server. */
const compressed = new Map<string, Uint8Array<ArrayBuffer>>()

const HASHED = /-[\w-]{8}\.\w+$/

/** Serve one file of the build, or 404. A name that holds a hash never changes. */
function serveBuilt(c: Context) {
  const root = builtDirectory()
  if (root === undefined) return c.text(NOT_BUILT, 503)
  const name = /^\/assets\/([\w.-]+)$/.exec(c.req.path)?.[1]
  const type = CONTENT_TYPES[name?.slice(name.lastIndexOf('.')) ?? '']
  const file = resolve(root, 'assets', name ?? '')
  if (name === undefined || type === undefined || !existsSync(file)) {
    return c.json({ error: 'not found' }, 404)
  }
  const headers = {
    'content-type': type,
    'cache-control': HASHED.test(name) ? 'public, max-age=31536000, immutable' : 'no-cache',
    vary: 'accept-encoding',
  }
  const packs = HASHED.test(name) && !name.endsWith('.woff2')
  if (packs && /\bgzip\b/.test(c.req.header('accept-encoding') ?? '')) {
    const held = compressed.get(name) ?? new Uint8Array(gzipSync(readFileSync(file)))
    compressed.set(name, held)
    return c.body(held, 200, { ...headers, 'content-encoding': 'gzip' })
  }
  return c.body(new Uint8Array(readFileSync(file)), 200, headers)
}

/** The classic page for the harness, which names a principal; an old link goes to its new place. */
function serveApp(c: Context) {
  return c.req.query('actor') === undefined ? servePage(c) : serveInterface(c)
}

/**
 * Mount the interface routes on the release app. The API is registered before
 * this call, so `/api/v1` keeps its routes, and no address of the API, of the
 * operator or of a file falls back to the page.
 */
export function mountInterface(app: Hono): void {
  app.get('/classic', (c) => c.redirect('/classic/'))
  app.get('/classic/', serveInterface)
  app.get('/sw.js', serveInterface)
  app.get('/app', serveApp)
  app.get('/app/', serveApp)
  app.get('/app/*', serveInterface)
  app.get('/client/*', serveInterface)
  app.get('/assets/*', serveBuilt)
  app.get('*', (c, next) =>
    /^\/(?:api|healthz|readyz|version|classic)(?:\/|$)|\.\w+$/.test(c.req.path)
      ? next()
      : servePage(c)
  )
}
