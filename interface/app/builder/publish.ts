// Issue #294, DF-2, DF-6, VT-6, AC-4: publishing. The question says what the
// people who fill in the form will see change and who changed it, and offers
// the permissions without which a named person could not answer.

import {
  type AttributedChange,
  publishFlow,
  readFlowDiff,
  readFlowGrants,
} from '../../client/client.js'
import { dialog, toast } from '../ui.js'
import { el } from './dom.js'
import { wordsOf } from './edits.js'
import { grantOutcome, missingGrants } from './grants.js'
import { split } from './merge.js'
import { addStarter } from './starters.js'
import {
  type Builder,
  messageOf,
  nameOf,
  partName,
  placeName,
  placeOfPath,
  row,
  targetWords,
  valueWords,
} from './state.js'

/** One change in words: "Summary: Label is now “Course”". */
export function changeWords(builder: Builder, change: AttributedChange): string {
  const place = placeOfPath(change.path)
  const parts = split(change.path)
  const name = place === 'flow' ? 'The form' : placeName(builder, place)
  const what = partName(change.path)
  const last = parts.at(-1) ?? ''
  const isEntry = what === '' || (parts.length === 2 && parts[0] === 'steps')
  if (isEntry && /\badded\b/.test(change.message)) return `${wordsOf(name)} is new`
  if (isEntry && /\bremoved\b/.test(change.message)) return `${wordsOf(last)} is removed`
  if (what.startsWith('Order')) return `${wordsOf(name)}: the order changed`
  if (change.after === undefined && change.before === undefined) return `${name}: ${change.message}`
  const value = valueWords(builder, change.path, change.after)
  return `${wordsOf(name)}: ${what === '' ? wordsOf(last) : what} ${change.after === undefined ? 'is cleared' : `is now “${value}”`}`
}

async function changesOf(builder: Builder): Promise<readonly string[]> {
  if (builder.publishedVersion === undefined) {
    const fields = builder.model.steps.reduce((sum, step) => sum + step.fields.length, 0)
    const count = (amount: number, noun: string): string =>
      `${amount} ${noun}${amount === 1 ? '' : 's'}`
    return [
      `The first version, with ${count(builder.model.steps.length, 'step')} and ${count(fields, 'field')}`,
    ]
  }
  const diff = await readFlowDiff(builder.slug, String(builder.publishedVersion), 'draft')
  const lines = diff.changes.map((change) => {
    const by =
      change.actor === undefined || change.actor === builder.actor
        ? ''
        : ` (${nameOf(builder, change.actor)})`
    return `${changeWords(builder, change)}${by}`
  })
  return [...new Set(lines)]
}

export async function publish(builder: Builder): Promise<void> {
  const { sync } = builder
  const say = (message: string): void => {
    builder.message = message
    builder.render()
  }
  await sync.flush()
  const state = sync.state()
  if (state === 'offline' || state === 'refused' || state === 'saving') {
    say(
      state === 'refused'
        ? `Not published, because the draft is not saved: ${sync.reason()}`
        : 'Not published: the last edits are not saved yet.'
    )
    return
  }
  try {
    const [changes, grants] = await Promise.all([
      changesOf(builder).catch(() => ['The draft as it is now']),
      readFlowGrants(builder.slug).catch(() => undefined),
    ])
    if (changes.length === 0) {
      say(`Nothing changed since version ${builder.publishedVersion}.`)
      return
    }
    const missing =
      grants === undefined
        ? []
        : missingGrants(builder.model, grants, builder.slug, builder.starters, builder.actor)
    const give = el('input', { type: 'checkbox', checked: true, dataset: { publishGrants: '' } })
    const people = [
      ...new Set(
        missing.map((grant) =>
          targetWords(builder, grant.target === 'starter' ? grant.principal : grant.target)
        )
      ),
    ]
    const { teams, groups } = builder.directory
    const starter =
      builder.starters.length > 0 || teams.length + groups.length === 0
        ? undefined
        : el(
            'select',
            { dataset: { publishStarter: '' } },
            el('option', { value: '' }, 'Only people who may build it'),
            [...groups, ...teams].map((entry) =>
              el('option', { value: entry.target }, targetWords(builder, entry.target))
            )
          )
    const conflicts = sync.conflicts().length
    const answer = await dialog({
      title:
        builder.publishedVersion === undefined
          ? 'Publish this form?'
          : `Publish version ${builder.publishedVersion + 1}?`,
      body: [
        el(
          'ul',
          { class: 'b-changes', dataset: { publishChanges: '' } },
          changes.map((line) => el('li', {}, line))
        ),
        builder.publishedVersion === undefined
          ? null
          : el(
              'p',
              { class: 'small muted' },
              'Submissions that are already sent stay on their version.'
            ),
        starter === undefined ? null : row('Who can start it', starter),
        conflicts === 0
          ? null
          : el(
              'p',
              { class: 'small' },
              `${conflicts} ${conflicts === 1 ? 'place still needs' : 'places still need'} your choice. The other person’s value is published there.`
            ),
        missing.length === 0
          ? null
          : el(
              'label',
              { class: 'inline' },
              give,
              `Let ${people.map((name) => (name === 'You' ? 'you' : name)).join(', ')} answer the steps that name them`
            ),
      ],
      actions: [
        { label: 'Not now', kind: 'quiet' },
        { label: 'Publish', value: 'publish', kind: 'primary' },
      ],
    })
    if (answer !== 'publish') return
    const published = await publishFlow({ version: sync.server().version }, builder.slug)
    builder.publishedVersion = published.version
    builder.published = `Published version ${published.version}, content ${published.contentHash.slice(0, 8)}`
    say('Published')
    await sync.refresh()
    if (starter !== undefined && starter.value !== '') await addStarter(builder, starter.value)
    if (missing.length > 0 && give.checked) {
      for (const grant of missing) await grantOutcome(builder, grant)
      toast(`Version ${published.version} is open, and the people it names can answer.`)
    } else toast(`Version ${published.version} is open for new submissions.`)
    builder.render()
  } catch (error: unknown) {
    say(messageOf(error))
  }
}
