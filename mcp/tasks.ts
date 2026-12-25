// AG-3, AG-4, AG-6, VT-1: the tools about the person and their work. The last
// one prepares a decision. None of them decides, and the engine would refuse it.

import { and, humanize, listed } from '../engine/wording.js'
import { Refusal, sameChange } from './api.js'
import type { JsonObject } from './protocol.js'
import {
  answersFor,
  fieldRefusal,
  inPlaceSchema,
  linkOf,
  partName,
  partOfStep,
  type Row,
  requestArgument,
  requestKeyArgument,
  type View,
  viewOf,
} from './request.js'
import { needsComment, type Page, pageArguments, pageTold, rowSchema } from './requests.js'
import { choice, flag, list, shape, text, whole } from './schema.js'
import { ADDS, READS, type Tool } from './tool.js'
import { line, moment, plural, quoted, sentences } from './words.js'

/** What each permission of a key lets an agent do, for a model and its person (AG-1). */
const CAN: Readonly<Record<string, string>> = {
  read: 'read the forms, the requests and the tasks that the person may read',
  build: 'make a form, check it, try it and save its draft',
  fill: 'start a request, fill in its draft and comment on the requests of the person',
  submit: 'send a request that asks for no signature',
  prepare: 'prepare a decision for the person',
}

const NEVER = [
  'decide, approve, reject or return a request',
  'sign',
  'publish a form',
  'change who may do what',
  'take, assign or give back a task',
  'say that somebody is away or who stands in for them',
  'withdraw, cancel or undo anything',
]

export const whoami: Tool = {
  name: 'whoami',
  title: 'Who you act for',
  description:
    'Says which person you act for, what this key lets you do, on which forms and until when, and what no key ever allows. Use it at the start, and when a call was refused.',
  needs: 'read',
  annotations: READS,
  inputSchema: shape({}),
  outputSchema: shape(
    {
      person: shape(
        { name: text('Their full name.') },
        { email: text('Their email address.') },
        'The person that you act for. Everything that you do is recorded with their name and yours.'
      ),
      youCan: list('What this key allows, where the person may do it too.', { type: 'string' }),
      youCanNever: list('What only a person can do.', { type: 'string' }),
      waitingForThePerson: whole('How many requests wait for the person now.'),
      link: text('The inbox of the person.'),
    },
    {
      organization: text('The organization of this installation.'),
      standsInFor: list('Who is away now and has the person of the key as their stand-in.', {
        type: 'string',
      }),
      key: shape(
        {
          name: text('What people read beside the name of the person.'),
          may: list('The permissions.', { type: 'string' }),
          forms: list('The short names of the forms, or * for all of them.', { type: 'string' }),
          until: text('When the key stops.'),
        },
        {},
        'The key that you use.'
      ),
    }
  ),
  run: async (_: JsonObject, api) => {
    const { principal, organization, agent, inbox = 0, standsInFor = [] } = await api.whoAmI()
    const away = [...new Set(standsInFor.map(({ person }) => line(person.displayName)))]
    const may = agent?.may ?? Object.keys(CAN)
    const can = may.map((permission) => CAN[permission] ?? permission)
    const everywhere = agent === undefined || agent.flows.includes('*')
    return {
      say: sentences(
        `You act for ${line(principal.displayName)}${organization ? ` at ${line(organization)}` : ''}.`,
        away.length > 0 &&
          `They stand in for ${and(away)}, who ${away.length === 1 ? 'is' : 'are'} away.`,
        `You can ${can.join('; ')}.`,
        !everywhere && `Only on ${plural(agent.flows.length, 'form')}: ${agent.flows.join(', ')}.`,
        `You can never ${NEVER.join('; ')}. A person does that on the page.`,
        agent !== undefined && `The key stops at ${moment(agent.expiresAt)}.`
      ),
      data: {
        person: {
          name: line(principal.displayName),
          ...(principal.email === undefined ? {} : { email: principal.email }),
        },
        youCan: can,
        youCanNever: NEVER,
        waitingForThePerson: inbox,
        link: api.link('/inbox'),
        ...(organization ? { organization } : {}),
        ...(away.length === 0 ? {} : { standsInFor: away }),
        ...(agent === undefined
          ? {}
          : {
              key: {
                name: line(agent.name),
                may: agent.may,
                forms: agent.flows,
                until: moment(agent.expiresAt),
              },
            }),
      },
    }
  },
}

type TaskRow = Row & {
  readonly allowedOutcomes: readonly string[]
  readonly outcomeLabels?: Readonly<Record<string, string>>
  readonly needsAnswers: boolean
  /** The parts of the step that wait for the person (WF-6). */
  readonly myParts?: readonly string[]
}

