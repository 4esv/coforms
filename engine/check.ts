// AG-6, DF-1, FM-5, DX-6, I6: everything that is wrong with a definition, in one
// answer. The functions come with the commit after their tests (#316).

import type { CaseFile } from './caseFile.js'
import type { CaseResult } from './cases.js'
import type { FlowDefinition } from './definition.js'

/** One reason that a push would refuse the document, and the place in it. */
export type Problem = { readonly path: string; readonly message: string }

/** A document that is valid and may not do what its author meant. */
export type Warning = Problem & { readonly code: string }

export type DefinitionCheck = {
  readonly problems: readonly Problem[]
  readonly warnings: readonly Warning[]
  readonly definition?: FlowDefinition
}

export type CheckedCase = CaseResult & {
  readonly route?: readonly string[]
  readonly publishedRoute?: readonly string[]
  readonly holdsOnPublished?: boolean
}

export const KNOWN_KEYS: Readonly<
  Record<'flow' | 'step' | 'section' | 'field' | 'rule', readonly string[]>
> = { flow: [], step: [], section: [], field: [], rule: [] }

export function checkDefinition(_body: unknown, _teams?: readonly string[]): DefinitionCheck {
  throw new Error('not written yet')
}

export function checkCases(
  _definition: FlowDefinition,
  _file: CaseFile,
  _published?: FlowDefinition
): readonly CheckedCase[] {
  throw new Error('not written yet')
}
