import { createRef, createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { readModel } from '../../../../app/builder/model.js'
import { fieldWords } from '../../../lib/words.js'
import { Diagram, type DiagramProps, graphOf } from './Diagram.js'

// WCAG 2.1 AA 1.1.1, 4.1.2: a step of the diagram has one name that says all
// that its box shows, so what is wrong with it is in the name too.

test('S05 the name of a step in the diagram says its problems', () => {
  const flow = {
    schemaVersion: 2,
    steps: [
      { key: 'request', targets: [{ starter: 'starter' }], fields: [] },
      { key: 'review', label: 'Review', targets: [{ user: 'kim' }], outcomes: ['approve'] },
    ],
  }
  const props = {
    model: readModel(flow),
    fields: fieldWords(flow),
    words: () => 'Kim Rhee',
    problems: [
      { place: 'step:review', words: 'Kim Rhee left the organization', level: 'error' },
      { place: 'step:request', words: 'There are no fields', level: 'warning' },
    ],
    selected: 'review',
    zoom: 1,
    canBuild: false,
    starters: undefined,
    here: () => null,
    canvas: createRef(),
  } as unknown as DiagramProps
  const markup = renderToStaticMarkup(h(Diagram, { ...props, graph: graphOf(props) }))
  const names = [...markup.matchAll(/data-node="(\w+)"[^>]*aria-label="([^"]*)"/g)]
  expect(names.map(([, key]) => key)).toEqual(['request', 'review'])
  expect(names[0]?.[2]).toMatch(/There are no fields$/)
  expect(names[1]?.[2]).toMatch(/^Step 2, Review.*Kim Rhee left the organization$/)
})
