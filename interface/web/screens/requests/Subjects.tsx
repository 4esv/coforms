// The requests that an action on several of them is about (VT-13), as its dialog lists them.

import type { ReactNode } from 'react'
import type { RequestRow } from '../../data/requests.js'
import { amount } from '../../lib/words.js'
import { usePhone } from '../../ui/phone.js'
import { placeOf } from './columns.js'
import { sumWords } from './plan.js'
import css from './requests.module.css'

/**
 * Which requests an action is about, with what each is worth. All of them stand
 * here: nobody approves or cancels a request that they were not shown.
 */
export function Subjects({ rows }: { readonly rows: readonly RequestRow[] }): ReactNode {
  const phone = usePhone()
  if (rows.length === 0) return null
  const sum = sumWords(rows)
  return (
    <>
      {/* A list that scrolls takes the focus, so the arrows can move it. */}
      <section
        className={css.about}
        aria-label="Requests"
        tabIndex={rows.length > 6 ? 0 : undefined}
      >
        <ul>
          {rows.map((row) => {
            const worth =
              row.amount === undefined ? undefined : amount(row.amount.value, row.amount.currency)
            const place = placeOf(row)
            return (
              <li key={row.id}>
                {phone ? null : <span className="tnum">{row.number}</span>}
                <span className="truncate" title={row.subject}>
                  {row.subject}
                </span>
                {phone ? (
                  <span className={css.quiet}>
                    {[worth, row.number, place].filter((word) => word !== undefined).join(' · ')}
                  </span>
                ) : (
                  <>
                    <span className={css.quiet}>{place}</span>
                    <span className="tnum">{worth}</span>
                  </>
                )}
              </li>
            )
          })}
        </ul>
      </section>
      {sum === undefined ? null : (
        <p className={css.sum} data-sum="">
          {sum}
        </p>
      )}
    </>
  )
}
