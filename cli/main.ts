#!/usr/bin/env node
// Issue #38, S01, DX-3: the `coforms` bin entry. Node strips the TypeScript
// types, but it does not resolve the `.js` specifier of a TypeScript import to
// its `.ts` source, and the engine writes `.js` specifiers (the nodenext
// convention that `tsc` checks). This entry installs a resolver hook and only
// then loads the command module, so `node cli/main.ts` and the `coforms` bin
// run the same code. It also gives a flow file in TypeScript its
// `import ... from 'coforms'` (sdk/), wherever the file is. The hook changes no
// other specifier.

import { registerHooks } from 'node:module'

const SDK = new URL(
  import.meta.url.endsWith('.ts') ? '../sdk/index.ts' : '../sdk/index.js',
  import.meta.url
).href

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'coforms') return nextResolve(SDK, context)
    if (specifier.endsWith('.js')) {
      try {
        return nextResolve(`${specifier.slice(0, -3)}.ts`, context)
      } catch {
        return nextResolve(specifier, context)
      }
    }
    return nextResolve(specifier, context)
  },
})

// Node says on every run that its type eraser is new. That is no news to the
// person who runs a command, and it would stand in the output of `flow test`.
const [print] = process.listeners('warning')
if (print !== undefined) {
  process.off('warning', print)
  process.on('warning', (warning) => {
    if (!warning.message.startsWith('stripTypeScriptTypes ')) print(warning)
  })
}

const { runCli } = await import('./commands.js')
process.exitCode = await runCli(process.argv.slice(2))
