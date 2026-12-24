// Issue #85, SE-7, I6: the SQL of a named query. An administrator writes a
// query with `:name` placeholders; this module turns each one into the bound
// parameter of the dialect, so a value never becomes part of the SQL text. It
// runs nothing and reads no I/O.

export const SQL_DIALECTS = ['postgres', 'sqlserver'] as const

export type SqlDialect = (typeof SQL_DIALECTS)[number]

export type CompiledSql = {
  /** The query with `$1` (PostgreSQL) or `@p1` (SQL Server) in each place. */
  readonly text: string
  /** The parameter name of each position, in order. */
  readonly params: readonly string[]
  /** The query with every literal, quoted name and comment blanked. */
  readonly code: string
}

// A literal, a quoted name or a comment: a colon inside one is text.
const SHARED = String.raw`'(?:[^']|'')*'|"(?:[^"]|"")*"|--[^\r\n]*|/\*[\s\S]*?\*/`
const QUOTED: Readonly<Record<SqlDialect, string>> = {
  // E'...' escapes with a backslash, and $tag$...$tag$ quotes anything.
  postgres: String.raw`(?<![\w$])[eE]'(?:[^'\\]|\\[\s\S]|'')*'|(?<tag>(?<![\w$])\$(?:[A-Za-z_]\w*)?\$)[\s\S]*?\k<tag>|${SHARED}`,
  sqlserver: String.raw`\[(?:[^\]]|\]\])*\]|${SHARED}`,
}
const PLACEHOLDER = String.raw`::|(?<![\w:]):(?<name>[A-Za-z_]\w*)`
/** An opening that no alternative above closed. */
const UNCLOSED = /['"]|\/\*/
/** A positional parameter written by hand would take another value's place. */
const POSITIONAL: Readonly<Record<SqlDialect, RegExp>> = {
  postgres: /\$\d/,
  sqlserver: /@p\d/i,
}

/** Compile one query, or throw why it cannot bind its parameters safely. */
export function compileSql(query: string, dialect: SqlDialect): CompiledSql {
  const params: string[] = []
  let code = ''
  let text = ''
  let end = 0
  const tokens = new RegExp(`${QUOTED[dialect]}|${PLACEHOLDER}`, 'g')
  for (const match of query.matchAll(tokens)) {
    const between = query.slice(end, match.index)
    const name = match.groups?.name
    end = match.index + match[0].length
    // Both databases nest block comments and this reads one level, so a nested
    // one would show this a different query from the one that runs.
    if (match[0].startsWith('/*') && match[0].includes('/*', 2)) {
      throw new Error('a comment holds another comment')
    }
    if (name === undefined) {
      text += between + match[0]
      code += `${between}${match[0] === '::' ? '::' : ' '}`
      continue
    }
    let position = params.indexOf(name) + 1
    if (position === 0) position = params.push(name)
    const bound = dialect === 'postgres' ? `$${position}` : `@p${position}`
    text += between + bound
    code += `${between} `
  }
  text += query.slice(end)
  code += query.slice(end)
  if (UNCLOSED.test(code)) throw new Error('a literal, quoted name or comment is not closed')
  if (POSITIONAL[dialect].test(code)) throw new Error('write parameters as :name')
  return { text, params, code }
}

// SQL Server has no read-only transaction. A read query is therefore one
// SELECT with none of the words that change something.
const WRITING_WORDS =
  /\b(insert|update|delete|merge|drop|alter|create|truncate|grant|revoke|deny|into|exec|execute|commit|rollback|save|tran|transaction|begin|declare|set|use|backup|restore|dbcc|shutdown|kill|reconfigure|checkpoint|bulk|writetext|updatetext|setuser|openrowset|openquery|opendatasource)\b/i

/** Whether a compiled SQL Server query is one plain SELECT. */
export function isPlainSelect(sql: CompiledSql): boolean {
  const code = sql.code.trim().replace(/;$/, '')
  return /^(select|with)\b/i.test(code) && !code.includes(';') && !WRITING_WORDS.test(code)
}
