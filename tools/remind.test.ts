import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { expect, test } from 'vitest'
import type { ProjectedInstance } from '../engine/instances.js'
import type { Event } from '../engine/operation.js'
import { REMIND_AGAIN_MS, remind } from '../engine/remind.js'

// VT-13, SE-2, I8, ADR 0029: whom a reminder reaches, and who may send one.

const instance: ProjectedInstance = {
  instanceId: 'one',
  flow: 'travel',
  definitionVersion: 'hash',
  connectorCalls: [],
  starter: 'sam',
  submitted: true,
  currentStep: 'review',
  assignees: [
    { step: 'request', target: { starter: 'starter' }, members: ['sam'] },
    { step: 'review', target: { team: 'finance' }, members: ['ana', 'lee'] },
    { step: 'review', target: { user: 'ana' }, members: ['ana'] },
  ],
}
const deps = { clock: () => 5, ids: () => 'op' }
const send = (actor: string, over: Partial<ProjectedInstance> = {}, log: Event[] = [], now = 0) =>
  remind({ ...instance, ...over }, actor, ' Please ', { grants: [], log, now }, deps)
const people = (result: ReturnType<typeof send>) =>
  result.accepted ? result.operation.payload.people : result.reason

test('VT-13 it reaches everyone who may take the task, or the one who has it', () => {
  expect(people(send('sam'))).toEqual(['ana', 'lee'])
  expect(people(send('sam', { holder: 'lee' }))).toEqual(['lee'])
  expect(people(send('sam', { holder: 'sam' }))).toMatch(/nobody else/)
  expect(people(send('sam', { currentStep: undefined }))).toMatch(/waits for nobody/)
  expect(people(send('ana'))).toMatch(/requires the scope task.reassign on flow:travel/)
})

test('VT-13 the event has the published shape and the next one waits', () => {
  const sent = send('sam')
  if (!sent.accepted) throw new Error(sent.reason)
  const file = join(import.meta.dirname, '..', 'schemas', 'events', 'task.reminded@1.json')
  const validate = new Ajv2020().compile(JSON.parse(readFileSync(file, 'utf8')))
  expect(validate(sent.operation.payload), JSON.stringify(validate.errors)).toBe(true)
  const { type, at, payload } = sent.operation
  const log: Event[] = [{ seq: 1, operationId: 'op', type, at, actor: 'sam', payload }]
  expect(send('sam', {}, log, at + REMIND_AGAIN_MS - 1).accepted).toBe(false)
  expect(send('sam', {}, log, at + REMIND_AGAIN_MS).accepted).toBe(true)
  expect(send('sam', { currentStep: 'request', holder: 'ana' }, log).accepted).toBe(true)
})
