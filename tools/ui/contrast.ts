// WCAG 2.2, 1.4.3 and 1.4.11: the contrast of two colours, and the colours of
// the theme that stand on each other. Pure, so a change of a token fails in
// the unit suite before a browser starts.

/** Red, green, blue from 0 to 255 and alpha from 0 to 1. */
export type Colour = readonly [number, number, number, number]

/** Read `#rgb`, `#rrggbb` or `#rrggbbaa`. */
export function colourOf(text: string): Colour {
  const hex = text.trim().replace('#', '')
  const full = hex.length <= 4 ? [...hex].map((digit) => digit + digit).join('') : hex
  const at = (index: number): number => Number.parseInt(full.slice(index, index + 2), 16)
  if (!/^[\da-f]{6}([\da-f]{2})?$/i.test(full)) throw new Error(`not a colour: ${text}`)
  return [at(0), at(2), at(4), full.length === 8 ? at(6) / 255 : 1]
}

/** One colour over another. */
export function over(top: Colour, under: Colour): Colour {
  const alpha = top[3]
  const mix = (index: 0 | 1 | 2): number => top[index] * alpha + under[index] * (1 - alpha)
  return [mix(0), mix(1), mix(2), 1]
}

function luminance(colour: Colour): number {
  const [r = 0, g = 0, b = 0] = colour.slice(0, 3).map((value) => {
    const part = value / 255
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** The contrast of a colour on another, from 1 to 21. */
export function contrast(top: Colour, under: Colour): number {
  const [light = 0, dark = 0] = [luminance(over(top, under)), luminance(under)].sort(
    (a, b) => b - a
  )
  return (light + 0.05) / (dark + 0.05)
}

/** The value of every colour token in one mode, read from the built theme and what it extends. */
export function tokensOf(css: string, mode: 'light' | 'dark'): ReadonlyMap<string, string> {
  const raw = new Map<string, string>()
  for (const [, name, value] of css.matchAll(/(--color-[\w-]+):\s*([^;}]+)[;}]/g)) {
    // The first declaration is the one of the page; the later ones belong to
    // the regions that turn the colours round, such as a toast.
    if (name !== undefined && value !== undefined && !raw.has(name)) raw.set(name, value.trim())
  }
  const resolve = (value: string, depth = 0): string => {
    if (depth > 8) throw new Error(`a token names itself: ${value}`)
    const pair = /^light-dark\(\s*([^,]+),\s*([^)]+)\)$/.exec(value)
    if (pair !== null) return resolve((mode === 'light' ? pair[1] : pair[2]) ?? '', depth + 1)
    const name = /^var\((--[\w-]+)\)$/.exec(value)?.[1]
    return name === undefined ? value : resolve(raw.get(name) ?? '', depth + 1)
  }
  return new Map([...raw].map(([name, value]) => [name, resolve(value)]))
}
