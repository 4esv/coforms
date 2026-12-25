// AG-6, S06, VT-7, VT-8, FM-4, I1: the tools that start, fill in, send, find and
// read a request, and comment on one.

import { conditionText } from '../engine/cases.js'
import { fieldsOf } from '../engine/definition.js'
import { validateField } from '../engine/fields.js'
import { and, humanize, outcomePast } from '../engine/wording.js'
import { type Api, ApiRefusal, idFrom, Refusal, sameChange } from './api.js'
import { formArgument, publishedForm } from './forms.js'
import type { JsonObject } from './protocol.js'
import {
  answersFor,
  answersOf,
  answersSchema,
  type Field,
  fieldRefusal,
  inPlaceSchema,
  instancePath,
  linkOf,
  missingSchema,
  missingWords,
  openStep,
  type Prepared,
  partName,
  partOfStep,
  peopleSchema,
  type Row,
  requestArgument,
  requestKeyArgument,
  rowOf,
  standing,
  stillMissing,
  type View,
  viewOf,
  waitsFor,
  waitsSchema,
  yourPartsSchema,
} from './request.js'
import { answerShape, choice, flag, list, shape, text, whole } from './schema.js'
import { ADDS, READS, REPLACES, type Told, type Tool } from './tool.js'
import { agentNamed, line, moment, plural, quoted, sentences } from './words.js'

const draftOutput = answerShape(
  {
    request: text('The number of the request.'),
    state: text('draft until it is sent.'),
    link: text('The page where the person looks at it and changes it.'),
    stillMissing: missingSchema,
    readyToSubmit: flag('Whether every required answer is there.'),
  },
  {}
)

/** What start_request and fill_request answer: the draft and what it still needs. */
async function draftTold(api: Api, view: View, first: string): Promise<Told> {
  const missing = stillMissing(view)
  const byPerson = missing.filter((one) => one.onlyAPerson)
  return {
    say: sentences(
      first,
      missing.length === 0
        ? 'Every required answer is there. Show the person what you filled in before submit_request sends it.'
        : `It still needs ${plural(missing.length, 'answer')}: ${missingWords(missing)}. Ask the person; do not make up an answer.`,
      byPerson.length > 0 &&
        `Only the person can add ${missingWords(byPerson)}, on the page. Give them the link.`
    ),
    data: {
      request: view.number,
      state: view.status.state,
      link: linkOf(api, { id: view.instanceId, number: view.number, state: view.status.state }),
      stillMissing: missing,
      readyToSubmit: missing.length === 0,
    },
  }
}

/** Refuse a value that its field would not take, before a draft holds it (FM-4). */
function refuseWrongValues(fields: readonly Field[], answers: JsonObject): void {
  const errors = fields.flatMap((field) => {
    const value = answers[field.key]
    // `null` empties an answer, and the options of another system are known to the server alone.
    if (value === undefined || value === null) return []
    if (field.options === undefined && /select|radio/.test(field.control)) return []
    const error = validateField(field as never, value)
    return error === undefined ? [] : [error]
  })
  if (errors.length > 0) {
    fieldRefusal(new ApiRefusal(409, { errors }), fields, 'Nothing was written.')
  }
}

export const startRequest: Tool = {
  name: 'start_request',
  title: 'Start a request',
  description:
    'Starts a private draft of the person on a form, with the answers that you have, and says what is still missing. Nobody else sees it before submit_request sends it. Use read_form first.',
  needs: 'fill',
  annotations: ADDS,
  inputSchema: shape(
    { form: formArgument },
    {
      answers: {
        type: 'object',
        description:
          'Answers by the key of each field, such as {"destination": "Bergen", "total": 380}. Give only what the person said or what stands in their documents.',
        additionalProperties: true,
      },
      requestKey: requestKeyArgument,
    }
  ),
  outputSchema: draftOutput,
  run: async (
    { form, answers = {}, requestKey }: { form: string; answers?: JsonObject; requestKey?: string },
    api
  ) => {
    const { definition } = await publishedForm(api, form)
    const fields = fieldsOf(definition.steps[0]) as readonly Field[]
    const values = await answersFor(api, fields, answers)
    refuseWrongValues(fields, values)
    const id = await api.changeId('start_request', form, requestKey)
    const held = await api.change(id, 'instance.started@1', {
      flow: form,
      instanceId: idFrom([id, 'request']),
      values,
    })
    sameChange(values, held.values, requestKey)
    const view = await viewOf(api, String(held.instanceId))
    return draftTold(api, view, `${view.number} is started as a draft on the form ${form}.`)
  },
}

