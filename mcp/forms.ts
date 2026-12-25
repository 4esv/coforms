// AG-6, DF-1, DF-6, DX-6, DR-1: the tools that find, read, check, save and try
// a form. None of them publishes: that is for a person (AG-3).

import { conditionText } from '../engine/cases.js'
import {
  type FlowDefinition,
  type FlowStep,
  fieldsOf,
  type RuleEffect,
  type StepCompletion,
  type Target,
} from '../engine/definition.js'
import { isAnswered } from '../engine/fields.js'
import { STARTER_DEFINITION } from '../engine/flow.js'
import { contentHash } from '../engine/instance.js'
import { partTimers, stepForParts, targetsOf } from '../engine/parts.js'
import { listedColumns } from '../engine/rows.js'
import { destinationOf } from '../engine/transitions.js'
import { humanize, outcomeVerb, stepName } from '../engine/wording.js'
import { type Api, ApiRefusal, isObject, plain, Refusal, segment } from './api.js'
import type { JsonObject } from './protocol.js'
import { readAnswers } from './request.js'
import { answerShape, flag, list, open, shape, text, whole } from './schema.js'
import { READS, REPLACES, type Tool } from './tool.js'
import { lasting, line, people, plural, quoted, sentences } from './words.js'

export type FormSummary = {
  readonly slug: string
  readonly title?: string
  readonly description?: string
  readonly category?: string
  readonly publishedVersion?: number
  readonly mayStart?: boolean
  readonly updatedAt: number
}

export const flowPath = (slug: string, rest = ''): string => `/api/v1/flows/${segment(slug)}${rest}`

export const formArgument = text(
  'The short name of the form, from find_forms, for example travel-request.',
  { minLength: 1, maxLength: 200 }
)

const SLUG = '^[a-z0-9]+(?:-[a-z0-9]+)*$'

export const listForms = (api: Api): Promise<readonly FormSummary[]> => api.get('/api/v1/flows')

/** The published form, or the refusal that says where to look. */
export async function publishedForm(
  api: Api,
  slug: string,
  version?: number
): Promise<{ readonly version: number; readonly definition: FlowDefinition }> {
  const query = version === undefined ? '' : `?version=${version}`
  try {
    return await api.get(flowPath(slug, query))
  } catch (error) {
    if (!(error instanceof ApiRefusal) || ![403, 404].includes(error.status)) throw error
    if (error.body.code !== undefined) throw error
    const forms = await listForms(api)
    if (forms.some((form) => form.slug === slug)) {
      throw new Refusal(
        version === undefined
          ? `The form ${slug} is not published, so nobody can use it yet. Read its draft with version "draft".`
          : `The form ${slug} has no published version ${version}.`
      )
    }
    throw new Refusal(
      `There is no form ${quoted(slug)} that you may read. find_forms lists the ones that you may.`
    )
  }
}

/** What a person or a model has to give for each control. */
export const ACCEPTS: Readonly<Record<string, string>> = {
  text: 'one line of text',
  'long-text': 'text',
  number: 'a number',
  money: 'a number, without a currency sign',
  date: 'a day as YYYY-MM-DD',
  select: 'one of the options, exactly as written',
  radio: 'one of the options, exactly as written',
  'multi-select': 'a list of options, exactly as written',
  checkbox: 'true or false',
  'yes-no': '"yes" or "no"',
  email: 'an email address',
  phone: 'a phone number',
  user: '"me", or the id of a person; a key looks nobody up by name, so the person chooses others on the page',
  repeating: 'a list of rows, each an object with the same keys',
  file: 'a file, which only a person can add, on the page',
  signature: 'a signature, which only a person can give, on the page',
}

/** What to give for one field. A table lists its columns in its label, and only a tick answers a required box. */
export function acceptsOf({ control, label, required }: Asked, problem = ''): string {
  if (control === 'checkbox' && (required === true || problem === 'must be ticked'))
    return 'true, when the person confirms it'
  const columns = control === 'repeating' ? listedColumns(label ?? '') : []
  return columns.length === 0
    ? (ACCEPTS[control] ?? 'a value')
    : `a list of rows, each {${columns.map((column) => `"${column}"`).join(', ')}}`
}

/** Who a target means, in words (AS-1). */
function targetWords(target: Target, definition: FlowDefinition): string {
  const [[kind, name]] = Object.entries(target) as [string, string][]
  if (kind === 'starter') return 'the person who started the request'
  if (kind === 'manager-of') return 'the manager of the person who started the request'
  if (kind === 'team') return `the team ${line(name)}`
  if (kind === 'group') return `the directory group ${line(name)}`
  if (kind === 'field') return `the person named in ${quoted(labelOf(definition, name))}`
  return 'one named person'
}

export function labelOf(definition: FlowDefinition, key: string): string {
  const field = definition.steps.flatMap(fieldsOf).find((one) => one.key === key)
  return field?.label ?? key
}

