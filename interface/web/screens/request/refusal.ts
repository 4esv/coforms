// Why an act did not stand, for the person who acted: names in place of ids,
// and what to do when somebody else was faster (A4). The engine decided it (A9).

import { Problem } from '../../lib/errors.js'
import { duration } from '../../lib/words.js'

const ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi

export function plainRefusal(problem: Problem, nameOf: (id: string) => string): Problem {
  if (Object.keys(problem.fields).length > 0) return problem
  const { message } = problem
  const words = /view is stale|stale view|expected version/i.test(message)
    ? 'This request changed while you had it open. What you typed is kept. Read it again, then decide.'
    : /no current step|one person completes this step/i.test(message)
      ? 'Somebody else has decided this step already.'
      : /^(.*: )?the part .* has approved/i.test(message)
        ? 'Somebody else has decided this part already.'
        : /name the part/i.test(message)
          ? 'You are in more than one part. Choose which one you decide for.'
          : /takeover needs/i.test(message)
            ? message
                .replace(ID, (id) => nameOf(id))
                .replace(
                  /^(.*?) is idle for \d+ ms, so the takeover needs (\d+) ms more/,
                  (_, name: string, more: string) =>
                    `${name} worked on it a moment ago. You can take it over in ${duration(Number(more))}`
                )
            : message.replace(ID, (id) => nameOf(id))
  return words === message
    ? problem
    : new Problem(problem.kind, words, problem.fields, problem.status)
}
