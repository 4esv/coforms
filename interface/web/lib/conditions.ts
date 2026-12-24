// A condition of a form (FM-5, ADR 0008) as a sentence for people: when a step
// takes part, and why it did not. A negation goes into the words ("is not",
// "is over"), so nobody reads "not (…)". Pure: labels and controls come in.

import { humanize, moneyValue } from '../../app/format.js'

/** The words of a field: its label, its control and the currency of an amount. */
export type FieldWords = ReadonlyMap<
  string,
  {
    readonly label: string
    readonly control?: string
    readonly currency?: string | undefined
  }
>

type Tree = Readonly<Record<string, unknown>>
const isTree = (value: unknown): value is Tree =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The one operator of a node and its operands. */
function partsOf(tree: Tree): readonly [string, readonly unknown[]] {
  const [op = '', body] = Object.entries(tree)[0] ?? []
  return [op, Array.isArray(body) ? body : [body]]
}

const OPPOSITE: Readonly<Record<string, string>> = {
  '==': '!=',
  '===': '!=',
  '!=': '==',
  '!==': '==',
  '<': '>=',
  '<=': '>',
  '>': '<=',
  '>=': '<',
}
/** The same comparison with its sides changed: 5 < x is x > 5. */
const MIRROR: Readonly<Record<string, string>> = { '<': '>', '<=': '>=', '>': '<', '>=': '<=' }

const VERB: Readonly<Record<string, string>> = {
  '==': 'is',
  '!=': 'is not',
  '<': 'is under',
  '<=': 'is at most',
  '>': 'is over',
  '>=': 'is at least',
}
/** The words for a day, which is not over or under. */
const DATE_VERB: Readonly<Record<string, string>> = {
  ...VERB,
  '<': 'is before',
  '<=': 'is on or before',
  '>': 'is after',
  '>=': 'is on or after',
}
const SIGN: Readonly<Record<string, string>> = {
  '+': 'plus',
  '-': 'minus',
  '*': 'times',
  '/': 'divided by',
  '%': 'modulo',
}

/** "a", "a and b", "a, b and c". */
export function list(items: readonly string[], word: 'and' | 'or' = 'and'): string {
  if (items.length < 2) return items[0] ?? ''
  return `${items.slice(0, -1).join(', ')} ${word} ${items.at(-1)}`
}

interface Said {
  readonly text: string
  /** The word that joins the parts of the text, so a part of another kind gets "either" or "both". */
  readonly joins?: 'and' | 'or'
}

class Speaker {
  constructor(
    readonly fields: FieldWords,
    readonly locale: string | undefined
  ) {}

  label(key: string): string {
    const label = this.fields.get(key)?.label ?? humanize(key.split('.').at(-1) ?? key)
    return label.endsWith('?') ? `“${label}”` : label
  }