function completionWords(step: FlowStep, first: boolean): string {
  if (first) return 'the person who asks fills it in'
  if (step.parts !== undefined) return 'each part that applies must approve; parts says who decides'
  return peopleWords(step.completion)
}

/** How many of the people who are asked must approve (AS-7). */
function peopleWords(completion: StepCompletion | undefined, part = false): string {
  if (completion === 'all') return 'everybody who is asked must approve'
  if (typeof completion === 'object') {
    return `${completion.count} of the people who are asked must approve`
  }
  return part
    ? 'one of them decides, and nobody takes the task first'
    : 'the first of them who takes the task decides'
}

function leadsTo(definition: FlowDefinition, step: FlowStep, outcome: string): string {
  if (outcome === 'send_back') return SENT_BACK
  const to = destinationOf(definition, step.key, outcome)
  if (to.kind === 'end') return `the end, as ${to.result}`
  if (to.kind !== 'next') return `the step ${quoted(stepName(definition, to.step.key))}`
  const next = definition.steps[definition.steps.indexOf(step) + 1]
  return next === undefined ? 'the end, as completed' : 'the next step'
}

const askedField = shape(
  {
    answer: text('The key of the field, which start_request and fill_request take.'),
    label: text('What a person reads.'),
    control: text('The kind of the field.'),
    required: flag('Whether it has to be filled in whenever it shows. `when` can add to that.'),
    accepts: text('What to give for it.'),
  },
  {
    when: list('What the rules of the form change about it, in order; the last one wins.', {
      type: 'string',
    }),
    options: list('The values to choose from.', { type: 'string' }),
    help: text('One line of help, from the owner of the form.'),
    currency: text('What an amount counts.'),
    onlyAPerson: flag('Whether only a person can give it, on the page.'),
  }
)

/** What a definition and the read of a request both say of a field. */
export type Asked = {
  readonly key: string
  readonly control: string
  readonly label?: string
  readonly help?: string
  readonly currency?: string
  readonly options?: readonly string[]
  readonly required?: boolean
}

/** One field as a tool shows it. */
export function asked(field: Asked): JsonObject {
  return {
    answer: field.key,
    label: field.label ?? field.key,
    control: field.control,
    required: field.required === true,
    accepts: acceptsOf(field),
    ...(field.options === undefined ? {} : { options: field.options }),
    ...(field.help === undefined ? {} : { help: field.help }),
    ...(field.currency === undefined ? {} : { currency: field.currency }),
    ...(['file', 'signature'].includes(field.control) ? { onlyAPerson: true } : {}),
  }
}

const EFFECTS: Readonly<Partial<Record<RuleEffect, string>>> = {
  require: 'required',
  show: 'shown',
  hide: 'hidden',
  skip: 'left out',
  lock: 'read only',
}

/** What the rules of a step do to one field or to its section, in words (FM-2). */
function whenOf(step: FlowStep, key: string): JsonObject {
  const section = step.sections?.find(({ fields }) => fields.some((field) => field.key === key))
  const when = (step.rules ?? []).flatMap((rule) => {
    const effect = EFFECTS[rule.effect]
    const named = rule.targets.includes(key) || rule.targets.includes(`section:${section?.key}`)
    return effect === undefined || !named ? [] : [`${effect} when ${conditionText(rule.when)}`]
  })
  return when.length === 0 ? {} : { when }
}

export const findForms: Tool = {
  name: 'find_forms',
  title: 'Find forms',
  description:
    'Lists the forms that the person may open, with what each one is for. Use it first when somebody wants to ask for something or to change a form.',
  needs: 'read',
  annotations: READS,
  inputSchema: shape(
    {},
    {
      query: text('Words that the name, title, description or category must all hold.', {
        maxLength: 200,
      }),
      limit: whole('How many at most; 20 without it.', 1, 100),
      cursor: text('The nextCursor of the answer before.'),
    }
  ),
  outputSchema: answerShape(
    {
      forms: list(
        'The forms of this page.',
        shape(
          {
            form: text('The short name, which every other tool takes.'),
            title: text('What people call it.'),
            published: flag(
              'Whether people can use it. One that is not published has a draft only.'
            ),
            link: text('The page of the form.'),
          },
          {
            description: text('What it is for, from its owner.'),
            category: text('The group that it stands in.'),
            canStart: flag('Whether the person may start a request on it.'),
          }
        )
      ),
      total: whole('How many forms fit, over all pages.'),
    },
    { nextCursor: text('Give it as cursor for the next page; absent on the last one.') }
  ),
  run: async (
    { query = '', limit = 20, cursor }: { query?: string; limit?: number; cursor?: string },
    api
  ) => {
    const from = startOf(cursor)
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    const all = await listForms(api)
    const fits = all.filter((form) => {
      const about = [form.slug, form.title, form.description, form.category].join(' ').toLowerCase()
      return words.every((word) => about.includes(word))
    })
    const page = fits.slice(from, from + limit)
    const more = from + limit < fits.length
    return {
      say: sentences(
        fits.length === 0
          ? noFormFits(all, words)
          : `${plural(fits.length, 'form fits', 'forms fit')}: ${page.map((form) => quoted(form.title ?? form.slug)).join(', ')}.`,
        more && 'There are more; ask again with nextCursor.',
        fits.length > 0 && 'read_form says what one asks and who decides.'
      ),
      data: {
        forms: page.map((form) => ({
          form: form.slug,
          title: form.title ?? form.slug,
          published: form.publishedVersion !== undefined,
          link: api.link(`/forms/${encodeURIComponent(form.slug)}`),
          ...(form.description === undefined ? {} : { description: form.description }),
          ...(form.category === undefined ? {} : { category: form.category }),
          ...(form.mayStart === undefined ? {} : { canStart: form.mayStart }),
        })),
        total: fits.length,
        ...(more ? { nextCursor: String(from + limit) } : {}),
      },
    }
  },
}