export const myTasks: Tool = {
  name: 'my_tasks',
  title: 'The tasks of the person',
  description:
    'Lists what waits for the person of this key, the nearest due time first: tasks that they may decide on, also in the place of somebody who is away (inPlaceOf), and requests of theirs that came back. Use it for "what do I have to do". Read a request with read_request before you say anything about it.',
  needs: 'read',
  annotations: READS,
  inputSchema: shape(
    {},
    {
      show: choice(
        'assigned is everything that waits for the person (the default), available the part that nobody took yet, returned what came back to them for changes, started their own open requests and drafts.',
        ['assigned', 'available', 'returned', 'started']
      ),
      ...pageArguments,
    }
  ),
  outputSchema: shape(
    {
      requests: list(
        'The requests of this page.',
        rowSchema({
          canChoose: list(
            'What the person may choose on it.',
            shape({
              outcome: text('The key, for prepare_decision.'),
              label: text('What the button says.'),
            })
          ),
          needsAnswers: flag('Whether the person has to fill something in to decide.'),
          yourParts: list(
            'The parts of the step that wait for the person: none on a step without parts. Each one takes a decision of its own.',
            shape({
              part: text('The key, for prepare_decision.'),
              name: text('What people call it.'),
            })
          ),
        })
      ),
      total: whole('How many there are, over all pages.'),
      counts: shape(
        {
          assigned: whole('Everything that waits for the person.'),
          available: whole('What nobody took yet.'),
          returned: whole('What came back to the person.'),
          started: whole('What the person started and is still open.'),
        },
        {},
        'How many requests each list holds.'
      ),
    },
    { nextCursor: text('Give it as cursor for the next page; absent on the last one.') }
  ),
  run: async (
    { show = 'assigned', limit = 20, cursor }: { show?: string; limit?: number; cursor?: string },
    api
  ) => {
    const search = new URLSearchParams({
      tab: show,
      limit: String(limit),
      ...(cursor === undefined ? {} : { cursor }),
    })
    const page = await api.get<
      Omit<Page, 'items'> & { readonly items: readonly TaskRow[]; readonly counts: JsonObject }
    >(`/api/v1/inbox/requests?${search}`)
    const { say, data } = pageTold(api, page, 'request', 'requests')
    const rows = data.requests as readonly JsonObject[]
    return {
      say,
      data: {
        ...data,
        requests: rows.map((row, index) => {
          const {
            allowedOutcomes,
            outcomeLabels,
            needsAnswers,
            myParts = [],
            parts,
          } = page.items[index]
          return {
            ...row,
            canChoose: allowedOutcomes.map((outcome) => ({
              outcome,
              label: outcomeLabels?.[outcome] ?? humanize(outcome),
            })),
            needsAnswers,
            yourParts: myParts.map((key) => ({
              part: key,
              name: partName(parts?.find((part) => part.key === key) ?? { key }),
            })),
          }
        }),
        counts: page.counts,
      },
    }
  },
}

