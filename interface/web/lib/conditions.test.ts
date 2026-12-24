import { describe, expect, it } from 'vitest'
import { conditionSentence, notNeeded, skipSentence } from './conditions.js'

const fields = new Map([
  ['department', { label: 'Department', control: 'select' }],
  ['total', { label: 'Total', control: 'money' }],
  ['region', { label: 'Region', control: 'radio' }],
  ['urgent', { label: 'Is it urgent?', control: 'yes-no' }],
  ['starts', { label: 'Start date', control: 'date' }],
  ['meals', { label: 'Meals', control: 'money' }],
  ['agree', { label: 'Equipment', control: 'checkbox' }],
])
const says = (tree: unknown): string => conditionSentence(tree, fields, { locale: 'en-US' })
const denies = (tree: unknown): string =>
  conditionSentence(tree, fields, { locale: 'en-US', wanted: false })
const skipped = (tree: unknown): string => skipSentence(tree, fields, 'en-US')
const v = (name: string): unknown => ({ var: name })

describe('a condition as a clause', () => {
  it('says every comparison, and its opposite', () => {
    const at = (op: string): readonly [string, string] => [
      says({ [op]: [v('total'), 5000] }),
      denies({ [op]: [v('total'), 5000] }),
    ]
    expect(at('==')).toEqual(['Total is 5,000.00', 'Total is not 5,000.00'])
    expect(at('===')).toEqual(['Total is 5,000.00', 'Total is not 5,000.00'])
    expect(at('!=')).toEqual(['Total is not 5,000.00', 'Total is 5,000.00'])
    expect(at('!==')).toEqual(['Total is not 5,000.00', 'Total is 5,000.00'])
    expect(at('<')).toEqual(['Total is under 5,000.00', 'Total is at least 5,000.00'])
    expect(at('<=')).toEqual(['Total is at most 5,000.00', 'Total is over 5,000.00'])
    expect(at('>')).toEqual(['Total is over 5,000.00', 'Total is at most 5,000.00'])
    expect(at('>=')).toEqual(['Total is at least 5,000.00', 'Total is under 5,000.00'])
  })

  it('turns a comparison that begins with its value', () => {
    expect(says({ '<': [5000, v('total')] })).toBe('Total is over 5,000.00')
  })

  it('writes days as days', () => {
    expect(says({ '<': [v('starts'), '2027-01-15'] })).toBe('Start date is before Jan 15, 2027')
    expect(says({ '>=': [v('starts'), '2027-01-15'] })).toBe(
      'Start date is on or after Jan 15, 2027'
    )
  })

  it('says membership, in a list and in a text', () => {
    const tree = { in: [v('department'), ['History', 'Physics', 'Law']] }
    expect(says(tree)).toBe('Department is History, Physics or Law')
    expect(denies(tree)).toBe('Department is neither History, Physics nor Law')
    expect(denies({ in: [v('department'), ['Law']] })).toBe('Department is not Law')
    expect(says({ in: ['steel', v('region')] })).toBe('Region includes steel')
  })

  it('says yes, no, answered and not answered', () => {
    expect(says({ '==': [v('urgent'), 'yes'] })).toBe('“Is it urgent?” is Yes')
    expect(says({ '==': [v('agree'), false] })).toBe('Equipment is No')
    expect(says(v('agree'))).toBe('Equipment is Yes')
    expect(says({ '!': v('region') })).toBe('Region is not answered')
    expect(says({ '!!': [v('region')] })).toBe('Region is answered')
    expect(says({ '==': [v('region'), ''] })).toBe('Region is not answered')
    expect(says({ '!=': [v('region'), null] })).toBe('Region is answered')
  })

  it('takes a negation into a nested condition', () => {
    const over = { '>': [v('total'), 5000] }
    const abroad = { '==': [v('region'), 'International'] }
    const urgent = { '==': [v('urgent'), 'yes'] }
    expect(says({ and: [over, abroad] })).toBe('Total is over 5,000.00 and Region is International')
    expect(denies({ and: [over, abroad] })).toBe(
      'Total is at most 5,000.00 or Region is not International'
    )
    expect(says({ not: [{ or: [over, abroad] }] })).toBe(
      'Total is at most 5,000.00 and Region is not International'
    )
    expect(says({ and: [urgent, { or: [over, abroad] }] })).toBe(
      '“Is it urgent?” is Yes, and either Total is over 5,000.00 or Region is International'
    )
    expect(says({ or: [urgent, { and: [over, abroad] }] })).toBe(
      '“Is it urgent?” is Yes, or both Total is over 5,000.00 and Region is International'
    )
    expect(says({ and: [urgent, over, abroad] })).toBe(
      '“Is it urgent?” is Yes, Total is over 5,000.00 and Region is International'
    )
  })

  it('says two limits of one field as a range', () => {
    const tree = { and: [{ '>=': [v('total'), 1000] }, { '<=': [v('total'), 5000] }] }
    expect(says(tree)).toBe('Total is from 1,000.00 to 5,000.00')
  })

  it('says a sum and a choice between two conditions', () => {
    expect(says({ '>': [{ '+': [v('total'), v('meals')] }, 100] })).toBe(
      'Total plus Meals is over 100.00'
    )
    expect(says({ if: [v('agree'), { '>': [v('total'), 10] }, { '>': [v('total'), 20] }] })).toBe(
      'Total is over 10.00 when Equipment is Yes, else Total is over 20.00'
    )
  })

  it('names a TypeScript rule by its label and never shows its source', () => {
    expect(says({ ts: 'data.a > 1', label: 'Large orders' })).toBe('“Large orders” applies')
    expect(says({ and: [{ ts: 'data.a > 1' }, v('agree')] })).toBe(
      'a rule of the form applies and Equipment is Yes'
    )
  })
})

describe('why a step was skipped', () => {
  it('says whom the step is for', () => {
    expect(
      skipped({ '!': { in: [v('department'), ['Civil Engineering', 'Electrical Engineering']] } })
    ).toBe('Only for Civil Engineering and Electrical Engineering')
  })

  it('says when the step takes part', () => {
    expect(skipped({ '<=': [v('total'), 2000] })).toBe('Only when Total is over 2,000.00')
    expect(skipped({ '!=': [v('region'), 'International'] })).toBe(
      'Only when Region is International'
    )
    expect(skipped({ '==': [v('urgent'), 'no'] })).toBe('Only when “Is it urgent?” is Yes')
  })

  it('writes an amount in the currency of its field', () => {
    const paid = new Map([['cost', { label: 'Cost', control: 'money', currency: 'USD' }]])
    expect(skipSentence({ '<=': [v('cost'), 10000] }, paid, 'en-US')).toBe(
      'Only when Cost is over $10,000'
    )
  })

  it('reads as the reason of a step that was not needed', () => {
    const fields = new Map([['total', { label: 'Total', control: 'money', currency: 'USD' }]])
    expect(notNeeded({ '<=': [v('total'), 5000] }, fields, 'en-US')).toBe(
      'Not needed: only when Total is over $5,000'
    )
    expect(notNeeded({ ts: 'x', label: 'Small orders' }, fields)).toBe('Not needed: Small orders')
    expect(notNeeded(undefined, fields)).toBe('Not needed')
  })

  it('uses the label of a TypeScript rule', () => {
    expect(skipped({ ts: 'x', label: 'The order is below the limit' })).toBe(
      'The order is below the limit'
    )
    expect(skipped({ ts: 'x' })).toBe('A rule of the form skipped it')
    expect(skipped(undefined)).toBe('A rule of the form skipped it')
  })
})