/** How many forms a search that found nothing names. */
const NAMED_FORMS = 20

/** The words of a person are seldom those of a title, so a search that finds nothing names what there is. */
function noFormFits(all: readonly FormSummary[], words: readonly string[]): string {
  if (all.length === 0) return 'There is no form that you may open.'
  const names = all
    .slice(0, NAMED_FORMS)
    .map((form) => `${quoted(form.title ?? form.slug)} (${form.slug})`)
  const more = all.length - names.length
  return `No form fits ${words.length > 1 ? 'all of these words' : 'this word'}. ${more > 0 ? `The first ${names.length} of the ${all.length} that you may open` : 'The ones that you may open'}: ${names.join(', ')}.`
}

function startOf(cursor: string | undefined): number {
  if (cursor === undefined) return 0
  if (/^\d{1,9}$/.test(cursor)) return Number(cursor)
  throw new Refusal('There is no page with this cursor. Leave cursor out to start again.')
}

type Draft = {
  readonly version: number
  readonly draftHash: string
  readonly definition: FlowDefinition
}

export const readForm: Tool = {
  name: 'read_form',
  title: 'Read a form',
  description:
    'Says what a form asks, who decides on each step and where each outcome leads. Use it before start_request, to know what to ask the person, and before you change a form.',
  needs: 'read',
  annotations: READS,
  inputSchema: shape(
    { form: formArgument },
    {
      version: text('"published" (the default), "draft", or the number of a version.', {
        pattern: '^(published|draft|[1-9][0-9]{0,8})$',
      }),
      includeDefinition: flag(
        'Whether to give the whole definition too, to change it. It is long.'
      ),
    }
  ),
  outputSchema: answerShape(
    {
      form: text('The short name.'),
      title: text('What people call it.'),
      version: text('The number of the published version, or "draft".'),
      link: text('The page of the form.'),
      steps: list(
        'The steps in order. The first one is the form that the person who asks fills in.',
        shape(
          {
            step: text('The key of the step.'),
            name: text('What people call it.'),
            who: list('Who it goes to, in words.', { type: 'string' }),
            decidedBy: text('How many of them it takes.'),
            asks: list('What the person of the step fills in.', askedField),
            shows: list('The keys of the answers that the step only shows.', { type: 'string' }),
            outcomes: list(
              'What the person of the step can choose.',
              shape({
                outcome: text('The key of the outcome.'),
                label: text('What the button says.'),
                leadsTo: text('Where the request goes then.'),
              })
            ),
          },
          {
            parts: list(
              'The parts that decide at the same time, when the step has parts. The request goes on when each part that applies has approved, and another outcome in one part ends the step for all.',
              shape(
                {
                  part: text('The key of the part.'),
                  name: text('What people call it.'),
                  who: list('Who decides for it, in words.', { type: 'string' }),
                  decidedBy: text('How many of them it takes.'),
                  shows: list('The keys of the answers that its people see.', { type: 'string' }),
                },
                {
                  skippedWhen: text('The condition that leaves the part out.'),
                  dueAfter: text('How long the part may take.'),
                }
              )
            ),
            skippedWhen: text('The condition that leaves the step out.'),
            dueAfter: text('How long the step may take.'),
          }
        )
      ),
    },
    {
      description: text('What it is for, from its owner.'),
      draftHash: text(
        'On a draft: which copy this is. Give it to save_form_draft as basedOn, so that nobody loses a change.'
      ),
      definition: open('The whole definition, when it was asked for.'),
    }
  ),
  run: async (
    {
      form,
      version = 'published',
      includeDefinition = false,
    }: { form: string; version?: string; includeDefinition?: boolean },
    api
  ) => {
    const draft = version === 'draft' ? await draftOf(api, form) : undefined
    const read =
      draft ??
      (await publishedForm(api, form, version === 'published' ? undefined : Number(version)))
    const { definition } = read
    const summary = (await listForms(api)).find((one) => one.slug === form)
    const title = summary?.title ?? form
    const steps = definition.steps.map((step, index) => stepOf(definition, step, index))
    const named = draft === undefined ? String(read.version) : 'draft'
    const first = fieldsOf(definition.steps[0]).filter((field) => field.control !== 'static')
    return {
      say: sentences(
        `The form ${quoted(title)}, ${draft === undefined ? `version ${named}` : 'as its draft stands'}, asks ${plural(first.length, 'answer')} and has ${plural(steps.length, 'step')}: ${definition.steps.map((step) => quoted(stepName(definition, step.key))).join(', ')}.`,
        draft !== undefined && 'People do not use a draft until a person publishes it.'
      ),
      data: {
        form,
        title,
        version: named,
        link: api.link(`/forms/${encodeURIComponent(form)}`),
        steps,
        ...(definition.description === undefined ? {} : { description: definition.description }),
        ...(draft === undefined ? {} : { draftHash: draft.draftHash }),
        ...(includeDefinition ? { definition: definition as unknown as JsonObject } : {}),
      },
    }
  },
}