export const fillRequest: Tool = {
  name: 'fill_request',
  title: 'Fill in a request',
  description:
    'Writes answers into a draft, also into a request that came back for changes, leaves the others as they are, and says what is still missing. It cannot add a file or a signature.',
  needs: 'fill',
  annotations: ADDS,
  inputSchema: shape(
    {
      request: requestArgument,
      answers: {
        type: 'object',
        description:
          'Answers by the key of each field; null empties one. Give only what the person said or what stands in their documents.',
        additionalProperties: true,
      },
    },
    { requestKey: requestKeyArgument }
  ),
  outputSchema: draftOutput,
  run: async (
    { request, answers, requestKey }: { request: string; answers: JsonObject; requestKey?: string },
    api
  ) => {
    const view = await draftOnly(api, request, 'its answers cannot be changed here')
    const mine = await requestFields(api, view)
    const values = await answersFor(api, mine, answers)
    refuseWrongValues(mine, values)
    const held = await api.change(
      await api.changeId('fill_request', view.instanceId, requestKey),
      'draft.edited@1',
      { instanceId: view.instanceId, values }
    )
    sameChange(values, held.values, requestKey)
    const count = Object.keys(values).length
    return draftTold(
      api,
      await viewOf(api, view.instanceId),
      `${plural(count, 'answer is', 'answers are')} written to ${view.number}.`
    )
  },
}

/**
 * Every field that the person may fill in on the request form, also one that
 * shows only after another answer: both may come in the same call. A draft is
 * always on the newest version (RT-6).
 */
async function requestFields(api: Api, view: View): Promise<readonly Field[]> {
  const row = await rowOf(api, view)
  if (row === undefined) return view.fields.filter((field) => view.editable.includes(field.key))
  const [form] = (await publishedForm(api, row.flowSlug)).definition.steps
  return fieldsOf(form).filter((field) => form.editable?.includes(field.key) ?? true)
}

/** A draft of the person, or the refusal that says who has the request now. */
async function draftOnly(api: Api, request: string, what: string): Promise<View> {
  const view = await viewOf(api, request)
  if (view.status.state === 'draft') return view
  throw new Refusal(
    `Nothing was written. ${view.number} was sent already, so ${what}. Whoever decides can return it for changes; the person can also withdraw it on the page: ${linkOf(api, { id: view.instanceId, number: view.number, state: view.status.state })}`
  )
}

const whereOutput = {
  request: text('The number of the request.'),
  state: text('draft, waiting, in-progress, done, withdrawn or cancelled.'),
  link: text('The page of the request.'),
}

export const submitRequest: Tool = {
  name: 'submit_request',
  title: 'Send a request',
  description:
    'Sends a draft to the people who decide, who get an email at once. Use it only when the person told you to send this request. A form that asks for a signature on the request is for the person to send, on the page.',
  needs: 'submit',
  annotations: REPLACES,
  inputSchema: shape({ request: requestArgument }, { requestKey: requestKeyArgument }),
  outputSchema: answerShape(whereOutput, { waitsFor: waitsSchema }),
  run: async ({ request, requestKey }: { request: string; requestKey?: string }, api) => {
    const view = await viewOf(api, request)
    const id = await api.changeId('submit_request', view.instanceId, requestKey)
    if (view.status.state !== 'draft' && requestKey === undefined) {
      await draftOnly(api, request, 'it cannot be sent again')
    }
    try {
      await api.change(id, 'instance.submitted@1', {
        instanceId: view.instanceId,
        version: view.version,
      })
    } catch (error) {
      if (view.status.state !== 'draft') await draftOnly(api, request, 'it cannot be sent again')
      const missing = stillMissing(view)
      const page = linkOf(api, { id: view.instanceId, number: view.number, state: 'draft' })
      if (missing.length > 0 && error instanceof ApiRefusal && error.body.code === undefined) {
        const byPerson = missing.filter((one) => one.onlyAPerson)
        const answers = missing.filter((one) => !one.onlyAPerson)
        throw new Refusal(
          sentences(
            'Nothing was sent.',
            answers.length > 0 &&
              `${view.number} still needs ${missingWords(answers)}. Ask the person, and give the answers with fill_request.`,
            byPerson.length > 0 &&
              `A person has to add ${missingWords(byPerson)} on the page, and no tool can: ${page}`
          )
        )
      }
      // A signature stands for its person, so the whole form is theirs to send (AG-3).
      if (error instanceof ApiRefusal && error.body.code === 'agent-refused') {
        throw new Refusal(`${error.message} The page of the draft: ${page}`)
      }
      fieldRefusal(error, view.fields, 'Nothing was sent.')
    }
    const now = await viewOf(api, view.instanceId)
    const row = await rowOf(api, now)
    const waits = row === undefined ? undefined : waitsFor(row)
    return {
      say: sentences(
        row === undefined ? `${now.number} is sent.` : 'Sent.',
        row !== undefined && standing(row, api.ground.clock())
      ),
      data: {
        request: now.number,
        state: now.status.state,
        link: linkOf(api, { id: now.instanceId, number: now.number, state: now.status.state }),
        ...(waits === undefined ? {} : { waitsFor: waits }),
      },
    }
  },
}

