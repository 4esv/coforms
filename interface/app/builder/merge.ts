// Issue #294, DF-3, S03, A1: the three-way merge the builder runs on its own
// copy of the draft. It follows engine/merge.ts place by place, and differs in
// two ways: a list of names (fields a step may edit, options, outcomes) merges
// entry by entry, and a conflict keeps the local value and is reported, so the
// person who typed it loses nothing and decides when they want to. The server
// still merges and decides what it stores (A9). Pure functions only (I6).

/** A definition as the client reads it. */
export type Definition = Record<string, unknown>

/** One place that two people changed differently (S03, A1). */
export type Conflict = {
  readonly path: string
  readonly base: unknown
  readonly mine: unknown
  readonly theirs: unknown
  /** The conflict is the order of a list; the values are the lists of its keys. */
  readonly order?: true
}

export type Merged = { readonly definition: Definition; readonly conflicts: readonly Conflict[] }

/** The lists of names that merge entry by entry. */
const NAME_LISTS: ReadonlySet<string> = new Set(['visible', 'editable', 'options', 'outcomes'])

/** Merge `mine` with `theirs`, two edits of `base`; a place in conflict keeps mine. */
export function mergeThree(base: Definition, mine: Definition, theirs: Definition): Merged {
  const conflicts: Conflict[] = []
  const definition = mergeValue(base, mine, theirs, '', conflicts) as Definition
  return { definition, conflicts }
}

function mergeValue(
  base: unknown,
  mine: unknown,
  theirs: unknown,
  path: string,
  conflicts: Conflict[]
): unknown {
  if (same(mine, theirs)) return mine
  if (same(base, mine)) return theirs
  if (same(base, theirs)) return mine
  if (isRecord(mine) && isRecord(theirs) && (base === undefined || isRecord(base))) {
    const merged: Definition = {}
    const from = isRecord(base) ? base : {}
    for (const key of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
      const value = mergeValue(from[key], mine[key], theirs[key], join(path, key), conflicts)
      if (value !== undefined) merged[key] = value
    }
    return merged
  }
  if (isKeyed(mine) && isKeyed(theirs) && (base === undefined || isKeyed(base))) {
    return mergeKeyed(base ?? [], mine, theirs, path, conflicts)
  }
  if (NAME_LISTS.has(path.slice(path.lastIndexOf('/') + 1)) && isNames(mine) && isNames(theirs)) {
    const from = isNames(base) ? base : []
    const kept = mine.filter((entry) => theirs.includes(entry) || !from.includes(entry))
    return [...kept, ...theirs.filter((entry) => !mine.includes(entry) && !from.includes(entry))]
  }
  conflicts.push({ path, base, mine, theirs })
  return mine
}

type Keyed = Definition & { readonly key: string }

function mergeKeyed(
  base: readonly Keyed[],
  mine: readonly Keyed[],
  theirs: readonly Keyed[],
  path: string,
  conflicts: Conflict[]
): unknown {
  const find = (list: readonly Keyed[], key: string): Keyed | undefined =>
    list.find((entry) => entry.key === key)
  const merged: unknown[] = []
  for (const key of mergedOrder(keysOf(base), keysOf(mine), keysOf(theirs), path, conflicts)) {
    const value = mergeValue(
      find(base, key),
      find(mine, key),
      find(theirs, key),
      join(path, key),
      conflicts
    )
    if (value !== undefined) merged.push(value)
  }
  return merged
}

function mergedOrder(
  base: readonly string[],
  mine: readonly string[],
  theirs: readonly string[],
  path: string,
  conflicts: Conflict[]
): readonly string[] {
  const shared = (list: readonly string[]): readonly string[] =>
    list.filter((key) => mine.includes(key) && theirs.includes(key))
  let leading = mine
  let trailing = theirs
  if (!same(shared(mine), shared(theirs))) {
    if (same(shared(mine), shared(base))) {
      leading = theirs
      trailing = mine
    } else if (!same(shared(theirs), shared(base))) {
      conflicts.push({ path, base, mine, theirs, order: true })
    }
  }
  const order = [...leading]
  for (const [index, key] of trailing.entries()) {
    if (order.includes(key)) continue
    const previous = trailing[index - 1]
    let at = previous === undefined ? -1 : order.indexOf(previous)
    while (at + 1 < order.length && !trailing.includes(order[at + 1] ?? '')) at += 1
    order.splice(at + 1, 0, key)
  }
  return order
}