  value(value: unknown, control?: string, currency?: string): string {
    if (typeof value === 'boolean') return value ? 'Yes' : 'No'
    if (typeof value === 'number') {
      if (currency !== undefined) {
        return value.toLocaleString(this.locale, {
          style: 'currency',
          currency,
          trailingZeroDisplay: 'stripIfInteger',
        })
      }
      return control === 'money'
        ? moneyValue(value, this.locale)
        : value.toLocaleString(this.locale)
    }
    if (value === 'yes' || value === 'no') return humanize(value)
    const day = typeof value === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null
    if (day !== null) {
      return new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])).toLocaleDateString(
        this.locale,
        { day: 'numeric', month: 'short', year: 'numeric' }
      )
    }
    return String(value)
  }

  /** One side of a comparison: a field, a value or a sum. */
  side(node: unknown, control?: string, currency?: string): string {
    if (!isTree(node)) return this.value(node, control, currency)
    const [op, items] = partsOf(node)
    if (op === 'var') return this.label(String(items[0]))
    if (SIGN[op] !== undefined) {
      if (op === '+' && items.length > 2) {
        return `the sum of ${list(
          items.map((item) => this.side(item, control)),
          'and'
        )}`
      }
      return items.map((item) => this.side(item, control)).join(` ${SIGN[op]} `)
    }
    return this.say(node, true).text
  }

  /** The control of the first field that a side names, so an amount beside it reads as one. */
  control(node: unknown): string | undefined {
    if (Array.isArray(node)) return node.map((entry) => this.control(entry)).find(Boolean)
    if (!isTree(node)) return undefined
    const [op, items] = partsOf(node)
    if (op === 'var') return this.fields.get(String(items[0]))?.control
    return this.control(items)
  }

  /** The currency of the first field that a side names. */
  currency(node: unknown): string | undefined {
    if (Array.isArray(node)) return node.map((entry) => this.currency(entry)).find(Boolean)
    if (!isTree(node)) return undefined
    const [op, items] = partsOf(node)
    if (op === 'var') return this.fields.get(String(items[0]))?.currency
    return this.currency(items)
  }

  compare(op: string, left: unknown, right: unknown): string {
    if (!isTree(left) && isTree(right)) return this.compare(MIRROR[op] ?? op, right, left)
    if (right === '' || right === null) {
      return `${this.side(left)} ${op === '!=' ? 'is answered' : 'is not answered'}`
    }
    const control = this.control(left)
    // "is not No" is "is Yes".
    if (op === '!=' && (control === 'yes-no' || control === 'checkbox')) {
      const other = { yes: 'no', no: 'yes', true: false, false: true }[String(right)]
      if (other !== undefined) return this.compare('==', left, other)
    }
    const verbs = control === 'date' ? DATE_VERB : VERB
    return `${this.side(left)} ${verbs[op] ?? 'is'} ${this.side(right, control, this.currency(left))}`
  }

  /** What is the case when the condition is `wanted`. */
  say(tree: unknown, wanted: boolean): Said {
    if (typeof tree === 'boolean') return { text: tree === wanted ? 'always' : 'never' }
    if (!isTree(tree)) return { text: this.value(tree) }
    if (typeof tree.ts === 'string') {
      const rule = typeof tree.label === 'string' ? `“${tree.label}”` : 'a rule of the form'
      return { text: wanted ? `${rule} applies` : `${rule} does not apply` }
    }
    const [op, items] = partsOf(tree)
    if (op === '!' || op === 'not') return this.say(items[0], !wanted)
    if (op === '!!') return this.say(items[0], wanted)
    if (op === 'var') {
      const key = String(items[0])
      const control = this.fields.get(key)?.control
      if (control === 'checkbox' || control === 'yes-no') {
        return { text: `${this.label(key)} is ${wanted ? 'Yes' : 'No'}` }
      }
      return { text: `${this.label(key)} is ${wanted ? '' : 'not '}answered` }
    }
    if (op === 'and' || op === 'or') return this.join(op, items, wanted)
    if (op === 'if') {
      const [test, then, otherwise] = items
      const when = this.say(test, true).text
      return {
        text: `${this.say(then, wanted).text} when ${when}, else ${this.say(otherwise, wanted).text}`,
      }
    }
    if (op === 'in') return this.member(items, wanted)
    if (VERB[op] !== undefined || OPPOSITE[op] !== undefined) {
      const plain = op === '===' ? '==' : op === '!==' ? '!=' : op
      return {
        text: this.compare(wanted ? plain : (OPPOSITE[plain] ?? plain), items[0], items[1]),
      }
    }
    return { text: wanted ? 'a rule of the form applies' : 'a rule of the form does not apply' }
  }

  member(items: readonly unknown[], wanted: boolean): Said {
    const [what, within] = items
    if (Array.isArray(within)) {
      const control = this.control(what)
      const names = within.map((entry) => this.value(entry, control))
      const verb = wanted ? 'is' : names.length > 1 ? 'is neither' : 'is not'
      const all =
        !wanted && names.length > 1
          ? `${names.slice(0, -1).join(', ')} nor ${names.at(-1)}`
          : list(names, 'or')
      return { text: `${this.side(what)} ${verb} ${all}` }
    }
    return {
      text: `${this.side(within)} ${wanted ? 'includes' : 'does not include'} ${this.side(what)}`,
    }
  }

  join(op: 'and' | 'or', items: readonly unknown[], wanted: boolean): Said {
    const word = wanted === (op === 'and') ? 'and' : 'or'
    const range = word === 'and' ? this.range(items, wanted) : undefined
    if (range !== undefined) return { text: range }
    const parts = items.map((item) => this.say(item, wanted))
    if (parts.length < 2) return parts[0] ?? { text: '' }
    const texts = parts.map((part) =>
      part.joins === undefined || part.joins === word
        ? part.text
        : `${part.joins === 'or' ? 'either ' : 'both '}${part.text}`
    )
    // Parts with an "and" or an "or" of their own need the comma to stay apart.
    const mixed = parts.some((part) => part.joins !== undefined && part.joins !== word)
    return {
      text: mixed ? `${texts.slice(0, -1).join(', ')}, ${word} ${texts.at(-1)}` : list(texts, word),
      joins: word,
    }
  }

  /** "Total is from 1,000.00 to 5,000.00" for a lower and an upper limit of one field. */
  range(items: readonly unknown[], wanted: boolean): string | undefined {
    if (items.length !== 2) return undefined
    const limits: Record<string, unknown> = {}
    const names = new Set<string>()
    for (const item of items) {
      if (!isTree(item)) return undefined
      const [op, [left, right]] = partsOf(item)
      if (!isTree(left) || typeof left.var !== 'string' || isTree(right)) return undefined
      names.add(left.var)
      limits[wanted ? op : (OPPOSITE[op] ?? op)] = right
    }
    const [name] = names
    if (names.size !== 1 || name === undefined) return undefined
    if (limits['>='] === undefined || limits['<='] === undefined) return undefined
    const { control, currency } = this.fields.get(name) ?? {}
    return `${this.label(name)} is from ${this.value(limits['>='], control, currency)} to ${this.value(limits['<='], control, currency)}`
  }
}