const STATES = [
  'waiting',
  'unclaimed',
  'overdue',
  'unroutable',
  'done',
  'rejected',
  'withdrawn',
  'cancelled',
  'draft',
] as const

export const rowSchema = (more: Readonly<Record<string, JsonObject>> = {}): JsonObject =>
  shape(
    {
      ...whereOutput,
      form: text('The short name of the form.'),
      formTitle: text('What people call the form.'),
      startedBy: text('Who asks.'),
      writtenByPeople: peopleSchema(
        { subject: text('What the request is about, from its answers.') },
        { answers: { type: 'object', description: 'The answers that you asked for, by key.' } }
      ),
      ...more,
    },
    {
      step: text('The open step, as people call it.'),
      waitsFor: waitsSchema,
      inPlaceOf: inPlaceSchema,
      sent: text('When it was first sent.'),
      result: text('How it ended, when an outcome ended it.'),
    }
  )

export function rowTold(api: Api, row: Row, answers = false): JsonObject {
  const waits = waitsFor(row)
  return {
    request: row.number,
    state: row.state,
    link: linkOf(api, row),
    form: row.flowSlug,
    formTitle: row.flowTitle ?? row.flowSlug,
    startedBy: line(row.starter.displayName),
    ...(row.currentStep === undefined ? {} : { step: openStep(row) }),
    ...(waits === undefined ? {} : { waitsFor: waits }),
    ...(row.standsFor === undefined ? {} : { inPlaceOf: line(row.standsFor.displayName) }),
    ...(row.submittedAt === undefined ? {} : { sent: moment(row.submittedAt) }),
    ...(row.result === undefined ? {} : { result: row.result }),
    writtenByPeople: {
      subject: row.subject,
      ...(answers ? { answers: row.fields ?? {} } : {}),
    },
  }
}

export const pageArguments = {
  limit: whole('How many at most; 20 without it.', 1, 100),
  cursor: text('The nextCursor of the answer before, with the same filters.'),
}
const DAY = 'as YYYY-MM-DD, today, today-30 or today+7'

export const findRequests: Tool = {
  name: 'find_requests',
  title: 'Find requests',
  description:
    'Lists the requests that the person may read, with who each one waits for. Use it for "where is my trip" or "what is overdue in purchasing"; for what the person has to do, use my_tasks. It gives the subject of each, and answers only by answerKeys.',
  needs: 'read',
  annotations: READS,
  inputSchema: shape(
    {},
    {
      query: text('Words of the subject, the number or who asks.', {
        maxLength: 200,
      }),
      form: formArgument,
      state: choice(
        "waiting: a step is open; unclaimed: nobody took it; unroutable: it reaches nobody; draft: the person's own. Without it, all but drafts.",
        STATES
      ),
      startedByMe: flag('Only the ones that the person started.'),
      sentFrom: text(`The first day of sending, ${DAY}.`),
      sentTo: text('The last day of sending, in the same form.'),
      sort: choice(
        'What comes first: the longest wait (the default), the newest, or the nearest due time.',
        ['waiting', 'newest', 'due']
      ),
      answerKeys: list(
        'Keys of answers to show for each, from read_form. It needs form.',
        { type: 'string' },
        { maxItems: 20 }
      ),
      ...pageArguments,
    }
  ),
  outputSchema: answerShape(
    {
      requests: list('The requests of this page.', rowSchema()),
      total: whole('How many fit, over all pages.'),
    },
    { nextCursor: text('Give it as cursor for the next page; absent on the last one.') }
  ),
  run: async (
    {
      query,
      form,
      state,
      startedByMe,
      sentFrom,
      sentTo,
      sort = 'waiting',
      answerKeys,
      limit = 20,
      cursor,
    }: {
      query?: string
      form?: string
      state?: string
      startedByMe?: boolean
      sentFrom?: string
      sentTo?: string
      sort?: string
      answerKeys?: readonly string[]
      limit?: number
      cursor?: string
    },
    api
  ) => {
    if (answerKeys !== undefined && form === undefined) {
      throw new Refusal('answerKeys needs form, because each form has its own answers.')
    }
    const asked: Readonly<Record<string, string | undefined>> = {
      q: query,
      flow: form,
      state,
      starter: startedByMe === true ? 'me' : undefined,
      submittedFrom: sentFrom,
      submittedTo: sentTo,
      sort: { waiting: 'age', newest: 'submitted', due: 'due' }[sort],
      fields: answerKeys?.join(','),
      limit: String(limit),
      cursor,
    }
    const search = new URLSearchParams(
      Object.entries(asked).filter((entry): entry is [string, string] => entry[1] !== undefined)
    )
    const found = await api.get<Page>(`/api/v1/instances?${search}`)
    const told = pageTold(api, found, 'request fits', 'requests fit', answerKeys !== undefined)
    if (found.total > 0 || state !== undefined) return told
    return { ...told, say: `${told.say} Drafts are not among them: state draft gives those.` }
  },
}