/** The value at a path of keys, or undefined. */
export function valueAt(definition: unknown, path: string): unknown {
  let value = definition
  for (const part of split(path)) {
    if (Array.isArray(value)) value = value.find((entry) => isRecord(entry) && entry.key === part)
    else if (isRecord(value)) value = value[part]
    else return undefined
  }
  return value
}

/**
 * A copy of the definition with one value set, or removed when it is
 * undefined. An entry that a list does not hold goes where `like` has it.
 */
export function withValue(
  definition: Definition,
  path: string,
  value: unknown,
  like: Definition = definition
): Definition {
  return setIn(definition, split(path), value, like) as Definition
}

function setIn(host: unknown, parts: readonly string[], value: unknown, like: unknown): unknown {
  const [part, ...rest] = parts
  if (part === undefined) return value
  if (Array.isArray(host)) {
    const held = host.find((entry) => isRecord(entry) && entry.key === part)
    const other = Array.isArray(like)
      ? like.find((entry) => isRecord(entry) && entry.key === part)
      : undefined
    const next = setIn(held ?? (rest.length === 0 ? undefined : { key: part }), rest, value, other)
    if (held !== undefined) {
      return host.flatMap((entry) => (entry !== held ? [entry] : next === undefined ? [] : [next]))
    }
    if (next === undefined) return host
    const order = Array.isArray(like) ? keysOf(like as readonly Keyed[]) : []
    const before = order.slice(0, Math.max(0, order.indexOf(part))).reverse()
    const previous = before.find((key) => host.some((entry) => entry.key === key))
    const at = previous === undefined ? 0 : host.findIndex((entry) => entry.key === previous) + 1
    return [...host.slice(0, order.includes(part) ? at : host.length), next].concat(
      order.includes(part) ? host.slice(at) : []
    )
  }
  const record: Definition = isRecord(host) ? { ...host } : {}
  const next = setIn(record[part], rest, value, isRecord(like) ? like[part] : undefined)
  if (next === undefined) delete record[part]
  else record[part] = next
  return record
}

/** A copy of the definition with the entries of one keyed list in the given order. */
export function withOrder(
  definition: Definition,
  path: string,
  keys: readonly string[]
): Definition {
  const list = valueAt(definition, path)
  if (!isKeyed(list)) return definition
  const rank = (key: string): number => {
    const at = keys.indexOf(key)
    return at === -1 ? keys.length : at
  }
  const sorted = [...list].sort((one, two) => rank(one.key) - rank(two.key))
  return withValue(definition, path, sorted)
}

/** The smallest places that differ between two definitions, for the marks on recent changes. */
export function changedPlaces(before: unknown, after: unknown, path = ''): readonly string[] {
  if (same(before, after)) return []
  if (isRecord(before) && isRecord(after)) {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap((key) =>
      changedPlaces(before[key], after[key], join(path, key))
    )
  }
  if (isKeyed(before) && isKeyed(after)) {
    const inside = [...new Set([...keysOf(before), ...keysOf(after)])].flatMap((key) =>
      changedPlaces(
        before.find((entry) => entry.key === key),
        after.find((entry) => entry.key === key),
        join(path, key)
      )
    )
    return inside.length === 0 ? [path] : inside
  }
  return [path]
}

function join(path: string, key: string): string {
  return `${path}/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`
}

/** The keys of a path, first to last. */
export function split(path: string): readonly string[] {
  return path
    .split('/')
    .filter((part) => part !== '')
    .map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'))
}

function keysOf(list: readonly Keyed[]): readonly string[] {
  return list.map((entry) => entry.key)
}

function isKeyed(value: unknown): value is readonly Keyed[] {
  if (!Array.isArray(value) || value.length === 0) return false
  const keys = value.map((entry) => (isRecord(entry) ? entry.key : undefined))
  return keys.every((key) => typeof key === 'string') && new Set(keys).size === keys.length
}

function isNames(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) &&
    value.every((entry) => typeof entry === 'string') &&
    new Set(value).size === value.length
  )
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Deep equality of two JSON values. */
export function same(left: unknown, right: unknown): boolean {
  if (left === right) return true
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((entry, index) => same(entry, right[index]))
  }
  if (isRecord(left) && isRecord(right)) {
    const keys = Object.keys(left)
    return (
      keys.length === Object.keys(right).length &&
      keys.every((key) => Object.hasOwn(right, key) && same(left[key], right[key]))
    )
  }
  return false
}
