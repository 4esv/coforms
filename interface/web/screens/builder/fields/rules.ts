// FM-2: a condition of a field as a person says it, and as the definition
// holds it. The engine shows every field that the step lists, and a rule that
// shows one takes nothing away. So "show when" on such a field is written as
// the rule that hides it while the condition does not hold. Pure.

import { lists } from '../../../../app/builder/edits.js'
import {
  type BuilderModel,
  type BuilderRule,
  type BuilderStep,
  type Condition,
  type RuleEffect,
  splitList,
} from '../../../../app/builder/model.js'
import { conditionSentence, ruleSentence } from '../state/places.js'

type Rule = Pick<BuilderRule, 'effect' | 'when'>

/** Whether a step shows a field or a section before any rule says something. */
const stands = (step: BuilderStep, target: string): boolean =>
  target.startsWith('section:') || lists(step.visible, target)

/** The rule that does to a field what the person chose. */
export function writtenRule(
  step: BuilderStep,
  targets: string,
  effect: RuleEffect,
  when: Condition
): Rule {
  return effect === 'show' && splitList(targets).every((target) => stands(step, target))
    ? { effect: 'hide', when: { kind: 'not', item: when } }
    : { effect, when }
}

/** A rule as the person chose it: hidden while something is not so is shown when it is. */
export const drawnRule = (rule: Rule): Rule =>
  rule.effect === 'hide' && rule.when.kind === 'not'
    ? { effect: 'show', when: rule.when.item }
    : { effect: rule.effect, when: rule.when }

/** A rule that shows what the step shows anyway, with nothing before it that hides it. */
export function hidesNothing(step: BuilderStep, rule: BuilderRule): boolean {
  if (rule.effect !== 'show') return false
  const before = step.rules.slice(0, Math.max(0, step.rules.indexOf(rule)))
  return splitList(rule.targets).some(
    (target) =>
      stands(step, target) &&
      !before.some((held) => held.effect === 'hide' && splitList(held.targets).includes(target))
  )
}

/** What a rule does, in one sentence. */
export const ruleWords = (model: BuilderModel, step: BuilderStep, rule: BuilderRule): string =>
  hidesNothing(step, rule)
    ? `Always shown, also when ${conditionSentence(model, rule.when, false)}`
    : ruleSentence(model, rule)
