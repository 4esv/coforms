import { Ajv2020 } from 'ajv/dist/2020.js'
import { expect, test } from 'vitest'
import { TOOLS } from './kit.js'
import { any, choice, flag, list, mistakesOf, open, shape, text, whole } from './schema.js'

// Issue #316, AG-6: the small check of the arguments agrees with a full
// validator, and what it says names the argument and what it takes.

const ajv = new Ajv2020({ strict: false })

const schema = shape(
  { name: text('The name.', { minLength: 1, maxLength: 5, pattern: '^[a-z]+$' }) },
  {
    size: choice('The size.', ['small', 'large']),
    count: whole('How many.', 1, 3),
    urgent: flag('Whether it is urgent.'),
    tags: list('Tags.', text('One tag.'), { minItems: 1, maxItems: 2 }),
    answers: open('Answers.'),
    other: any('Anything.'),
  }
)

const right: readonly unknown[] = [
  { name: 'ana' },
  {
    name: 'ana',
    size: 'large',
    count: 3,
    urgent: false,
    tags: ['a'],
    answers: { x: [1] },
    other: 4,
  },
]
const wrong: readonly (readonly [unknown, string])[] = [
  [{}, 'name is missing: The name.'],
  [[], 'The arguments must be an object'],
  [{ name: '' }, 'name is empty'],
  [{ name: 'abcdef' }, 'name has at most 5 characters'],
  [{ name: 'A' }, 'name does not fit: The name.'],
  [{ name: 7 }, 'name must be a text'],
  [{ name: 'a', nmae: 'b' }, 'nmae is not an argument; it takes name, size, count'],
  [{ name: 'a', size: 'huge' }, 'size must be one of small, large'],
  [{ name: 'a', count: 0 }, 'count must be from 1 to 3'],
  [{ name: 'a', count: 1.5 }, 'count must be a whole number'],
  [{ name: 'a', count: '2' }, 'count must be a whole number'],
  [{ name: 'a', urgent: 'yes' }, 'urgent must be true or false'],
  [{ name: 'a', tags: 'x' }, 'tags must be a list'],
  [{ name: 'a', tags: [] }, 'tags needs at least 1'],
  [{ name: 'a', tags: ['a', 'b', 'c'] }, 'tags takes at most 2'],
  [{ name: 'a', tags: ['a', 1] }, 'tags[1] must be a text'],
  [{ name: 'a', answers: 'x' }, 'answers must be an object'],
]

test.fails('#316 the check of the arguments agrees with a full validator, and says what to correct', () => {
  const full = ajv.compile(schema)
  for (const value of right) {
    expect([value, mistakesOf(schema, value), full(value)]).toEqual([value, [], true])
  }
  for (const [value, sentence] of wrong) {
    expect(mistakesOf(schema, value)[0], JSON.stringify(value)).toContain(sentence)
    expect(full(value), JSON.stringify(value)).toBe(false)
  }
})

test.fails('#316 the schema of every tool is one that a client can use, and describes each part', () => {
  const described = (value: unknown, at: string): readonly string[] => {
    if (typeof value !== 'object' || value === null) return []
    const one = value as Record<string, unknown>
    const properties = Object.entries((one.properties ?? {}) as Record<string, object>)
    return [
      ...properties.flatMap(([key, entry]) => [
        ...('description' in entry && String(entry.description).length > 3 ? [] : [`${at}.${key}`]),
        ...described(entry, `${at}.${key}`),
      ]),
      ...described(one.items, `${at}[]`),
    ]
  }
  expect(TOOLS).not.toEqual([])
  for (const tool of TOOLS) {
    for (const part of [tool.inputSchema, tool.outputSchema]) {
      expect(() => ajv.compile(part)).not.toThrow()
      expect(part.type, tool.name).toBe('object')
      expect(described(part, tool.name)).toEqual([])
    }
  }
})