export type Page = {
  readonly items: readonly Row[]
  readonly total: number
  readonly nextCursor?: string
}

export function pageTold(
  api: Api,
  { items, total, nextCursor }: Page,
  one: string,
  many: string,
  answers = false
): Told {
  const now = api.ground.clock()
  return {
    say: sentences(
      total === 0 ? `No ${one}.` : `${plural(total, one, many)}.`,
      ...items
        .slice(0, 5)
        .map((row) =>
          sentences(
            standing(row, now),
            row.standsFor !== undefined &&
              `It waits for the person of this key too, in the place of ${line(row.standsFor.displayName)}, who is away.`
          )
        ),
      items.length > 5 && 'The rest stands in the data.',
      nextCursor !== undefined && 'There are more; ask again with nextCursor.'
    ),
    data: {
      requests: items.map((row) => rowTold(api, row, answers)),
      total,
      ...(nextCursor === undefined ? {} : { nextCursor }),
    },
  }
}

type Entry = {
  readonly seq: number
  readonly at: number
  readonly actor?: string
  readonly agent?: { readonly name: string }
  readonly standsFor?: string
  readonly prepared?: { readonly agent?: { readonly name: string }; readonly changed: boolean }
  readonly type: string
  readonly stepLabel?: string
  readonly step?: string
  readonly partLabel?: string
  readonly outcome?: string
  readonly outcomeLabel?: string
  readonly comment?: string
  readonly reason?: string
  readonly undone?: boolean
  readonly change?: string
}

type Comment = {
  readonly id: string
  readonly at: number
  readonly actor: string
  readonly agent?: { readonly name: string }
  readonly text: string
  readonly audience: string
  readonly about?: { readonly field?: string; readonly step?: string }
  readonly replyTo?: string
}

const DID: Readonly<Record<string, string>> = {
  'instance.started': 'started the request',
  'instance.submitted': 'sent the request',
  'draft.edited': 'changed the draft',
  'draft.rebound': 'the draft moved to a newer version of the form',
  'step.claimed': 'took the task',
  'step.sent-back': 'returned it for changes',
  'step.taken-over': 'took the task over',
  'step.decider-removed': 'left the people who decide',
  'task.released': 'gave the task back',
  'task.reassigned': 'assigned the task to somebody else',
  'task.reminded': 'sent a reminder',
  'task.prepared': 'prepared a decision',
  'task.prepared-dismissed': 'set a prepared decision aside',
  'instance.withdrawn': 'withdrew the request',
  'instance.cancelled': 'cancelled the request',
  'instance.undone': 'opened the request again',
  'event.undone': 'undid an action',
  'timer.fired': 'a reminder or an escalation went out',
  'user.deprovisioned': 'left the organization',
}

function didWords(entry: Entry): string {
  const type = entry.type.replace(/@\d+$/, '')
  // A returned request has words of its own, and a proposal decided nothing (AG-3).
  if (entry.outcome !== undefined && !['step.sent-back', 'task.prepared'].includes(type)) {
    const labels =
      entry.outcomeLabel === undefined ? undefined : { [entry.outcome]: entry.outcomeLabel }
    const past = outcomePast(entry.outcome, labels)
    return `${past.charAt(0).toLowerCase()}${past.slice(1)}`
  }
  return DID[type] ?? humanize(type).toLowerCase()
}

/** The agent through which a person did something, as every entry says it (AG-2). */
const throughOf = ({ agent }: Pick<Entry, 'agent'>): { readonly through?: string } =>
  agent === undefined ? {} : { through: agentNamed(agent.name) }

/** How many comments come with a request, and how many with a call that reads on in them. */
const NEWEST_COMMENTS = 10
const MORE_COMMENTS = 30

/** One page of a conversation: the newest ones, or the ones before a comment, with how many are older still. */
function commentPage(
  comments: readonly Comment[],
  before: string | undefined,
  number: string
): { readonly page: readonly Comment[]; readonly older: number } {
  const end = before === undefined ? comments.length : comments.findIndex(({ id }) => id === before)
  if (end === -1) {
    throw new Refusal(
      `${number} has no comment ${quoted(before ?? '')} that the person may read. commentsBefore takes the id of a comment, from read_request.`
    )
  }
  const older = Math.max(0, end - (before === undefined ? NEWEST_COMMENTS : MORE_COMMENTS))
  return { page: comments.slice(older, end), older }
}

