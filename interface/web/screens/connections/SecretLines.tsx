// What the server needs for a secret, to copy into its configuration.

import type { ReactNode } from 'react'
import { CodeView } from '../../ui/code.js'
import css from './connections.module.css'
import { type Preset, secretLines } from './words.js'

export function SecretLines(props: {
  readonly preset: Preset
  readonly secret: string
  readonly address: string
}): ReactNode {
  return (
    <div className={css.secret}>
      <p>
        Whoever runs the server adds these lines to its configuration with the real value, and
        restarts it. The value is never entered here.
      </p>
      <CodeView
        title="coforms.toml"
        code={secretLines(props.preset, props.secret, props.address)}
      />
    </div>
  )
}
