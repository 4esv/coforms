import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import { type Agent, PERMISSIONS } from '../../data/agents.js'
import { AddAgent } from './AddAgent.js'
import { AgentTable } from './AgentTable.js'

// S19, AG-1, AG-5: the agents as a page lists them, and what the sheet says
// before somebody adds one.

vi.mock('../../lib/session.js', () => ({
  useSession: () => ({ me: { id: 'lee', displayName: 'Lee Okafor' } }),
  usePeople: () => ({ people: [], nameOf: (id: string) => id }),
}))
vi.mock('../../data/requests.js', () => ({
  useForms: () => ({ data: [{ slug: 'course-overload', title: 'Course overload' }] }),
}))
vi.mock('../../lib/toast.js', () => ({ useToast: () => () => undefined }))
vi.mock('../../ui/phone.js', () => ({ usePhone: () => true }))
vi.mock('../../ui/table.js', async (original) => ({
  ...(await original<object>()),
  usePhone: () => true,
}))

// A dialog stands in a layer of the page; here its parts are enough.
vi.mock('../../ui/dialogs.js', () => ({
  ActionDialog: (props: { description: string; children?: ReactNode }) =>
    createElement('form', undefined, props.description, props.children),
}))
vi.stubGlobal('window', { innerWidth: 400 })

const agent: Agent = {
  id: 'one',
  name: 'Desk helper',
  person: { id: 'lee', displayName: 'Lee Okafor' },
  may: ['read', 'prepare'],
  flows: ['course-overload'],
  state: 'active',
  createdAt: 1,
  expiresAt: 100,
}
const draw = (part: unknown, props: object): string =>
  renderToStaticMarkup(createElement(part as (props: object) => ReactNode, props))

test('AG-5 the list says what each agent may do and where, and whose it is for an administrator', () => {
  const mine = draw(AgentTable, { agents: [agent] })
  expect(mine).toContain('Desk helper')
  expect(mine).toContain('Read, prepare decisions')
  expect(mine).toContain('Course overload')
  expect(mine).not.toContain('Lee Okafor')
  expect(draw(AgentTable, { agents: [agent], everybody: true })).toContain('Lee Okafor')
})

test('AG-1 AG-3 the sheet says what no agent can do, before anybody adds one', () => {
  const sheet = draw(AddAgent, { longest: 365, onClose: () => undefined })
  expect(sheet).toContain('No agent can approve, reject or return a request')
  for (const { label, about } of PERMISSIONS) {
    expect(sheet).toContain(label)
    expect(sheet).toContain(about)
  }
  expect(sheet).toContain('30 days')
  // A server with a shorter limit offers no longer time.
  expect(draw(AddAgent, { longest: 14, onClose: () => undefined })).toContain('7 days')
})