export const readRequest: Tool = {
  name: 'read_request',
  title: 'Read a request',
  description:
    'Reads one request: who it waits for and since when, its path with the reason for each step that is left out, the answers that the person may see, the comments and the history. Use it before prepare_decision, and for "why is this not done". Files are named and not read.',
  needs: 'read',
  annotations: READS,
  inputSchema: shape(
    { request: requestArgument },
    {
      onlyAnswers: list(
        'Keys of answers, to get only these, in full. Without it, all come, and a very long one is cut.',
        { type: 'string' },
        { minItems: 1, maxItems: 50 }
      ),
      commentsBefore: text(
        `The id of a comment, to get only the ${MORE_COMMENTS} comments before it. Without it, the newest ${NEWEST_COMMENTS} come.`,
        { minLength: 1, maxLength: 200 }
      ),
    }
  ),
  outputSchema: answerShape(
    {
      ...whereOutput,
      form: text('The short name of the form.'),
      formTitle: text('What people call the form.'),
      startedBy: text('Who asks.'),
      path: list(
        'The steps in order.',
        shape(
          {
            step: text('The key of the step.'),
            name: text('What people call it.'),
            state: text(
              'not-reached, unopened (nobody took it yet), opened, completed, skipped or sent-back.'
            ),
          },
          {
            because: text('The condition that leaves it out.'),
            notNeeded: flag('Whether it will be left out as the answers stand now.'),
            entered: text('When the request came to it.'),
            due: text('When it is due.'),
            decisions: list(
              'What each person decided, on a step that asks several.',
              shape(
                { by: text('The person.'), outcome: text('What they chose.') },
                {
                  inPlaceOf: text('Whose decision it is, when somebody stood in for them.'),
                  part: text('The part of the step that it is for.'),
                }
              )
            ),
            waitsForDecisionOf: list('Who has not decided yet.', { type: 'string' }),
            parts: list(
              'The parts that decide at the same time, when the step has parts.',
              shape(
                {
                  part: text('The key.'),
                  name: text('What people call it.'),
                  state: text(
                    'not-reached, waiting, approved, decided (its answer ended the step), closed (another part ended the step first) or skipped.'
                  ),
                  waitsForDecisionOf: list('Who can still decide for it.', { type: 'string' }),
                },
                {
                  because: text('The condition that leaves it out.'),
                  due: text('When it is due.'),
                }
              )
            ),
          }
        )
      ),
      canChoose: list(
        'What the person of the key may choose on the open step. You cannot choose for them; prepare_decision proposes one.',
        shape({
          outcome: text('The key, for prepare_decision.'),
          label: text('What the button says.'),
          commentRequired: flag('Whether the person has to say why.'),
        })
      ),
      writtenByPeople: peopleSchema(
        { subject: text('What the request is about.') },
        {
          answers: answersSchema,
          comments: list(
            'The conversation, oldest first; olderComments says how many came before.',
            shape(
              {
                comment: text('The id, for replyTo of the tool comment.'),
                by: text('Who wrote it.'),
                at: text('When.'),
                text: text('What it says.'),
                onlyForDeciders: flag('Whether the person who asks cannot see it.'),
              },
              {
                through: text('The agent that wrote it for that person.'),
                about: text('The key of the answer or the step that it is about.'),
                replyTo: text('The comment that it answers.'),
              }
            )
          ),
          reasons: list(
            'What people wrote with a decision, a return or another action.',
            shape(
              {
                by: text('Who.'),
                at: text('When.'),
                did: text('What they did.'),
                text: text('What they wrote.'),
              },
              { through: text('The agent that wrote it for that person.') }
            )
          ),
          prepared: list(
            'What agents prepared for the open step. It decides nothing.',
            shape(
              {
                agent: text('The agent.'),
                for: text('The person who can use it.'),
                outcome: text('What it proposes.'),
                comment: text('The words that it proposes.'),
                reasons: list('Its reasons, or the answers that it names.', { type: 'string' }),
                outdated: flag('Whether an answer changed since.'),
              },
              {
                inPlaceOf: text('Whose decision it is for, when that person stands in for them.'),
                part: text('The part of the step that it is for.'),
              }
            )
          ),
        }
      ),
    },
    {
      result: text('How it ended, when an outcome ended it.'),
      step: text('The open step, as people call it.'),
      waitsFor: waitsSchema,
      inPlaceOf: inPlaceSchema,
      yourParts: yourPartsSchema({
        canChoose: list('The outcomes that the person may choose for it.', { type: 'string' }),
      }),
      sent: text('When it was first sent.'),
      signatures: list(
        'Who signed, checked now.',
        shape({
          answer: text('The key of the signature.'),
          by: text('Who signed.'),
          at: text('When.'),
          state: text('valid, or changed when an answer changed after it.'),
        })
      ),
      stillMissing: missingSchema,
      olderComments: whole(
        'How many comments are older than the ones here. commentsBefore gives them.'
      ),
      history: list(
        'What happened, oldest first. The comments stand under writtenByPeople alone.',
        shape(
          { at: text('When.'), by: text('Who, or CoForms itself.'), did: text('What.') },
          {
            through: text('The agent that did it for that person.'),
            inPlaceOf: text('The person who was away and for whom it was done.'),
            preparedBy: text('The agent that had prepared the decision.'),
            changedByPerson: flag('Whether the person decided something else than it prepared.'),
            step: text('The step.'),
            part: text('The part of the step, as people call it.'),
            undone: flag('Whether somebody undid it later.'),
          }
        )
      ),
    }
  ),
  run: async (
    {
      request,
      onlyAnswers,
      commentsBefore,
    }: { request: string; onlyAnswers?: readonly string[]; commentsBefore?: string },
    api
  ) => {
    const view = await viewOf(api, request)
    const path = instancePath(view.instanceId)
    const all = onlyAnswers === undefined && commentsBefore === undefined
    const talks = all || commentsBefore !== undefined
    const [{ principal }, row, readers, talk, entries] = await Promise.all([
      api.whoAmI(),
      rowOf(api, view),
      api.get<readonly { readonly id: string; readonly displayName: string }[]>(`${path}/readers`),
      talks
        ? api.get<{
            readonly comments: readonly Comment[]
            readonly names: Readonly<Record<string, string>>
          }>(`${path}/comments`)
        : { comments: [], names: {} },
      all ? api.get<readonly Entry[]>(`${path}/timeline`) : [],
    ])
    const names: Readonly<Record<string, string>> = {
      ...Object.fromEntries(readers.map((person) => [person.id, person.displayName])),
      ...talk.names,
      ...view.names,
      [principal.id]: principal.displayName,
      ...(row === undefined ? {} : { [row.starter.id]: row.starter.displayName }),
    }
    const by = (id: string | undefined): string =>
      id === undefined ? 'CoForms' : line(names[id] ?? 'somebody')
    const missing = view.status.state === 'draft' ? stillMissing(view) : []
    const waits = row === undefined ? undefined : waitsFor(row)
    const { page, older } = commentPage(talk.comments, commentsBefore, view.number)
    // The conversation has the comments, so the history does not say each one again.
    const events = entries.filter((entry) => !entry.type.startsWith('comment.'))
    const reasons = events.flatMap((entry) => {
      const words = entry.comment ?? entry.reason
      return words === undefined
        ? []
        : [
            {
              by: by(entry.actor),
              ...throughOf(entry),
              at: moment(entry.at),
              did: didWords(entry),
              text: words,
            },
          ]
    })
    const answers =
      all || onlyAnswers !== undefined ? answersOf({ ...view, names }, onlyAnswers) : undefined
    const cut = (answers ?? []).filter((one) => one.cutAt !== undefined)
    const unknown = onlyAnswers?.filter((key) => !view.fields.some((field) => field.key === key))
    const choices = view.allowedOutcomes.map((outcome) => ({
      outcome,
      label: view.outcomeLabels?.[outcome] ?? humanize(outcome),
      commentRequired: needsComment(view, outcome),
    }))
    const prepared = (view.prepared ?? []).map((one) => preparedTold(one, by))
    const yours = view.myParts ?? []
    return {
      say: sentences(
        row === undefined ? `${view.number}.` : standing(row, api.ground.clock()),
        choices.length > 0 &&
          `The person of this key may decide on it${seatsTold(view, by)}. You cannot; prepare_decision puts a proposal in front of them${yours.length < 2 ? '' : ', for one part at a time'}.`,
        missing.length > 0 && `It still needs ${missingWords(missing)}.`,
        unknown !== undefined &&
          unknown.length > 0 &&
          `The person sees no answer ${unknown.map(quoted).join(', ')} here.`,
        cut.length > 0 &&
          `Only the beginning is here of ${cut.map((one) => quoted(String(one.answer))).join(', ')}: onlyAnswers gives all of it.`,
        older > 0 &&
          `${plural(older, 'older comment is', 'older comments are')} not here: give the id of the oldest one here as commentsBefore.`
      ),
      data: {
        request: view.number,
        state: view.status.state,
        link: linkOf(api, { id: view.instanceId, number: view.number, state: view.status.state }),
        form: row?.flowSlug ?? '',
        formTitle: row?.flowTitle ?? row?.flowSlug ?? '',
        startedBy: by(row?.starter.id),
        ...(view.status.result === undefined ? {} : { result: view.status.result }),
        ...(row === undefined || waits === undefined ? {} : { step: openStep(row) }),
        ...(waits === undefined ? {} : { waitsFor: waits }),
        ...(view.standsFor === undefined || yours.length > 0
          ? {}
          : { inPlaceOf: by(view.standsFor) }),
        ...(yours.length === 0
          ? {}
          : {
              yourParts: yours.map(({ key, allowedOutcomes, standsFor }) => ({
                part: key,
                name: partOfStep(view, key),
                canChoose: allowedOutcomes,
                ...(standsFor === undefined ? {} : { inPlaceOf: by(standsFor) }),
              })),
            }),
        ...(row?.submittedAt === undefined ? {} : { sent: moment(row.submittedAt) }),
        path: view.tracker.map((step) => ({
          step: step.key,
          name: step.label ?? humanize(step.key),
          state: step.state,
          ...(step.condition === undefined
            ? step.outcome === undefined
              ? {}
              : { because: `the outcome ${step.outcome} passed over it` }
            : { because: conditionText(step.condition) }),
          ...(step.notNeeded === true ? { notNeeded: true } : {}),
          ...(step.startAt === undefined ? {} : { entered: moment(step.startAt) }),
          ...(step.dueAt === undefined ? {} : { due: moment(step.dueAt) }),
          ...(step.decisions === undefined
            ? {}
            : {
                decisions: step.decisions.map((one) => ({
                  by: by(one.actor),
                  outcome: one.outcome,
                  ...(one.standsFor === undefined ? {} : { inPlaceOf: by(one.standsFor) }),
                  ...(one.part === undefined ? {} : { part: one.part }),
                })),
              }),
          ...(step.parts === undefined
            ? {}
            : {
                parts: step.parts.map((part) => ({
                  part: part.key,
                  name: partName(part),
                  state: part.state,
                  waitsForDecisionOf: (part.pending ?? []).map(by),
                  ...(part.condition === undefined
                    ? {}
                    : { because: conditionText(part.condition) }),
                  ...(part.dueAt === undefined ? {} : { due: moment(part.dueAt) }),
                })),
              }),
          ...(step.pending === undefined ? {} : { waitsForDecisionOf: step.pending.map(by) }),
        })),
        canChoose: choices,
        ...(view.signatures === undefined
          ? {}
          : {
              signatures: view.signatures.map((one) => ({
                answer: one.field,
                by: by(one.signer),
                at: moment(one.at),
                state: one.state,
              })),
            }),
        ...(missing.length === 0 ? {} : { stillMissing: missing }),
        ...(all
          ? {
              history: events.map((entry) => ({
                at: moment(entry.at),
                by: by(entry.actor),
                did: didWords(entry),
                ...throughOf(entry),
                ...(entry.standsFor === undefined ? {} : { inPlaceOf: by(entry.standsFor) }),
                ...(entry.prepared?.agent === undefined
                  ? {}
                  : {
                      preparedBy: agentNamed(entry.prepared.agent.name),
                      changedByPerson: entry.prepared.changed,
                    }),
                ...(entry.step === undefined
                  ? {}
                  : { step: entry.stepLabel ?? humanize(entry.step) }),
                ...(entry.partLabel === undefined ? {} : { part: entry.partLabel }),
                ...(entry.undone === true ? { undone: true } : {}),
              })),
            }
          : {}),
        ...(older === 0 ? {} : { olderComments: older }),
        writtenByPeople: {
          subject: view.subject,
          ...(answers === undefined ? {} : { answers }),
          ...(talks
            ? {
                comments: page.map((one) => ({
                  comment: one.id,
                  by: by(one.actor),
                  ...throughOf(one),
                  at: moment(one.at),
                  text: one.text,
                  onlyForDeciders: one.audience === 'deciders',
                  ...(one.about === undefined ? {} : { about: one.about.field ?? one.about.step }),
                  ...(one.replyTo === undefined ? {} : { replyTo: one.replyTo }),
                })),
              }
            : {}),
          ...(all ? { reasons, ...(prepared.length === 0 ? {} : { prepared }) } : {}),
        },
      },
    }
  },
}

