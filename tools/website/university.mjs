#!/usr/bin/env node
// #266, DE-4: six months of the demo university as the first page plays them:
// which step each request stood at, from when to when. It reads a server's
// database that holds the demo (`coforms demo prepare`), and folds each request
// with the engine's own `staysOf`, as the reports do. No name and no answer is
// in the file.
//
//   COFORMS_DATABASE_URL=postgres://... node tools/website/university.mjs
//
// It writes tools/website/university.json. Run it again when the demo changes.

import { writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import pg from 'pg'

registerHooks({
  resolve(specifier, context, next) {
    if (/^\.{1,2}\/.*\.js$/.test(specifier) && context.parentURL?.endsWith('.ts')) {
      return next(specifier.replace(/\.js$/, '.ts'), context)
    }
    return next(specifier, context)
  },
})
const { staysOf } = await import('../../engine/stays.ts')
const FLOWS = Object.values((await import('../../server/demo/flows/index.ts')).FLOWS)

const HOUR = 3_600_000
const pool = new pg.Pool({ connectionString: process.env.COFORMS_DATABASE_URL })
const rows = async (sql, values) => (await pool.query(sql, values)).rows

const keys = new Set(FLOWS.map((flow) => flow.key))
const versions = await rows('select slug, version, content_hash, definition from flow_versions')
const newest = (slug) =>
  versions.filter((one) => one.slug === slug).sort((a, b) => b.version - a.version)[0].definition
const forms = FLOWS.map((flow) => {
  const steps = newest(flow.key).steps.slice(1)
  return {
    title: flow.title,
    slug: flow.key,
    steps: steps.map((step) => ({
      key: step.key,
      name: step.label ?? step.key.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase()),
      due: step.deadlineMinutes === undefined ? 0 : Math.round(step.deadlineMinutes / 60),
    })),
  }
})

const instances = await rows(
  `select i.id, i.flow_slug, i.definition_version from instances i
   join seed_records s on s.kind = 'instance' and s.id = i.id where i.submitted order by i.id`
)
const events = new Map()
for (const one of await rows(
  `select seq, operation_id, type, at, actor, payload from events
   where payload ? 'instanceId' order by seq`
)) {
  const id = one.payload.instanceId
  if (!events.has(id)) events.set(id, [])
  events.get(id).push({
    seq: Number(one.seq),
    operationId: one.operation_id,
    type: one.type,
    at: Number(one.at),
    actor: one.actor,
    payload: one.payload,
  })
}

const all = []
for (const one of instances) {
  if (!keys.has(one.flow_slug)) continue
  const { definition } = versions.find(
    (v) => v.slug === one.flow_slug && v.content_hash === one.definition_version
  )
  const stays = staysOf(definition, events.get(one.id) ?? [])
  if (stays.length > 0) all.push({ form: FLOWS.findIndex((f) => f.key === one.flow_slug), stays })
}
const from = Math.floor(Math.min(...all.map((one) => one.stays[0].from)) / HOUR) * HOUR
const last = Math.max(...all.flatMap((one) => one.stays.map((stay) => stay.to ?? stay.from)))
const hour = (at) => Math.round((at - from) / HOUR)
const requests = all
  .map(({ form, stays }) => [
    form,
    stays.map((stay) => [
      // The request form is -1: somebody sent the request back to its requester.
      forms[form].steps.findIndex((step) => step.key === stay.step),
      hour(stay.from),
      stay.to === undefined ? -1 : hour(stay.to),
    ]),
  ])
  .sort((a, b) => a[1][0][1] - b[1][0][1])
const text = JSON.stringify({ from, hours: hour(last), forms, requests })
writeFileSync(new URL('university.json', import.meta.url), `${text}\n`)
process.stdout.write(`${requests.length} requests, ${text.length} bytes, ${new Date(from)}\n`)
await pool.end()
