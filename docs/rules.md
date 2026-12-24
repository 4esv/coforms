# Rules in TypeScript

<!-- description: Write a condition of a CoForms form in TypeScript when comparisons are not enough: what a rule can read, the sandbox it runs in and its limits, how errors are reported, and how to test a rule. -->

When a condition does not fit in comparisons, write it in TypeScript. A `ts` node stands wherever a condition does, in `skipWhen` or in a rule's `when`, and as an operand of `and`, `or`, `not` and the others:

```json
{
  "when": {
    "and": [
      { "==": [{ "var": "context.step" }, "request"] },
      {
        "ts": "const rows = data.courses as { credits: number }[]\nreturn rows.reduce((sum, row) => sum + row.credits, 0) > 18",
        "label": "More than 18 credits"
      }
    ]
  },
  "effect": "require",
  "targets": ["justification"]
}
```

- `ts` is one expression, such as `data.credits > 2`, or a function body with a `return`.
- `data` holds the instance's values by field key. A field without a value is `undefined`.
- `context` holds `step` and `user` in a rule. It is `null` in a skip condition, which belongs to no person.
- The answer must be `true` or `false`. A number, a text or nothing is an error.
- `label` is what the builder, the dry run and the PDF show for the rule. Without one they show the first line of the source.
- Types are for your editor. Only types that can be erased are allowed: no `enum`, no `namespace`, and `value as T` instead of `<T>value`.

## In a flow written in TypeScript

With `defineFlow` a rule is a function, and its label stands beside it. The types know the fields:

```ts
{
  when: {
    label: 'the trip is abroad',
    test: (data) => !/, Norway$/.test(data.destination),
  },
  effect: 'require',
  targets: ['insurance'],
}
```

The push stores the text of the function. The function runs on the server on its own, so it cannot use a constant or an import from outside it. Put the value inside it, or write the condition as a tree, where a constant is a plain value. A [test case](test-a-flow.md) shows the mistake before a push does.

## Errors

The push checks every rule. A syntax error is refused with the rule, the line and the column, for example `the skip condition of step chair: line 2, column 11: Expression expected`. `coforms flow validate <file>` says the same without a server. When a source holds types, the server stores the text without them beside it as `js`, and that text is what runs, so a published version gives the same answer on every host. You never write `js`: a push makes it from `ts` again.

## The sandbox

A rule runs in a sandbox (ADR 0008, [Security](security.md#rules)). It has the plain language: objects, arrays, texts, `Math`, `JSON`, `RegExp`, `Map` and `Set`. It has no clock, no random numbers, no network and no modules. Each evaluation starts from the same empty state and has these limits:

| Limit | Value |
|---|---|
| Source | 16,384 characters |
| Rules | 40 TypeScript rules in one definition |
| Work | 20 million steps of the sandbox, about 600,000 turns of a simple loop |
| Work of all rules together | 40 million steps for the rules of one step, and the same for the skip conditions of one route |
| Memory | 4 MiB |
| Stack | 128 KiB |

The work is counted and not timed, so a rule that is over the limit is over it on every machine. A rule that throws, gives anything but `true` or `false`, or goes over a limit refuses the submission and names itself; the engine never guesses an answer. The interface does not run rules: the server evaluates them and the page shows the result.