/** ", for Legal in the place of Ruth Okafor, who is away, and for Finance", behind what the person may do. */
function seatsTold(view: View, by: (id: string) => string): string {
  const away = (person: string | undefined): string =>
    person === undefined ? '' : ` in the place of ${by(person)}, who is away`
  const parts = view.myParts ?? []
  if (parts.length === 0) return away(view.standsFor)
  return `, ${and(parts.map(({ key, standsFor }) => `for ${partOfStep(view, key)}${away(standsFor)}`))}`
}

/** What an agent wrote may repeat what people wrote, so it stands with their words. */
const preparedTold = (one: Prepared, by: (id: string) => string): JsonObject => ({
  agent: agentNamed(one.agent.name),
  for: by(one.forPerson),
  ...(one.standsFor === undefined ? {} : { inPlaceOf: by(one.standsFor) }),
  ...(one.part === undefined ? {} : { part: one.part }),
  outcome: one.outcome,
  comment: one.comment ?? '',
  reasons: one.because.map((reason) => reason.text ?? `the answer ${reason.field}`),
  outdated: one.outdated,
})

/** Whether the person has to say why: the form asks it, or the request goes back (WF-2, WF-3). */
export function needsComment(view: View, outcome: string): boolean {
  if (outcome === 'send_back') return true
  const transition = view.transitions?.[outcome]
  if (transition?.comment === 'required') return true
  return transition?.to !== undefined && view.previousSteps.includes(transition.to)
}

