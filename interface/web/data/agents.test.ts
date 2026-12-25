import { expect, test } from 'vitest'
import type { Agent } from '../../client/client.js'
import {
  type AgentPermission,
  byStanding,
  formsOfAgent,
  PERMISSIONS,
  permissionWords,
  stateOfAgent,
} from './agents.js'

// S19, AG-1: what an agent may do, in the words of the page.

const agent = (change: Partial<Agent>): Agent => ({
  id: 'one',
  name: 'Desk helper',
  person: { id: 'lee', displayName: 'Lee Okafor' },
  may: ['read', 'prepare'],
  flows: ['course-overload'],
  state: 'active',
  createdAt: 1,
  expiresAt: 100,
  ...change,
})

test('AG-1 the page has words for every permission of the contract', () => {
  // The type comes from the contract, so a new permission does not compile without its line here.
  const every: Record<AgentPermission, true> = {
    build: true,
    fill: true,
    prepare: true,
    read: true,
    submit: true,
  }
  expect(PERMISSIONS.map(({ key }) => key).sort()).toEqual(Object.keys(every).sort())
  expect(permissionWords(['prepare', 'read'])).toBe('Read, prepare decisions')
})

test('AG-1 the forms of a key stand by their titles, and every form is said in words', () => {
  const titles = new Map([['course-overload', 'Course overload']])
  expect(formsOfAgent(agent({}), titles)).toBe('Course overload')
  expect(formsOfAgent(agent({ flows: ['gone-form'] }), titles)).toBe('Gone form')
  expect(formsOfAgent(agent({ flows: ['*'] }), titles)).toBe('Every form')
})

test('AG-5 the agents that work come first, then the newest', () => {
  const list = [
    agent({ id: 'ended', state: 'ended', createdAt: 9 }),
    agent({ id: 'old', createdAt: 2 }),
    agent({ id: 'new', createdAt: 5 }),
  ]
  expect(byStanding(list).map(({ id }) => id)).toEqual(['new', 'old', 'ended'])
  expect(stateOfAgent({ state: 'expired' }).label).toBe('Expired')
})
