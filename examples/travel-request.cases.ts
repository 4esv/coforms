import { defineCases } from 'coforms'
import flow from './travel-request.flow.js'

export default defineCases(flow, {
  people: { ana: { manager: 'ben' }, ben: {} },
  teams: { finance: ['bea', 'ravi'], office: ['dora'] },
  starter: 'ana',
  data: { destination: 'Bergen, Norway', leaves: '2027-03-01', returns: '2027-03-03', total: 380 },
  cases: [
    {
      name: 'a trip up to the limit needs the manager only',
      actions: [{ by: 'ben', outcome: 'approve' }],
      expect: {
        route: ['request', 'manager'],
        skipped: ['finance'],
        who: { manager: ['ben'] },
        fields: { request: { quote: 'optional', insurance: 'optional' } },
        emails: [
          { to: 'ben', step: 'manager' },
          { to: 'ana', kind: 'completed' },
        ],
        done: true,
      },
    },
    {
      name: 'a trip above the limit goes to finance too',
      data: { total: 900, quote: 'quote.pdf' },
      actions: [
        { by: 'ben', outcome: 'approve' },
        { by: 'bea', outcome: 'approve', data: { budget_code: '1100 Exhibits' } },
      ],
      expect: {
        route: ['request', 'manager', 'finance'],
        who: { finance: ['bea', 'ravi'] },
        outcomes: { finance: ['approve', 'send_back'] },
        emails: [{ to: 'ben' }, { to: 'bea' }, { to: 'ravi' }, { to: 'ana', kind: 'completed' }],
        done: true,
      },
    },
    {
      name: 'a trip above the limit needs a quote',
      data: { total: 900 },
      expect: { refused: { quote: 'is required' }, at: 'request' },
    },
    {
      name: 'a trip abroad needs insurance',
      data: { destination: 'Lyon, France' },
      expect: {
        refused: { insurance: 'is required' },
        fields: { request: { insurance: 'required' } },
      },
    },
    {
      name: 'finance cannot approve without a budget code',
      data: { total: 900, quote: 'quote.pdf' },
      actions: [
        { by: 'ben', outcome: 'approve' },
        { by: 'bea', outcome: 'approve' },
      ],
      expect: { refused: { budget_code: 'is required' }, at: 'finance' },
    },
    {
      name: 'the manager sends it back and gets it again',
      actions: [
        { by: 'ben', outcome: 'send_back', comment: 'The dates clash with the opening' },
        { by: 'ana', data: { leaves: '2027-03-08', returns: '2027-03-10' } },
      ],
      expect: {
        at: 'manager',
        emails: [
          { to: 'ben', kind: 'assigned' },
          { to: 'ana', kind: 'sent back' },
          { to: 'ben', kind: 'assigned' },
        ],
      },
    },
    {
      name: 'a manager who does not answer is reminded, then the office hears of it',
      after: 'P5D',
      expect: {
        at: 'manager',
        emails: [
          { to: 'ben', kind: 'assigned' },
          { to: 'ben', kind: 'reminder' },
          { to: 'ben', kind: 'reminder' },
          { kind: 'escalation' },
        ],
      },
    },
    {
      name: 'the director has no manager, so nobody can approve',
      starter: 'ben',
      expect: { who: { manager: [] }, emails: [{ kind: 'unroutable' }] },
    },
  ],
})
