// Who is away and who stands in (AS-8, S21): the reads and the changes behind
// the preferences, the line of the shell and the page of a person. The server
// judges each one (A9); a screen shows its refusal.

import { useMemo } from 'react'
import {
  type AbsenceChange,
  changeAbsence,
  changeOwnAbsence,
  createAbsence,
  createOwnAbsence,
  endAbsence,
  endOwnAbsence,
  listAbsences,
  listOwnAbsences,
  type NewAbsence,
} from '../../client/client.js'
import { type Problem, problemOf } from '../lib/errors.js'
import { invalidate, useQuery } from '../lib/query.js'
import { operationId } from '../lib/sources.js'
import { useInbox } from './inbox.js'
import { useForms } from './requests.js'

export const useOwnAbsences = () => useQuery(['absences', 'own'], listOwnAbsences)

/** The absences of one person, for an administrator. */
export const useAbsencesOf = (person: string | undefined) =>
  useQuery(person === undefined ? null : ['absences', 'of', person], () => listAbsences(person))

/** Who may decide what changes with an absence, so every list and every open request is read again. */
async function attempt(act: () => Promise<unknown>): Promise<Problem | undefined> {
  try {
    await act()
    return undefined
  } catch (error: unknown) {
    return problemOf(error)
  } finally {
    for (const part of ['absences', 'session', 'inbox', 'requests', 'request', 'audit'])
      invalidate(part)
  }
}

/** Name a stand-in. The operation has its id before it is sent, so a second try changes nothing twice (I1). */
export const setAway = (absence: Omit<NewAbsence, 'id'>, id: string) =>
  attempt(() =>
    absence.person === undefined
      ? createOwnAbsence({ ...absence, id })
      : createAbsence({ ...absence, id })
  )

/** `own` tells the two addresses apart: a person changes their own absence without a reason. */
export const changeAway = (own: boolean, absence: string, change: AbsenceChange) =>
  attempt(() => (own ? changeOwnAbsence : changeAbsence)({ ...change, id: operationId() }, absence))

export const endAway = (own: boolean, absence: string, reason?: string) =>
  attempt(() =>
    (own ? endOwnAbsence : endAbsence)(
      { id: operationId(), ...(reason === undefined ? {} : { reason }) },
      absence
    )
  )

export interface FormChoice {
  readonly value: string
  readonly label: string
}

/**
 * The forms that an absence can name: those that the reader may open, and those
 * of the requests that wait for them, which they may know only from the inbox.
 */
export function useFormChoices(): readonly FormChoice[] {
  const forms = useForms().data
  const waiting = useInbox().data?.rows.assigned
  return useMemo(() => {
    const titles = new Map<string, string>()
    for (const row of waiting ?? []) titles.set(row.flowSlug, row.flowTitle ?? row.flowSlug)
    for (const form of forms ?? []) {
      if (form.publishedVersion !== undefined) titles.set(form.slug, form.title ?? form.slug)
    }
    return [...titles]
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label))
  }, [forms, waiting])
}