export const comment: Tool = {
  name: 'comment',
  title: 'Comment on a request',
  description:
    'Adds a comment to a request, in the name of the person and marked as written through you. Everybody who may read the request sees it, and it is never deleted, so say what the person asked you to say.',
  needs: 'fill',
  annotations: ADDS,
  inputSchema: shape(
    {
      request: requestArgument,
      text: text('The comment, as plain text.', { minLength: 1, maxLength: 4000 }),
    },
    {
      onlyForDeciders: flag(
        'Whether only the people who decide read it, and not the person who asks. The person of the key must be one of them.'
      ),
      aboutAnswer: text('The key of the answer that it is about.'),
      replyTo: text('The id of the comment that it answers, from read_request.'),
      mention: list(
        'Full names of readers of the request. Each one gets an email.',
        { type: 'string' },
        { maxItems: 20 }
      ),
      requestKey: requestKeyArgument,
    }
  ),
  outputSchema: answerShape({
    request: text('The number of the request.'),
    comment: text('The id of the comment.'),
    link: text('The page of the request.'),
    onlyForDeciders: flag('Whether the person who asks cannot see it.'),
    told: list('Who gets an email about it.', { type: 'string' }),
  }),
  run: async (
    {
      request,
      text: words,
      onlyForDeciders = false,
      aboutAnswer,
      replyTo,
      mention = [],
      requestKey,
    }: {
      request: string
      text: string
      onlyForDeciders?: boolean
      aboutAnswer?: string
      replyTo?: string
      mention?: readonly string[]
      requestKey?: string
    },
    api
  ) => {
    const view = await viewOf(api, request)
    const named = await namedReaders(api, view, mention)
    const id = await api.changeId('comment', view.instanceId, requestKey)
    const payload = {
      instanceId: view.instanceId,
      text: words,
      // Without it, a reply keeps to the readers of the comment that it answers (VT-8).
      ...(onlyForDeciders ? { audience: 'deciders' } : {}),
      ...(aboutAnswer === undefined ? {} : { about: { field: aboutAnswer } }),
      ...(replyTo === undefined ? {} : { replyTo }),
      ...(named.length === 0 ? {} : { mentions: named.map((person) => person.id) }),
    }
    const held = await api
      .change(id, 'comment.added@1', payload)
      .catch((error) => commentRefusal(api, view, onlyForDeciders, error))
    sameChange(payload, held, requestKey)
    const inside = held.audience === 'deciders'
    return {
      say: sentences(
        `The comment is on ${view.number}.`,
        inside && 'Only the people who decide read it.',
        named.length > 0 && `${plural(named.length, 'person gets', 'people get')} an email.`
      ),
      data: {
        request: view.number,
        comment: id,
        link: linkOf(api, {
          id: view.instanceId,
          number: view.number,
          state: view.status.state,
        }),
        onlyForDeciders: inside,
        told: named.map((person) => line(person.displayName)),
      },
    }
  },
}

