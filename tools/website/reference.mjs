// #266, DX-1: the API reference, written from `api/openapi.yaml`: one page for
// each part of the API, with the parameters, the body and the answers of every
// operation. Nothing here is typed by hand twice, so a change of the document
// changes the page.

import { escapeHtml } from './html.mjs'

const METHODS = ['get', 'post', 'put', 'patch', 'delete']

/** The parts of the reference: the path of the page, its name, what it holds, and which paths it takes. */
export const PARTS = [
  [
    'operations',
    'Operations and the log',
    'Every change is one operation: append it, and read the log that it stands in.',
    /^\/(operations|bulk|log|state|timeline)$/,
  ],
  [
    'requests',
    'Requests',
    'Find requests, and read one with its answers, history, comments, files, email and PDF.',
    /^\/(instances|unroutable|search|views)/,
  ],
  [
    'inbox',
    'Inbox and notifications',
    'What waits for the caller, what they were told, and how they want to hear of it.',
    /^\/(inbox|notifications|me)/,
  ],
  [
    'forms',
    'Forms',
    'Read, write, check, dry-run, publish and compare a form, which the API calls a flow.',
    /^\/flows(\/\{slug\}(\/(draft|check|title|publish|diff|dry-run|grants))?)?$/,
  ],
  [
    'reports',
    'Reports and exports',
    'How long requests take and where they wait, as JSON and as CSV.',
    /^\/(reports|flows\/\{slug\}\/(board|performance|export))/,
  ],
  [
    'administration',
    'People, access and audit',
    'The directory, the teams, who may do what, the audit log and every email.',
    /^\/(admin|teams)/,
  ],
  [
    'connections',
    'Connections',
    'The other systems that forms read from and send to.',
    /^\/connectors/,
  ],
  [
    'sign-in',
    'Sign-in and session',
    'How a browser, a terminal and a demo visitor sign in, and who the caller is.',
    /^\/(auth|session)/,
  ],
  [
    'realtime',
    'Realtime',
    'The channel that says when something changed, as WebSocket and as Server-Sent Events.',
    /^\/realtime/,
  ],
]

/** The ids of issues, invariants and decisions stand in the document for its authors, not for its readers. */
const ID =
  '(?:#\\d+|\\b(?:I|S|A|D)\\d{1,2}|\\b[A-Z]{2}-\\d+|\\bADR \\d{4}|`?MVP\\.md`? ?[\\d.]*)(?: criterion \\d+)?'
const ONLY_IDS = new RegExp(`^(?:${ID}(?:,? and |,? )?)+$`)
const INLINE = new RegExp(` ${ID}(?= [a-z])`, 'g')