async function draftOf(api: Api, form: string): Promise<Draft> {
  try {
    return await api.get<Draft>(flowPath(form, '/draft'))
  } catch (error) {
    if (error instanceof ApiRefusal && error.status === 404) {
      throw new Refusal(`There is no form ${quoted(form)} that you may read.`)
    }
    throw error
  }
}

function stepOf(definition: FlowDefinition, step: FlowStep, index: number): JsonObject {
  const fields = fieldsOf(step)
  const editable = step.editable ?? (index === 0 ? fields.map((field) => field.key) : [])
  const asks = fields.filter((field) => editable.includes(field.key) && field.control !== 'static')
  return {
    step: step.key,
    name: stepName(definition, step.key),
    who: [...new Set(targetsOf(step).map((target) => targetWords(target, definition)))],
    decidedBy: completionWords(step, index === 0),
    asks: asks.map((field) => ({ ...asked(field), ...whenOf(step, field.key) })),
    shows: fields.filter((field) => !asks.includes(field)).map((field) => field.key),
    outcomes: (index === 0 ? [] : (step.outcomes ?? [])).map((outcome) => ({
      outcome,
      label: outcomeVerb(outcome, step.outcomeLabels),
      leadsTo: leadsTo(definition, step, outcome),
    })),
    ...(step.parts === undefined
      ? {}
      : {
          parts: step.parts.map((part) => {
            const { deadlineMinutes } = partTimers(step, part)
            return {
              part: part.key,
              name: part.label ?? humanize(part.key),
              who: part.targets.map((target) => targetWords(target, definition)),
              decidedBy: peopleWords(part.completion, true),
              shows: fieldsOf(stepForParts(step, new Set([part.key]))).map((field) => field.key),
              ...(part.skipWhen === undefined ? {} : { skippedWhen: conditionText(part.skipWhen) }),
              ...(deadlineMinutes === undefined
                ? {}
                : { dueAfter: lasting(deadlineMinutes * 60_000) }),
            }
          }),
        }),
    ...(step.skipWhen === undefined ? {} : { skippedWhen: conditionText(step.skipWhen) }),
    ...(step.deadlineMinutes === undefined
      ? {}
      : { dueAfter: lasting(step.deadlineMinutes * 60_000) }),
  }
}

const definitionArgument = open(
  'The whole definition. The resource coforms://guide/form-format says how to write one: read it first.'
)
const newFormArgument = text(
  'The short name: lower-case letters, digits and hyphens, for example equipment-loan. A name that no form has makes a new form.',
  { pattern: SLUG, maxLength: 60 }
)

type Finding = { readonly path: string; readonly message: string }
type Checked = {
  readonly valid: boolean
  readonly problems: readonly Finding[]
  readonly warnings: readonly (Finding & { readonly code: string })[]
  readonly cases?: readonly {
    readonly name: string
    readonly ok: boolean
    readonly mismatches: readonly JsonObject[]
    readonly refusal?: string
    readonly route?: readonly string[]
    readonly publishedRoute?: readonly string[]
    readonly holdsOnPublished?: boolean
  }[]
  readonly draftHash?: string
  readonly publishedVersion?: number
  readonly changes: readonly JsonObject[]
  readonly needs: string
  readonly effect: readonly string[]
}

const finding = shape({
  path: text('Where it is, with steps and fields by key. Empty for the document as a whole.'),
  message: text('What is wrong.'),
})
const MAX_CHANGES = 60

const checkDefinitionOf = (
  api: Api,
  form: string,
  definition: JsonObject,
  cases?: JsonObject
): Promise<Checked> =>
  api.send('POST', flowPath(form, '/check'), {
    definition,
    ...(cases === undefined ? {} : { cases }),
  })