/** A condition as a clause: "Total is over 5,000.00 and Region is International". */
export const conditionSentence = (
  tree: unknown,
  fields: FieldWords,
  options: { readonly locale?: string; readonly wanted?: boolean } = {}
): string => new Speaker(fields, options.locale).say(tree, options.wanted ?? true).text

/** The one field and the texts that a step is for, when its condition is no more than that. */
function namesOf(tree: unknown, wanted: boolean): readonly unknown[] | undefined {
  if (!isTree(tree) || typeof tree.ts === 'string') return undefined
  const [op, items] = partsOf(tree)
  if (op === '!' || op === 'not') return namesOf(items[0], !wanted)
  if (op === 'in' && wanted && isTree(items[0]) && Array.isArray(items[1])) {
    return items[1].every((entry) => typeof entry === 'string') ? items[1] : undefined
  }
  return undefined
}

/**
 * Why a step did not take part, from the condition that skipped it. It says what
 * the step is for: "Only for Civil Engineering and Electrical Engineering",
 * "Only when Total is over 5,000.00".
 */
export function skipSentence(tree: unknown, fields: FieldWords, locale?: string): string {
  if (!isTree(tree)) return 'A rule of the form skipped it'
  if (typeof tree.ts === 'string') {
    return typeof tree.label === 'string' ? tree.label : 'A rule of the form skipped it'
  }
  const speaker = new Speaker(fields, locale)
  const names = namesOf(tree, false)
  if (names !== undefined) {
    return `Only for ${list(
      names.map((name) => speaker.value(name)),
      'and'
    )}`
  }
  return `Only when ${speaker.say(tree, false).text}`
}

/** The same for a step that did not take part: "Not needed: only for Civil Engineering". */
export function notNeeded(tree: unknown, fields: FieldWords, locale?: string): string {
  if (tree === undefined) return 'Not needed'
  const why = skipSentence(tree, fields, locale)
  return `Not needed: ${/^(Only|A rule) /.test(why) ? why.slice(0, 1).toLowerCase() + why.slice(1) : why}`
}
