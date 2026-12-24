import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseSync } from 'vite'
import { expect, test } from 'vitest'

// ADR 0025, PATTERNS.md "Words": the interface has one vocabulary. This reads
// every sentence that the sources can show and fails on a word that a person
// must never meet: a word of the code, a joke, a promise or a manner of speech.

const ROOT = join(import.meta.dirname, '..')

/** The word, and what to write in its place. */
const BANNED: readonly (readonly [RegExp, string])[] = [
  [/\b(flow|flows)\b/i, 'form'],
  [/\binstances?\b/i, 'request'],
  [/\bsubmissions?\b/i, 'request'],
  [/\b(scope|scopes|principal|payload|boolean|null|undefined|enum|regex)\b/i, 'plain words'],
  [/\bdemo\b/i, 'what the server does or does not do'],
  [/\b(classic|old|legacy) interface\b/i, 'nothing: there is one interface'],
  [/\b(coming soon|not here yet|yet)\b/i, 'what is the case now'],
  [/\b(please|sorry|oops|whoops|uh-oh|hooray|yay|congratulations|congrats)\b/i, 'the fact alone'],
  [
    /\b(awesome|amazing|great|perfect|nice|beautiful|powerful|seamless|simply|easily|effortless)\b/i,
    'the fact alone',
  ],
  [/\bsuccessfully\b/i, 'what happened: "Saved"'],
  [/\b(sent back|send back)\b/i, '"Returned", "Return for changes"'],
  [/\bclick\b/i, '"Choose" or "Select"'],
  [/\b(e\.g\.|i\.e\.|etc\.)/i, '"for example"'],
  [/!(\s|$)/, 'a full stop'],
  [/\.\.\./, 'the sign …'],
  [/\bnot \(/i, 'the negation in words (lib/conditions.ts)'],
]

function files(folder: string): readonly string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name)
    if (entry.isDirectory())
      return ['node_modules', 'dev', 'built'].includes(entry.name) ? [] : files(path)
    return /\.tsx?$/.test(entry.name) && !/\.(test|d)\.tsx?$/.test(entry.name) ? [path] : []
  })
}

/** Attributes and calls whose text is for the program. */
const FOR_THE_PROGRAM =
  /^(className|href|key|type|variant|size|name|autoSaveId|data-.*|keywords|d|viewBox)$/

/** A text that a person reads: words with a space between them, or one word with a capital. */
const reads = (text: string): boolean => /[a-z] |^[A-Z][a-z]+/.test(text)

interface Node {
  readonly type: string
  readonly start: number
  readonly [part: string]: unknown
}
const isNode = (value: unknown): value is Node =>
  typeof value === 'object' && value !== null && typeof (value as Node).type === 'string'

/** Import paths, types and what is only compared: nobody reads them. */
const SKIPPED = /^(ImportDeclaration|ExportAllDeclaration|SwitchCase|TS(?!As|NonNull|Satisfies).*)$/

/** The name of an attribute or a property. */
const nameOf = (node: unknown): string =>
  isNode(node) ? String(node.name ?? node.value ?? '') : ''

function sentences(path: string): readonly { readonly text: string; readonly line: number }[] {
  const source = readFileSync(path, 'utf8')
  const found: { text: string; line: number }[] = []
  const add = (node: Node, value: unknown): void => {
    const text = String(value).replace(/\s+/g, ' ').trim()
    if (!reads(text)) return
    found.push({ text, line: source.slice(0, node.start).split('\n').length })
  }
  const visit = (node: Node): void => {
    if (SKIPPED.test(node.type)) {
      if (node.type === 'SwitchCase') for (const one of node.consequent as Node[]) visit(one)
      return
    }
    if (node.type === 'JSXAttribute' && FOR_THE_PROGRAM.test(nameOf(node.name))) return
    if (node.type === 'Property' && FOR_THE_PROGRAM.test(nameOf(node.key))) return
    if (node.type === 'NewExpression' && nameOf(node.callee) === 'Error') return
    if (node.type === 'Literal' && typeof node.value === 'string') add(node, node.value)
    if (node.type === 'JSXText') add(node, node.value)
    if (node.type === 'TemplateElement') add(node, (node.value as { cooked: string }).cooked)
    const compares =
      node.type === 'BinaryExpression' && /^[!=]==?$|^in$/.test(String(node.operator))
    for (const part of Object.values(node)) {
      for (const child of Array.isArray(part) ? part : [part]) {
        if (isNode(child) && !(compares && child.type === 'Literal')) visit(child)
      }
    }
  }
  const { program, errors } = parseSync(path, source)
  if (errors.length > 0) throw new Error(`${path}: ${errors[0]?.message}`)
  visit(program as unknown as Node)
  return found
}

test('ADR 0025 no sentence of the interface holds a word that people should not read', () => {
  const all = files(ROOT).flatMap((path) =>
    sentences(path).map((one) => ({ ...one, path: path.slice(ROOT.length + 1) }))
  )
  // The reader of the sources works: it finds the sentences at all.
  expect(all.length).toBeGreaterThan(1500)
  const wrong = all.flatMap(({ text, line, path }) =>
    BANNED.filter(([word]) => word.test(text)).map(
      ([word, instead]) => `${path}:${line} “${text.slice(0, 120)}” ${word}: write ${instead}`
    )
  )
  expect(wrong).toEqual([])
})