export const checkForm: Tool = {
  name: 'check_form',
  title: 'Check a form without saving it',
  description:
    'Checks a definition and its test cases and saves nothing: every mistake with its place, warnings about what people would run into, why a case does not hold, and what changes against the published version. Use it until there is no problem and every case holds. It cannot know whether the form is what the person wanted: show them the steps in words.',
  needs: 'build',
  annotations: READS,
  inputSchema: shape(
    { form: newFormArgument, definition: definitionArgument },
    {
      cases: open('Test cases, as the guide describes: people, teams, starter, data and cases.'),
    }
  ),
  outputSchema: answerShape(
    {
      form: text('The short name.'),
      canBeSaved: flag('Whether save_form_draft would take it.'),
      problems: list('What has to be corrected before it can be saved.', finding),
      warnings: list(
        'What is valid and may not do what you meant.',
        shape({ code: text('The kind of warning.'), path: text('Where.'), message: text('Why.') })
      ),
      effect: list('What the change does to people, in sentences.', { type: 'string' }),
    },
    {
      cases: list(
        'Each test case, in order.',
        shape(
          {
            name: text('The name of the case.'),
            holds: flag('Whether everything that it expects came true.'),
            mismatches: list('What did not, with the reason.', open('expected, got and why')),
          },
          {
            refusedBecause: text(
              'Why the submit or an action was refused, also where the case expects a refusal. Look whether it is the reason that you meant.'
            ),
            route: list('The steps that its data leads through.', { type: 'string' }),
            publishedRoute: list('The steps on the published version, where they differ.', {
              type: 'string',
            }),
            holdsOnPublished: flag('Whether the case holds on the published version.'),
          }
        )
      ),
      changes: list(
        'Each difference to the published version; absent when nothing is published.',
        open('class (edit for words, structural for the rest), path, message, before and after')
      ),
      moreChanges: whole('How many more differences there are.'),
      publishedVersion: whole('The version that the changes are measured from.'),
    }
  ),
  run: async (
    { form, definition, cases }: { form: string; definition: JsonObject; cases?: JsonObject },
    api
  ) => {
    const checked = await checkDefinitionOf(api, form, definition, cases)
    const failing = checked.cases?.filter((one) => !one.ok).length ?? 0
    const total = checked.cases?.length ?? 0
    const good = checked.valid && checked.problems.length === 0
    return {
      say: sentences(
        good
          ? 'The definition is valid.'
          : `The definition has ${plural(checked.problems.length, 'problem')}. Correct each one at its path and check again.`,
        checked.warnings.length > 0 &&
          `It has ${plural(checked.warnings.length, 'warning')} about what people would run into; read each one.`,
        total > 0 &&
          (failing === 0
            ? `${total === 1 ? 'The test case holds' : `All ${total} test cases hold`}.`
            : `${failing} of ${plural(total, 'test case')} ${failing === 1 ? 'does' : 'do'} not hold; mismatches say why.`),
        good && total === 0 && 'It was checked without test cases; add one for each way through.',
        ...checked.effect,
        good && failing === 0 && 'save_form_draft saves it. A person has to publish it.'
      ),
      data: {
        form,
        canBeSaved: checked.valid,
        problems: checked.problems,
        warnings: checked.warnings,
        effect: checked.effect,
        ...(checked.cases === undefined
          ? {}
          : {
              cases: checked.cases.map(({ ok, refusal, ...one }) => ({
                ...one,
                holds: ok,
                ...(refusal === undefined ? {} : { refusedBecause: plain(refusal) }),
              })),
            }),
        ...(checked.publishedVersion === undefined
          ? {}
          : {
              publishedVersion: checked.publishedVersion,
              changes: checked.changes.slice(0, MAX_CHANGES),
              ...(checked.changes.length > MAX_CHANGES
                ? { moreChanges: checked.changes.length - MAX_CHANGES }
                : {}),
            }),
      },
    }
  },
}

