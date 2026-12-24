// A list of options from what a person pasted: lines, or the first column of a
// table, without bullets, numbers and repeats. Pure.

export function linesOf(text: string): readonly string[] {
  const lines = text
    .split(/\r?\n/)
    .map((line) => (line.split('\t')[0] ?? '').replace(/^\s*(?:[-*•‣]|\d{1,2}[.)])\s+/, '').trim())
    .filter((line) => line !== '')
  return [...new Set(lines)]
}

/** Put pasted lines in the place of one row, or after it when it has words. */
export function pasteOptions(
  rows: readonly string[],
  at: number,
  lines: readonly string[]
): readonly string[] {
  const before = rows.slice(0, at)
  const own = rows[at] ?? ''
  const fresh = own.trim() === '' || /^Option \d+$/.test(own)
  const after = rows.slice(at + 1).filter((row) => !fresh || !/^Option \d+$/.test(row))
  const held = [...before, ...(fresh ? [] : [own])]
  return [...held, ...lines.filter((line) => ![...held, ...after].includes(line)), ...after]
}
