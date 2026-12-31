import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import { Field, type FormField } from './Field.js'

// WCAG 2.1 AA 1.3.1, 3.3.1, 3.3.2, 4.1.2: whoever hears a form instead of
// seeing it hears the name of each control, its help and what is wrong with it.
// It reads the markup of all controls, so a new one is in it from the start.

vi.mock('../../lib/session.js', () => ({
  useSession: () => ({ me: { id: 'lee', displayName: 'Lee Okafor' }, session: {} }),
  usePeople: () => ({ people: [{ id: 'ana', displayName: 'Ana Lima' }], nameOf: () => 'Ana Lima' }),
}))
const phone = vi.hoisted(() => ({ is: false }))
vi.mock('../phone.js', () => ({ usePhone: () => phone.is }))

const CONTROLS = [
  'text',
  'long-text',
  'email',
  'phone',
  'number',
  'money',
  'date',
  'select',
  'multi-select',
  'radio',
  'yes-no',
  'checkbox',
  'user',
  'file',
  'signature',
  'repeating',
] as const

const WRONG = 'This answer is required'
const HELP = 'As on the order'
const MANY = Array.from({ length: 12 }, (_, index) => `Choice ${index}`)

const draw = (field: Partial<FormField>, value?: unknown): string =>
  renderToStaticMarkup(
    createElement(Field, {
      field: {
        key: 'one',
        label: 'Question one',
        control: 'text',
        options: ['Red', 'Blue'],
        required: true,
        editable: true,
        help: HELP,
        ...field,
      } as FormField,
      value: value as never,
      error: WRONG,
    })
  )

/** Every opening tag with its attributes. */
const tagsOf = (html: string): readonly Readonly<Record<string, string>>[] =>
  [...html.matchAll(/<([a-z]+)((?:\s[^<>]*?)?)\/?>/g)].map(([, tag = '', rest = '']) => ({
    tag,
    ...Object.fromEntries(
      [...rest.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, text]) => [name, text])
    ),
  }))

/** The ids whose element holds the words. */
function idsAround(html: string, words: string): readonly string[] {
  const at = html.indexOf(`>${words}`)
  if (at === -1) return []
  const open: (string | undefined)[] = []
  for (const [, end, , rest = '', alone] of html
    .slice(0, at + 1)
    .matchAll(/<(\/?)([a-z]+)((?:\s[^<>]*?)?)(\/?)>/g)) {
    if (end === '/') open.pop()
    else if (alone !== '/') open.push(/\sid="([^"]*)"/.exec(rest)?.[1])
  }
  return open.filter((id) => id !== undefined)
}

const faultsOf = (html: string): readonly string[] => {
  const tags = tagsOf(html)
  const told = tags.flatMap((tag) => (tag['aria-describedby'] ?? '').split(' '))
  const faults: string[] = []
  if (!idsAround(html, WRONG).some((id) => told.includes(id))) {
    faults.push('no control names what is wrong with it')
  }
  const missing = told.filter((id) => id !== '' && !tags.some((tag) => tag.id === id))
  if (missing.length > 0) faults.push(`a description that is not there: ${missing.join(' ')}`)
  return faults
}

for (const look of ['desk', 'phone'] as const) {
  test(`WCAG 3.3.1 every control says what is wrong with its answer, ${look}`, () => {
    phone.is = look === 'phone'
    const cases: Readonly<Record<string, string>> = {
      ...Object.fromEntries(CONTROLS.map((control) => [control, draw({ control })])),
      'select from many': draw({ control: 'select', options: MANY }),
      'multi-select from many': draw({ control: 'multi-select', options: MANY }),
      'file that is there': draw({ control: 'file' }, 'quote.pdf'),
      'signature that is drawn': draw({ control: 'signature' }, { drawn: [[1, 1, 5, 5]] }),
    }
    const found = Object.entries(cases).flatMap(([name, html]) =>
      faultsOf(html).map((fault) => `${name}: ${fault}`)
    )
    expect(found).toEqual([])
  })
}

test('WCAG 4.1.3 a saved draft is said once, by the line of the page and not by each field', () => {
  const html = renderToStaticMarkup(
    createElement(Field, {
      field: {
        key: 'one',
        control: 'text',
        options: [],
        required: true,
        editable: true,
      } as unknown as FormField,
      value: 'x',
      saved: 'synced',
    })
  )
  expect(html).toMatch(/data-sync="synced"[^>]*>Saved</)
  expect(html).not.toMatch(/role="status"|aria-live/)
})