export const saveFormDraft: Tool = {
  name: 'save_form_draft',
  title: 'Save the draft of a form',
  description:
    'Saves a definition as the draft of a form, or makes a new form with it. It never publishes: a person opens the link of the answer, looks at the draft and publishes it. Use check_form first.',
  needs: 'build',
  annotations: { ...REPLACES, idempotentHint: true },
  inputSchema: shape(
    { form: newFormArgument, definition: definitionArgument },
    {
      title: text('What people call a new form. One that exists keeps its title.', {
        minLength: 1,
        maxLength: 120,
      }),
      basedOn: text(
        'For a form that exists: the draftHash that read_form gave with the draft that you changed. What somebody else changed since then stays.'
      ),
      cases: open(
        'The test cases, as check_form takes them. CoForms runs them and does not store them.'
      ),
    }
  ),
  outputSchema: answerShape(
    {
      form: text('The short name.'),
      link: text('The draft, for the person who looks at it and publishes it.'),
      draftHash: text('Which copy the draft is now. Give it as basedOn with the next change.'),
      changed: list('What this call changed in the draft.', { type: 'string' }),
      published: flag('Always false: a person has to publish the draft.'),
    },
    {
      cases: shape(
        {
          file: text('The file to keep them in, beside the file of the form.'),
          hold: whole('How many hold on the saved draft.'),
          fail: list('The names of the ones that do not.', { type: 'string' }),
        },
        {},
        'The test cases that you gave.'
      ),
    }
  ),
  run: async (
    {
      form,
      definition,
      title,
      basedOn,
      cases,
    }: {
      form: string
      definition: JsonObject
      title?: string
      basedOn?: string
      cases?: JsonObject
    },
    api
  ) => {
    const checked = await checkDefinitionOf(api, form, definition, cases)
    // A case file that cannot be read is a problem too, and it never costs its author the cases.
    if (!checked.valid || checked.problems.length > 0) {
      const problems = checked.problems.slice(0, 20).map((one) => `${one.path}: ${one.message}`)
      throw new Refusal(
        `Nothing was saved. The definition has ${plural(checked.problems.length, 'problem')}:\n${problems.join('\n')}`
      )
    }
    const current = await currentDraft(api, form, title)
    const link = api.link(`/forms/${encodeURIComponent(form)}/edit/fields`)
    const fail = (checked.cases ?? []).filter((one) => !one.ok).map((one) => one.name)
    const kept = {
      file: `${form}.cases.json`,
      hold: (checked.cases?.length ?? 0) - fail.length,
      fail,
    }
    const told = (draftHash: string, changed: readonly string[], made = false) => ({
      say: sentences(
        changed.length === 0
          ? 'The draft already holds exactly this, so nothing was written.'
          : `The draft of ${form} is saved${made ? '' : `, with ${plural(changed.length, 'change')}`}.`,
        'It is not published: people do not see it until a person opens the link, looks at it and publishes it. Give the person the link.',
        cases !== undefined &&
          `CoForms does not keep the test cases. Give them to the person too, as the file ${kept.file}: "coforms flow test" runs it.`,
        fail.length > 0 && `${plural(fail.length, 'test case')} did not hold; check_form says why.`,
        checked.warnings.length > 0 &&
          `${plural(checked.warnings.length, 'warning')} about what people would run into: ${checked.warnings
            .slice(0, 5)
            .map(({ message }) => message)
            .join('; ')}.`,
        checked.warnings.length > 5 && 'check_form gives the others.'
      ),
      data: {
        form,
        link,
        draftHash,
        changed,
        published: false,
        ...(cases === undefined ? {} : { cases: kept }),
      },
    })
    if (current.draftHash === checked.draftHash) return told(current.draftHash, [])
    const untouched = current.draftHash === contentHash(STARTER_DEFINITION)
    if (basedOn === undefined && !untouched) {
      throw new Refusal(
        `Nothing was saved. The form ${form} has a draft already, and this would replace it. Read it with read_form (version "draft", includeDefinition true), make your change in that definition, and give its draftHash as basedOn.`
      )
    }
    try {
      const saved = await api.send<{
        readonly draftHash: string
        readonly changes: readonly { readonly message: string }[]
      }>('PUT', flowPath(form, '/draft'), {
        version: current.version,
        definition,
        baseHash: basedOn ?? current.draftHash,
      })
      // A new draft starts as one empty step, which its author never saw.
      if (untouched) {
        return told(saved.draftHash, ['the whole form: the draft was empty before'], true)
      }
      return told(
        saved.draftHash,
        saved.changes.slice(0, MAX_CHANGES).map((change) => change.message)
      )
    } catch (error) {
      if (!(error instanceof ApiRefusal) || error.body.code !== 'version-stale') throw error
      const { conflicts } = error.body
      const places = Array.isArray(conflicts)
        ? conflicts.map((one) => (isObject(one) ? String(one.path) : '')).join(', ')
        : ''
      throw new Refusal(
        `Nothing was saved. Somebody changed the draft since you read it${places === '' ? '' : `, at the same places: ${places}`}. Read the draft again, put your change into it, and save that with its draftHash.`
      )
    }
  },
}

/** The draft of a form, or of a new one that this call makes. */
async function currentDraft(
  api: Api,
  form: string,
  title: string | undefined
): Promise<Pick<Draft, 'version' | 'draftHash'>> {
  try {
    return await api.get<Draft>(flowPath(form, '/draft'))
  } catch (error) {
    if (!(error instanceof ApiRefusal) || error.status !== 404) throw error
  }
  if (title === undefined) {
    throw new Refusal(
      `Nothing was saved. There is no form ${form} yet; give a title, and this makes it. find_forms lists the forms that exist.`
    )
  }
  const made = await api.send<{ readonly version: number; readonly definition: FlowDefinition }>(
    'POST',
    '/api/v1/flows',
    { slug: form, title }
  )
  return { version: made.version, draftHash: contentHash(made.definition) }
}

