// The reads of the connections, and which forms use each.

import { useMemo } from 'react'
import { readFlow } from '../../../client/client.js'
import { useForms } from '../../data/requests.js'
import { type Query, useQuery } from '../../lib/query.js'
import { humanize } from '../../lib/words.js'
import { type Connection, listConnections } from './api.js'
import { usesConnection } from './words.js'

export const useConnections = (): Query<readonly Connection[]> =>
  useQuery(['connections'], listConnections, { pollMs: 60_000 })

export interface UsedIn {
  readonly slug: string
  readonly title: string
}

/** The published forms that call each connection, by its name. */
export function useUses(
  connections: readonly Connection[] | undefined
): ReadonlyMap<string, readonly UsedIn[]> | undefined {
  const forms = useForms()
  const published = (forms.data ?? []).filter((form) => form.publishedVersion !== undefined)
  const definitions = useQuery(
    published.length === 0 ? null : ['connections', 'forms', ...published.map((f) => f.slug)],
    async () =>
      (
        await Promise.all(
          published.map(async (form) => {
            // A form that this reader may not open cannot be named here either.
            const flow = await readFlow(form.slug).catch(() => undefined)
            return flow === undefined
              ? []
              : [
                  {
                    slug: form.slug,
                    title: form.title ?? humanize(form.slug),
                    definition: flow.definition,
                  },
                ]
          })
        )
      ).flat(),
    { staleMs: 300_000 }
  )
  return useMemo(
    () =>
      definitions.data === undefined
        ? undefined
        : new Map(
            (connections ?? []).map((connection) => [
              connection.name,
              (definitions.data ?? [])
                .filter((form) => usesConnection(form.definition, connection.name))
                .map(({ slug, title }) => ({ slug, title })),
            ])
          ),
    [connections, definitions.data]
  )
}