/**
 * What a key may comment on, with the argument of this tool (AG-1). The API says
 * it in its own words, which name no argument here.
 */
async function commentRefusal(
  api: Api,
  view: View,
  onlyForDeciders: boolean,
  error: unknown
): Promise<never> {
  if (!(error instanceof ApiRefusal) || error.body.code !== 'agent-refused') throw error
  const { principal, agent } = await api.whoAmI()
  const may = agent?.may ?? []
  const own = (await rowOf(api, view))?.starter.id === principal.id
  if (may.includes('prepare') && !own && !onlyForDeciders) {
    throw new Refusal(
      `Nothing was written. ${view.number} is the request of somebody else, and there this key comments only for the people who decide. Give onlyForDeciders true when the person wants that: whoever asks does not see such a comment.`
    )
  }
  if (may.includes('fill') || may.includes('prepare')) {
    throw new Refusal(
      `Nothing was written. ${own ? 'A comment on a request of the person needs a key with fill' : 'With fill a key comments on the requests of its own person only, and on others it needs prepare'}. This key may ${may.join(', ')}. Tell the person; they can write it on the page.`
    )
  }
  throw error
}

async function namedReaders(
  api: Api,
  view: View,
  mention: readonly string[]
): Promise<readonly { readonly id: string; readonly displayName: string }[]> {
  if (mention.length === 0) return []
  const readers = await api.get<readonly { readonly id: string; readonly displayName: string }[]>(
    instancePath(view.instanceId, '/readers')
  )
  return mention.map((name) => {
    const fits = readers.filter(
      (person) => person.displayName.toLowerCase() === name.trim().toLowerCase()
    )
    if (fits.length === 1) return fits[0]
    throw new Refusal(
      `Nothing was written. ${fits.length === 0 ? `Nobody called ${quoted(name)} may read ${view.number}` : `${quoted(name)} fits several people`}. The people who may read it: ${readers.map((person) => line(person.displayName)).join(', ')}.`
    )
  })
}

export const REQUEST_TOOLS: readonly Tool[] = [
  startRequest,
  fillRequest,
  submitRequest,
  findRequests,
  readRequest,
]
