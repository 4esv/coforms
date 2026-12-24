// What the server needs for a secret, to copy into its configuration.

import { CodeBlock } from '@astryxdesign/core/CodeBlock'
import type { ReactNode } from 'react'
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
      <CodeBlock
        code={secretLines(props.preset, props.secret, props.address)}
        language="toml"
        title="coforms.toml"
        hasLanguageLabel={false}
        size="sm"
        width="100%"
      />
    </div>
  )
}
