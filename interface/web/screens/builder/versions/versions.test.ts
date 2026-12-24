import { describe, expect, it } from 'vitest'
import { publications, versionRows } from './versions.js'

const event = (type: string, payload: Record<string, unknown>) => ({
  type,
  at: 5,
  actor: 'ada',
  payload,
})

describe('the versions of a form', () => {
  const log = [
    event('config.definition.published@1', { slug: 'travel', version: 1 }),
    event('config.definition.published@1', { slug: 'other', version: 2 }),
    event('instance.submitted@1', { slug: 'travel', version: 2 }),
  ]

  it('reads who published each from the log', () => {
    expect([...publications(log, 'travel')]).toEqual([[1, { at: 5, by: 'ada' }]])
  })

  it('puts the draft on top only while it holds something new', () => {
    const published = publications(log, 'travel')
    const used = new Map([[1, 12]])
    expect(versionRows(2, 0, published, used)).toEqual([
      { point: '2', number: 2, live: true, requests: 0 },
      { point: '1', number: 1, live: false, at: 5, by: 'ada', requests: 12 },
    ])
    expect(versionRows(2, 3, published, used)[0]?.point).toBe('draft')
    expect(versionRows(undefined, undefined, undefined, undefined).map((row) => row.point)).toEqual(
      ['draft']
    )
  })
})
