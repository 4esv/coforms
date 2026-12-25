// WF-1, WF-2, AS-1, AS-7, SE-3, SE-4: what the draft says about its own
// workflow that would stop or surprise people. The server decides whether a
// draft can be saved and published (A9); these are found before that, from the
// model and the directory that this person may read.

import { fieldName, stepName } from '../../../../app/builder/edits.js'
import { type BuilderModel, positiveMinutes, splitList } from '../../../../app/builder/model.js'
import { nameOfPart } from '../../../../app/builder/parts.js'
import { type FormProblem, problemsOf } from '../state/problems.js'
import { unfinished } from './condition.js'
import { outcomesOf } from './facts.js'

/** An error keeps the draft from being published; a warning does not. */
export type Problem = FormProblem

export interface People {
  /** The members of a group or a team, by its target; undefined when this person may not read them. */
  readonly membersOf: (target: string) => readonly string[] | undefined
  readonly words: (target: string) => string
}

/**
 * The steps from which no chain of outcomes reaches an end, as the engine
 * counts them: a return is no way on, and no skip condition is assumed to hold.
 */
export function stepsWithoutEnd(model: BuilderModel): readonly number[] {
  const end = model.steps.length
  const leads = model.steps.map((_, index) => {
    if (index === 0) return [1]
    return outcomesOf(model, index).flatMap(({ way }) => {
      if (way.kind === 'end') return [end]
      if (way.kind === 'next') return [index + 1]
      if (way.kind === 'any-earlier' || way.kind === 'lost') return []
      return [model.steps.findIndex((step) => step.key === way.to)]
    })
  })
  const reaches = new Set([end])
  for (let grew = true; grew; ) {
    grew = false
    leads.forEach((to, index) => {
      if (reaches.has(index) || !to.some((next) => reaches.has(next))) return
      reaches.add(index)
      grew = true
    })
  }
  return model.steps.map((_, index) => index).filter((index) => !reaches.has(index))
}

/** Everything about the steps of a form: what the frame finds in the model, and what the directory adds. */
export function workflowProblems(model: BuilderModel, people: People): readonly Problem[] {
  const found = [
    ...problemsOf(model).filter((entry) => /^step:[^/]+$/.test(entry.place)),
    ...ofWorkflow(model, people),
  ]
  return found.sort((a, b) => (a.level === b.level ? 0 : a.level === 'error' ? -1 : 1))
}

/** Everything that a publication should know, the fields included. */
export function allProblems(model: BuilderModel, people: People): readonly Problem[] {
  return [...problemsOf(model), ...ofWorkflow(model, people)].sort((a, b) =>
    a.level === b.level ? 0 : a.level === 'error' ? -1 : 1
  )
}

function ofWorkflow(model: BuilderModel, people: People): readonly Problem[] {
  const problems: Problem[] = []
  const add = (level: Problem['level'], step: string, words: string): void => {
    problems.push({ level, words, place: `step:${step}` })
  }
  const fields = new Map(
    model.steps.flatMap((step) => step.fields).map((field) => [field.key, field])
  )
  const stuck = new Set(stepsWithoutEnd(model))
  model.steps.forEach((step, index) => {
    const name = stepName(step)
    if (index > 0) {
      const outcomes = outcomesOf(model, index)
      for (const { outcome, label, way } of outcomes) {
        if (way.kind === 'lost')
          add('error', step.key, `“${label}” in ${name} leads to a step that is not there`)
        else if (outcome === 'reject' && step.transitions.reject === undefined)
          add(
            'warning',
            step.key,
            `“${label}” in ${name} goes on as if it were approved: ${way.kind === 'next' && way.to === undefined ? 'the request is completed' : 'the next step gets the request'}`
          )
      }
      if (outcomes.length > 0 && stuck.has(index))
        add('error', step.key, `No outcome of ${name} ever finishes the request`)
    }
    assignees(name, step.key, step.targets, step.completion)
    for (const part of step.parts) {
      const title = `${nameOfPart(part)} (${name})`
      const targets = part.targets.filter((target) => target.trim() !== '')
      if (targets.length === 0) add('error', step.key, `${title} has no assignee`)
      assignees(title, step.key, targets, part.completion)
      if (part.skipWhen !== undefined && unfinished(part.skipWhen))
        add('error', step.key, `The condition that leaves out ${title} is not complete`)
      times(title, step.key, {
        deadlineMinutes: part.deadlineMinutes || step.deadlineMinutes,
        reminderMinutes: part.reminderMinutes || step.reminderMinutes,
        escalationTargets: part.escalationTargets,
      })
    }
    // A step whose parts all have a condition can pass with nobody's decision (S20).
    if (step.parts.length > 0 && step.parts.every((part) => part.skipWhen !== undefined))
      add(
        'warning',
        step.key,
        `Every part of ${name} has a condition, so a request can pass it without a decision`
      )
    if (step.skipWhen !== undefined) {
      if (unfinished(step.skipWhen))
        add('error', step.key, `The condition that skips ${name} is not complete`)
    }
    // With parts, the times of the step stand in where a part has none.
    if (step.parts.length === 0) times(name, step.key, step)
  })
  return problems

  /** Whether the people of a step or of a part are there, and are enough. */
  function assignees(
    name: string,
    step: string,
    targets: readonly string[],
    completion: string
  ): void {
    const known: string[] = []
    let countable = true
    for (const target of targets) {
      if (target.startsWith('field:')) {
        const field = fields.get(target.slice('field:'.length))
        if (field === undefined)
          add('error', step, `${name} goes to the person in a field that is not there`)
        else if (field.control !== 'user')
          add(
            'error',
            step,
            `${name} goes to the person in “${fieldName(field)}”, which does not hold a person`
          )
        countable = false
      } else if (/^(group|team):/.test(target)) {
        const members = people.membersOf(target)
        if (members === undefined) countable = false
        else if (members.length === 0)
          add(
            'warning',
            step,
            `${name}: ${people.words(target)} has no members now, so the request would wait for an administrator`
          )
        else known.push(...members)
      } else if (target === 'starter' || target.startsWith('manager-of:')) known.push(target)
      else known.push(target.replace(/^user:/, ''))
    }
    const needed = positiveMinutes(completion)
    const have = new Set(known).size
    if (needed !== undefined && countable && targets.length > 0 && needed > have)
      add(
        'warning',
        step,
        `${name} needs ${needed} approvals, and ${have === 1 ? 'one person is' : `${have} people are`} assigned now`
      )
  }

  /** Whether the reminder and the escalation can ever happen. */
  function times(
    name: string,
    step: string,
    set: {
      readonly deadlineMinutes: string
      readonly reminderMinutes: string
      readonly escalationTargets: string
    }
  ): void {
    const due = positiveMinutes(set.deadlineMinutes)
    const every = positiveMinutes(set.reminderMinutes)
    if (due !== undefined && every !== undefined && every >= due)
      add(
        'warning',
        step,
        `The first reminder of ${name} comes after its deadline, so it is never sent`
      )
    if (due === undefined && splitList(set.escalationTargets).length > 0)
      add('warning', step, `${name} names people to add when it is late, and has no deadline`)
  }
}