export const prepareDecision: Tool = {
  name: 'prepare_decision',
  title: 'Prepare a decision',
  description:
    'Puts a proposal in front of the person of this key, on a request that waits for them: an outcome, the words to say with it and the reasons. It decides nothing: the request stays where it is until the person presses a button, and they can change the proposal or set it aside. Read the request with read_request first, and give the answers that your proposal rests on as reasons. A new proposal takes the place of your last one.',
  needs: 'prepare',
  annotations: ADDS,
  inputSchema: shape(
    {
      request: requestArgument,
      outcome: text('One of canChoose of read_request, for example approve.', { minLength: 1 }),
      because: list(
        'Why, one to twenty reasons. Each is either an answer of the request, by its key, or a sentence of your own.',
        shape(
          {},
          {
            answer: text('The key of an answer that the proposal rests on.'),
            reason: text('A short sentence.', { minLength: 1, maxLength: 500 }),
          }
        ),
        { minItems: 1, maxItems: 20 }
      ),
    },
    {
      part: text(
        'The part of the step that it is for, from yourParts of read_request. Needed when the person has more than one: one call for each part.',
        { minLength: 1 }
      ),
      comment: text(
        'The words that the person could send with the decision. The person who asks reads them, so write to them.',
        { maxLength: 4000 }
      ),
      answers: {
        type: 'object',
        description:
          'Answers for the fields that the person fills in on this step, by key. Never a file or a signature.',
        additionalProperties: true,
      },
      requestKey: requestKeyArgument,
    }
  ),
  outputSchema: shape(
    {
      request: text('The number of the request.'),
      outcome: text('What you proposed.'),
      preparedFor: text('The person who decides.'),
      decided: flag('Always false.'),
      link: text('The page where the person decides.'),
    },
    { inPlaceOf: inPlaceSchema, part: text('The part of the step that it is for.') }
  ),
  run: async (
    {
      request,
      part,
      outcome,
      because,
      comment,
      answers,
      requestKey,
    }: {
      request: string
      part?: string
      outcome: string
      because: readonly { readonly answer?: string; readonly reason?: string }[]
      comment?: string
      answers?: JsonObject
      requestKey?: string
    },
    api
  ) => {
    const view = await viewOf(api, request)
    if (view.allowedOutcomes.length === 0) {
      throw new Refusal(
        `Nothing was prepared. ${view.number} does not wait for a decision of this person now. my_tasks lists what does.`
      )
    }
    const seat = partFor(view, part)
    const allowed = seat?.allowedOutcomes ?? view.allowedOutcomes
    if (!allowed.includes(outcome)) {
      throw new Refusal(
        `Nothing was prepared. The person may choose ${listed(allowed)} on ${view.number}, and not ${quoted(outcome)}.`
      )
    }
    if (needsComment(view, outcome) && !comment?.trim()) {
      throw new Refusal(
        `Nothing was prepared. The outcome ${outcome} needs a comment that says why. Add comment.`
      )
    }
    const reasons = because.map(({ answer, reason }) => {
      if ((answer === undefined) === (reason === undefined)) {
        throw new Refusal(
          'Nothing was prepared. Each entry of because has either answer or reason, not both and not none.'
        )
      }
      if (reason !== undefined) return { text: reason }
      if (!view.fields.some((field) => field.key === answer)) {
        throw new Refusal(
          `Nothing was prepared. ${view.number} shows this person no answer ${quoted(answer ?? '')}. It shows ${view.fields.map((field) => field.key).join(', ')}.`
        )
      }
      return { field: answer }
    })
    const mine = view.fields.filter((field) => view.editable.includes(field.key))
    const values = answers === undefined ? undefined : await answersFor(api, mine, answers)
    const id = await api.changeId('prepare_decision', view.instanceId, requestKey)
    const proposal = {
      ...(seat === undefined ? {} : { part: seat.key }),
      outcome,
      because: reasons,
      ...(comment === undefined ? {} : { comment }),
      ...(values === undefined ? {} : { values }),
    }
    try {
      const held = await api.change(id, 'task.prepared@1', {
        instanceId: view.instanceId,
        version: view.version,
        ...proposal,
      })
      sameChange(proposal, held, requestKey)
    } catch (error) {
      fieldRefusal(error, view.fields, 'Nothing was prepared.')
    }
    const { principal } = await api.whoAmI()
    const name = line(principal.displayName)
    const { standsFor } = seat ?? view
    const named = seat === undefined ? '' : ` for ${partOfStep(view, seat.key)}`
    const away = standsFor === undefined ? undefined : line(view.names?.[standsFor] ?? 'somebody')
    return {
      say: `The proposal ${quoted(view.outcomeLabels?.[outcome] ?? humanize(outcome))} on ${view.number}${named} is in front of ${name}. Nothing is decided: ${name} reads it on the page and decides${away === undefined ? '' : ` for ${away}, who is away`}.`,
      data: {
        request: view.number,
        outcome,
        preparedFor: name,
        ...(seat === undefined ? {} : { part: seat.key }),
        ...(away === undefined ? {} : { inPlaceOf: away }),
        decided: false,
        link: linkOf(api, {
          id: view.instanceId,
          number: view.number,
          state: view.status.state,
        }),
      },
    }
  },
}

/**
 * The part that a proposal is for (WF-6): the one that the model names, or the
 * only one that waits for the person. Undefined on a step without parts.
 */
function partFor(
  view: View,
  part: string | undefined
): NonNullable<View['myParts']>[number] | undefined {
  const mine = view.myParts ?? []
  const names = mine.map(({ key }) => `${key} (${partOfStep(view, key)})`)
  if (mine.length === 0) {
    if (part === undefined) return undefined
    throw new Refusal(
      `Nothing was prepared. The open step of ${view.number} has no parts, so leave part out.`
    )
  }
  const found =
    part === undefined && mine.length === 1 ? mine[0] : mine.find(({ key }) => key === part)
  if (found !== undefined) return found
  throw new Refusal(
    part === undefined
      ? `Nothing was prepared. The person decides for more than one part of this step: ${and(names)}. Give the part, one call for each.`
      : `Nothing was prepared. The part ${quoted(part)} does not wait for the person on ${view.number}. These do: ${and(names)}.`
  )
}