export function clean(text = '') {
  return text
    .replace(/\s+/g, ' ')
    .replace(/[^.]*\bharness\b[^.]*\.\s?/g, '')
    .replace(/\s*\(([^()]*)\)/g, (all, inside) => {
      const kept = inside.split(/, /).filter((one) => !ONLY_IDS.test(one))
      if (kept.length === inside.split(/, /).length) return all
      return kept.length === 0 ? '' : ` (${kept.join(', ')})`
    })
    .replace(INLINE, '')
    .replace(/\s*\([^()]*,$/, '')
    .trim()
}

/** A description as HTML: the names in backticks are code. */
function words(text) {
  return escapeHtml(clean(text)).replace(/`([^`]+)`/g, '<code>$1</code>')
}

/** Every operation of the document with the page that shows it. */
export function operationsOf(document) {
  return Object.entries(document.paths ?? {}).flatMap(([path, item]) =>
    METHODS.filter((method) => item[method] !== undefined).map((method) => {
      const short = path.replace(/^\/api\/v1/, '')
      const part = PARTS.find(([, , , pattern]) => pattern.test(short))
      if (part === undefined) throw new Error(`no part of the reference takes ${path}`)
      const operation = item[method]
      return {
        method: method.toUpperCase(),
        path,
        part: part[0],
        id: operation.operationId,
        parameters: [...(item.parameters ?? []), ...(operation.parameters ?? [])],
        operation,
      }
    })
  )
}

function resolver(document) {
  return (node) => {
    let at = node
    while (at?.$ref !== undefined) {
      at = at.$ref
        .slice(2)
        .split('/')
        .reduce((from, key) => from[key.replace(/~1/g, '/').replace(/~0/g, '~')], document)
    }
    return at
  }
}

const refName = (node) => node?.$ref?.split('/').at(-1)

/** The type of a value in a few characters: `string`, `Task[]`, `"waiting" | "done"`. */
function typeOf(node, look) {
  const schema = look(node)
  if (schema === undefined || schema === true) return 'any'
  if (schema.enum) return schema.enum.map((one) => JSON.stringify(one)).join(' | ')
  if (schema.const !== undefined) return JSON.stringify(schema.const)
  const several = schema.oneOf ?? schema.anyOf
  if (several) {
    const names = [...new Set(several.map((one) => refName(one) ?? typeOf(one, look)))]
    return names.length > 4 ? 'one of several shapes' : names.join(' | ')
  }
  if (schema.type === 'array') {
    const of = refName(schema.items) ?? typeOf(schema.items, look)
    return / /.test(of) ? `(${of})[]` : `${of}[]`
  }
  if (Array.isArray(schema.type)) return schema.type.join(' | ')
  return schema.type ?? (schema.properties ? 'object' : 'any')
}

/** The properties of a schema, with the ones that it takes over from others. */
function propertiesOf(node, look) {
  const schema = look(node)
  if (schema === undefined) return []
  const parts = (schema.allOf ?? []).flatMap((one) => propertiesOf(one, look))
  const required = new Set(schema.required ?? [])
  const own = Object.entries(schema.properties ?? {}).map(([name, node]) => ({
    name,
    node,
    required: required.has(name),
  }))
  const names = new Set(own.map(({ name }) => name))
  return [...parts.filter(({ name }) => !names.has(name)), ...own]
}

/** One schema as rows. An object inside opens in place, once: deeper ones have their type. */
function rows(node, look, depth = 0) {
  return propertiesOf(node, look)
    .map(({ name, node: value, required }) => {
      const schema = look(value)
      const inner = schema?.type === 'array' ? look(schema.items) : schema
      const nested = depth === 0 && inner !== undefined ? rows(inner, look, depth + 1) : ''
      const description = words(value.description ?? schema?.description)
      const more =
        nested === ''
          ? ''
          : `<details><summary>${schema?.type === 'array' ? 'Each one has' : 'It has'}</summary><dl class="fields">${nested}</dl></details>`
      return `<div><dt><code>${escapeHtml(name)}</code> <span class="type">${escapeHtml(typeOf(value, look))}</span>${required ? ' <span class="must">required</span>' : ''}</dt><dd>${description}${more}</dd></div>`
    })
    .join('\n')
}

/** What a body or an answer holds: its rows, or one line when it is a list, a file or a plain value. */
function shape(node, look) {
  const schema = look(node)
  if (schema === undefined) return ''
  const several = schema.oneOf ?? schema.anyOf
  if (several !== undefined) {
    const each = several.map((one) => {
      const own = look(one)
      const fields = rows(one, look)
      const text = words(own?.description).split(/(?<=\.)\s/)[0]
      return `<details><summary><code>${escapeHtml(refName(one) ?? typeOf(one, look))}</code></summary><p>${text}</p>${fields === '' ? '' : `<dl class="fields">${fields}</dl>`}</details>`
    })
    return `<p>One of:</p>\n${each.join('\n')}`
  }
  if (schema.type === 'array') {
    const inner = rows(schema.items, look)
    const line = `<p>A list of <code>${escapeHtml(refName(schema.items) ?? typeOf(schema.items, look))}</code>.</p>`
    return inner === '' ? line : `${line}<dl class="fields">${inner}</dl>`
  }
  const own = rows(node, look)
  return own === '' ? '' : `<dl class="fields">${own}</dl>`
}

function bodyOf(content, look) {
  const [type, media] = Object.entries(content ?? {})[0] ?? []
  if (type === undefined) return ''
  const line = type === 'application/json' ? '' : `<p>As <code>${escapeHtml(type)}</code>.</p>`
  return `${line}${type.includes('json') ? shape(media.schema, look) : ''}`
}

/** The CSRF token is for the interface alone, and a seam of the test harness for nobody. */
const isForReaders = (parameter) =>
  parameter.name !== 'x-csrf-token' && !/harness/.test(parameter.description ?? '')

/** One operation as a section of its page. */
function section({ method, path, id, parameters, operation }, look) {
  const params = parameters.map(look).filter(isForReaders)
  const list = params
    .map(
      (one) =>
        `<div><dt><code>${escapeHtml(one.name)}</code> <span class="type">${escapeHtml(typeOf(one.schema, look))}</span> <span class="where">${one.in}</span>${one.required ? ' <span class="must">required</span>' : ''}</dt><dd>${words(one.description ?? look(one.schema)?.description)}</dd></div>`
    )
    .join('\n')
  const body = bodyOf(look(operation.requestBody)?.content, look)
  const answers = Object.entries(operation.responses ?? {})
    .sort(([one], [other]) => one.localeCompare(other))
    .map(([status, node]) => {
      const answer = look(node)
      const good = status.startsWith('2')
      const holds = good ? bodyOf(answer.content, look) : ''
      const line = `<code class="status s${status[0]}">${status}</code> ${words(answer.description)}`
      return holds === ''
        ? `<li>${line}</li>`
        : `<li>${line}<details><summary>What it holds</summary>${holds}</details></li>`
    })
    .join('\n')
  return `<section class="operation" aria-labelledby="${id}">
<h2 id="${id}">${escapeHtml(clean(operation.summary))}</h2>
<p class="call"><span class="method m-${method.toLowerCase()}">${method}</span> <code>${escapeHtml(path).replace(/\//g, '/<wbr>')}</code></p>
<p>${words(operation.description)}</p>
${list === '' ? '' : `<h3>Parameters</h3>\n<dl class="fields">${list}</dl>`}
${body === '' ? '' : `<h3>Body</h3>\n${body}`}
${method === 'GET' ? `<div class="block"><pre tabindex="0"><code>curl -H "Authorization: Bearer $TOKEN" "$SERVER${escapeHtml(path)}"</code></pre></div>` : ''}
<h3>Answers</h3>
<ul class="answers">${answers}</ul>
</section>`
}

/** The pages of the reference as HTML bodies, with the Markdown that an agent reads. */
export function referencePages(document) {
  const look = resolver(document)
  const all = operationsOf(document)
  return PARTS.map(([path, name, about]) => {
    const own = all.filter((one) => one.part === path)
    const markdown = own
      .map(({ method, path: address, parameters, operation }) => {
        const params = parameters
          .map(look)
          .filter(isForReaders)
          .map((one) => `\`${one.name}\`${one.required ? ' (required)' : ''}`)
        return `## ${clean(operation.summary)}\n\n\`${method} ${address}\`\n\n${clean(operation.description)}${params.length === 0 ? '' : `\n\nParameters: ${params.join(', ')}.`}`
      })
      .join('\n\n')
    return {
      path: `docs/reference/${path}/`,
      name,
      about,
      count: own.length,
      headings: own.map(({ id, operation }) => ({ id, text: clean(operation.summary), depth: 2 })),
      body: `<h1>${name}</h1>\n<p class="lede">${about}</p>\n${own.map((one) => section(one, look)).join('\n')}`,
      markdown: `# ${name}\n\n${about} The full schemas are in the OpenAPI document.\n\n${markdown}\n`,
    }
  })
}