type DryRun = {
  readonly version: string
  readonly actor: string
  readonly now: number
  readonly route: {
    readonly active: readonly string[]
    readonly skipped: readonly {
      readonly step: string
      readonly condition?: never
      readonly outcome?: string
    }[]
  }
  readonly assignees: readonly {
    readonly step: string
    readonly target: Target
    readonly members: readonly string[]
  }[]
  readonly intents: readonly {
    readonly operation: string
    readonly payload: { readonly to?: string; readonly step?: string }
  }[]
  readonly timers: readonly {
    readonly step: string
    readonly kind: string
    readonly fireAt: number
    readonly fired: boolean
  }[]
  readonly writes: readonly { readonly operation: string; readonly step: string }[]
  readonly outcomes?: readonly {
    readonly step: string
    readonly outcome: string
    readonly to?: string
    readonly back?: boolean
    readonly end?: string
  }[]
  readonly names?: Readonly<Record<string, string>>
  readonly refused?: {
    readonly error: string
    readonly errors: readonly { readonly path: string; readonly message: string }[]
  }
}

export const tryForm: Tool = {
  name: 'try_form',
  title: 'Try a form with made-up answers',
  description:
    'Runs a form with made-up answers, as the person of the key: what a submission would refuse, the steps and the people that each one reaches here, what is left out and why, the first emails and where each outcome leads. Nothing is saved or sent. Use it after save_form_draft: only this knows the real teams and managers.',
  needs: 'build',
  annotations: READS,
  inputSchema: shape(
    {
      form: formArgument,
      answers: open(
        'The answers, by the key of each field. Leave none out that a condition reads.'
      ),
    },
    {
      version: text('"draft" (the default), "published", or the number of a version.', {
        pattern: '^(published|draft|[1-9][0-9]{0,8})$',
      }),
      afterDays: whole(
        'How many days pass without a decision, to see reminders and the escalation.',
        0,
        365
      ),
    }
  ),
  outputSchema: answerShape({
    form: text('The short name.'),
    version: text('What ran.'),
    link: text('The page of the form.'),
    accepted: flag(
      'Whether a submission would take these answers, apart from what only a person adds.'
    ),
    refused: list(
      'What a submission would refuse. The steps are shown as if it were right.',
      shape(
        { answer: text('The key.'), problem: text('What is wrong with it.') },
        { label: text('What a person reads.'), accepts: text('What to give.') }
      )
    ),
    aPersonAdds: list('The required files and signatures, by label. No tool can give them.', {
      type: 'string',
    }),
    steps: list(
      'The steps that the answers lead through when everybody approves.',
      shape(
        {
          step: text('The key of the step.'),
          name: text('What people call it.'),
          people: list('Who it goes to.', { type: 'string' }),
          nobody: flag('Whether it reaches nobody, so that a request would be stuck there.'),
          outcomes: list(
            'What can be chosen, and where it leads.',
            shape({ outcome: text('The outcome.'), leadsTo: text('The step or the end.') })
          ),
        },
        {
          asksWhoStarted: flag(
            'The person who asks is one of them and could decide on their own request.'
          ),
        }
      )
    ),
    skipped: list(
      'The steps that are left out.',
      shape({ step: text('The key of the step.'), because: text('The condition that was true.') })
    ),
    emails: list(
      'The emails that would go out first.',
      shape({ to: text('The person.'), about: text('The kind of email.'), step: text('The step.') })
    ),
    wouldCall: list('The connections that would be called, by name.', { type: 'string' }),
  }),
  run: async (
    {
      form,
      answers,
      version = 'draft',
      afterDays = 0,
    }: { form: string; answers: JsonObject; version?: string; afterDays?: number },
    api
  ) => {
    const read =
      version === 'draft'
        ? await draftOf(api, form)
        : await publishedForm(api, form, version === 'published' ? undefined : Number(version))
    const { definition } = read
    // A condition can read an answer that a later step asks, so those may stand here too.
    const fields = definition.steps.flatMap(fieldsOf)
    const { answers: data, wrong } = await readAnswers(api, fields, answers)
    const run = await api
      .send<DryRun>('POST', flowPath(form, '/dry-run'), {
        version: version === 'draft' ? 'draft' : String(read.version),
        data,
        advanceMinutes: afterDays * 24 * 60,
      })
      .catch((error: unknown) => {
        throw withOthersMissing(error, definition, data)
      })
    const { refused, aPersonAdds } = refusedOf(definition, run.refused, wrong)
    const nameOf = (id: string): string => run.names?.[id] ?? 'somebody'
    const steps = run.route.active.map((key) => {
      const members = [
        ...new Set(run.assignees.filter((one) => one.step === key).flatMap((one) => one.members)),
      ]
      return {
        step: key,
        name: stepName(definition, key),
        people: members.map(nameOf),
        nobody: members.length === 0,
        outcomes: (definition.steps.find((one) => one.key === key)?.outcomes ?? []).flatMap(
          (outcome) => {
            if (outcome === 'send_back') return [{ outcome, leadsTo: SENT_BACK }]
            const led = run.outcomes?.find((one) => one.step === key && one.outcome === outcome)
            if (led === undefined) return []
            const { to, end } = led
            const last = `the end, as ${end === undefined || end === 'done' ? 'completed' : end}`
            return [{ outcome, leadsTo: to === undefined ? last : `the step ${to}` }]
          }
        ),
        ...(key !== definition.steps[0].key && members.includes(run.actor)
          ? { asksWhoStarted: true }
          : {}),
      }
    })
    const own = steps.filter((step) => step.asksWhoStarted === true && step.outcomes.length > 0)
    const stuck = steps.filter((step) => step.nobody).map((step) => quoted(step.name))
    return {
      say: sentences(
        refused.length > 0 &&
          `A submission with these answers would be refused: ${refused.map(({ answer, problem }) => `${answer}: ${problem}`).join('; ')}.`,
        aPersonAdds.length > 0 &&
          `Before it can be sent, a person has to add ${aPersonAdds.map(quoted).join(', ')} on the page.`,
        `${refused.length > 0 ? 'Taken as they stand, they lead' : 'With these answers the request goes'} through ${plural(steps.length, 'step')}: ${steps.map((step) => `${quoted(step.name)} (${people(step.people)})`).join(', ')}.`,
        run.route.skipped.length > 0 &&
          `${plural(run.route.skipped.length, 'step is', 'steps are')} left out.`,
        stuck.length > 0 &&
          `Nobody would get ${stuck.join(' and ')}, so a request would be stuck there. Correct its targets.`,
        own.length > 0 &&
          `${line(nameOf(run.actor))} asks and could decide on their own request at ${own.map((step) => quoted(step.name)).join(' and ')}; nothing in CoForms refuses that.`,
        'Nothing was saved and nobody got an email.'
      ),
      data: {
        form,
        version: run.version,
        link: api.link(`/forms/${encodeURIComponent(form)}`),
        accepted: refused.length === 0,
        refused,
        aPersonAdds,
        steps,
        skipped: run.route.skipped.map(({ step, condition, outcome }) => ({
          step,
          because:
            condition === undefined ? `the outcome ${String(outcome)}` : conditionText(condition),
        })),
        emails: run.intents.flatMap(({ operation, payload: { to, step } }) =>
          to === undefined
            ? []
            : [{ to: nameOf(to), about: EMAILS[operation] ?? operation, step: step ?? '' }]
        ),
        wouldCall: run.writes.map((call) => call.operation),
      },
    }
  },
}

