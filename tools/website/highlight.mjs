// #266: the colours of a code block, written at build time, so a page needs no
// script and no library for them. It marks comments, strings, words of the
// language and numbers, and leaves everything else as it is.

import { escapeHtml } from './html.mjs'

const WORDS = {
  ts: /\b(?:import|from|export|default|const|let|type|async|await|function|return|if|throw|new|for|of|true|false|null|undefined)\b/,
  json: /\b(?:true|false|null)\b/,
  sh: /(?<=^|\n)(?:\$ )?(?:coforms|git|docker|curl|make|pnpm|npm|npx|node|cd|export|alias|deploy\/demo\.sh)(?=\s)/,
}
const COMMENTS = {
  ts: /\/\/[^\n]*|\/\*[\s\S]*?\*\//,
  sh: /(?<=^|\s)#[^\n]*/,
  yaml: /(?<=^|\s)#[^\n]*/,
}
const STRINGS = /'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/
const NUMBERS = /\b\d+(?:\.\d+)?\b/
const SAME = { typescript: 'ts', js: 'ts', javascript: 'ts', bash: 'sh', shell: 'sh', yml: 'yaml' }

/** The code as HTML with a class on each marked piece. An unknown language is only escaped. */
export function highlight(code, language) {
  const name = SAME[language] ?? language
  const kinds = [
    ['comment', COMMENTS[name]],
    ['string', name === 'text' ? undefined : STRINGS],
    ['word', WORDS[name]],
    ['number', name === 'ts' || name === 'json' ? NUMBERS : undefined],
  ].filter(([, pattern]) => pattern !== undefined)
  if (!['ts', 'json', 'sh', 'yaml'].includes(name)) return escapeHtml(code)
  const pattern = new RegExp(kinds.map(([, one]) => `(${one.source})`).join('|'), 'g')
  let html = ''
  let at = 0
  for (const match of code.matchAll(pattern)) {
    const kind = kinds[match.slice(1).findIndex((one) => one !== undefined)][0]
    html += `${escapeHtml(code.slice(at, match.index))}<span class="c-${kind}">${escapeHtml(match[0])}</span>`
    at = match.index + match[0].length
  }
  return html + escapeHtml(code.slice(at))
}