/** The first page of the reference: how to call it, and a line for every operation. */
export function referenceIndex(document) {
  const all = operationsOf(document)
  const lists = PARTS.map(([path, name, about]) => {
    const own = all.filter((one) => one.part === path)
    const items = own
      .map(
        ({ method, path: address, id, operation }) =>
          `<li><a href="docs/reference/${path}/#${id}"><span class="method m-${method.toLowerCase()}">${method}</span> <code>${escapeHtml(address.replace('/api/v1', ''))}</code> <span>${escapeHtml(clean(operation.summary))}</span></a></li>`
      )
      .join('\n')
    return `<h2 id="${path}"><a href="docs/reference/${path}/">${name}</a></h2>\n<p>${about}</p>\n<ul class="calls">${items}</ul>`
  })
  const markdown = PARTS.map(([path, name, about]) => {
    const own = all.filter((one) => one.part === path)
    const lines = own.map(
      ({ method, path: address, operation }) =>
        `- \`${method} ${address}\`: ${clean(operation.summary)}`
    )
    return `## ${name}\n\n${about}\n\n${lines.join('\n')}`
  }).join('\n\n')
  return {
    count: all.length,
    headings: PARTS.map(([path, name]) => ({ id: path, text: name, depth: 2 })),
    body: lists.join('\n'),
    markdown,
  }
}