/** What a submission would refuse (FM-4), and apart from it what no tool can give. */
function refusedOf(
  definition: FlowDefinition,
  refusal: DryRun['refused'],
  wrong: readonly { readonly answer: string; readonly problem: string }[]
): { readonly refused: readonly JsonObject[]; readonly aPersonAdds: readonly string[] } {
  const fields = fieldsOf(definition.steps[0])
  const named = new Set(wrong.map(({ answer }) => answer))
  const errors = (refusal?.errors ?? []).filter(({ path }) => !named.has(path))
  const byPerson = (key: string): boolean =>
    fields.some((one) => one.key === key && /^(?:file|signature)$/.test(one.control))
  const label = (key: string) => {
    const found = fields.find((one) => one.key === key)?.label
    return found === undefined ? {} : { label: found }
  }
  const whole = refusal !== undefined && refusal.errors.length === 0
  return {
    refused: [
      ...wrong.map(({ answer, problem }) => ({ answer, problem, ...label(answer) })),
      ...errors
        .filter(({ path }) => !byPerson(path))
        .map(({ path, message }) => {
          const field = fields.find((one) => one.key === path)
          return {
            answer: path,
            problem: message,
            ...label(path),
            ...(field === undefined ? {} : { accepts: acceptsOf(field, message) }),
          }
        }),
      ...(whole ? [{ answer: '', problem: plain(refusal.error) }] : []),
    ],
    aPersonAdds: errors
      .filter(({ path }) => byPerson(path))
      .map(({ path }) => labelOf(definition, path)),
  }
}

/** A condition that reads an empty answer stops the run, so the other gaps are named with it. */
function withOthersMissing(error: unknown, definition: FlowDefinition, data: JsonObject): unknown {
  if (!(error instanceof ApiRefusal) || error.body.code !== 'rule-failed') return error
  const open = fieldsOf(definition.steps[0]).filter(
    (field) =>
      field.required === true &&
      !/^(?:file|signature|static)$/.test(field.control) &&
      !isAnswered(field.control, data[field.key])
  )
  if (open.length === 0) return error
  return new Refusal(
    `${error.message} These required answers are empty: ${open.map(({ key }) => key).join(', ')}.`
  )
}

const SENT_BACK = 'an earlier step that the person names'

const EMAILS: Readonly<Record<string, string>> = {
  'send-assignment': 'a task to act on',
  'send-reminder': 'a reminder',
  'send-escalation': 'the deadline passed',
}

export const FORM_TOOLS: readonly Tool[] = [findForms, readForm, checkForm, saveFormDraft, tryForm]
