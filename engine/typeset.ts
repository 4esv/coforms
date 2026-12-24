// OU-1, I6: the typesetting of a printed page over PDFKit: fonts for every
// script, lines, columns and tables that go on over the page. PDFKit draws one
// text in one font; a name can need two, so this finds the font of each part of a
// word and breaks the lines itself. Deterministic: the same input, the same bytes.
//
// The caller gives the fonts, because the engine reads no file. Without them the
// page uses the Helvetica that every PDF reader has, which knows the letters of
// Western Europe only, and writes `?` for another one.

import PDFDocument from 'pdfkit'

/** The bytes of a font file by its name, or undefined when there is none. */
export type FontSource = (name: string) => Uint8Array | undefined

export type TextStyle = {
  readonly size: number
  readonly bold?: boolean
  readonly color?: string
  /** Figures of one width, for a column of numbers. */
  readonly tabular?: boolean
}

export const INK = '#15181c'
export const SOFT = '#565d66'
const HAIRLINE = '#e3e5e9'
const BAND = '#f2f3f5'

const MARGIN = 48
const FOOTER = 34
/** The room that the running head takes on every page after the first. */
const HEAD = 24
const LEADING = 1.4

/** One part of a line in one font. */
type Run = { readonly font: string; readonly text: string }
/** What stays together when a line breaks: a word, or one sign of a script without spaces. */
type Piece = {
  readonly runs: readonly Run[]
  readonly width: number
  readonly spaced: boolean
  readonly rtl: boolean
}
type Line = { readonly pieces: readonly Piece[]; readonly width: number }

/** The scripts with a font of their own, which exist in one weight. */
const SCRIPTS: readonly (readonly [RegExp, string])[] = [
  [/\p{Script=Arabic}/u, 'NotoSansArabic-Regular'],
  [/\p{Script=Hebrew}/u, 'NotoSansHebrew-Regular'],
  [/\p{Script=Devanagari}/u, 'NotoSansDevanagari-Regular'],
  [/\p{Script=Thai}/u, 'NotoSansThai-Regular'],
  [/\p{Script=Hangul}/u, 'NotoSansHangul-Regular'],
  [/[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/u, 'NotoSansHan-Regular'],
]
const RTL = /[\p{Script=Arabic}\p{Script=Hebrew}]/u
/** Scripts that break a line between any two signs. */
const NO_SPACES = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/u
/** Signs that do nothing on paper: controls, directions, variation selectors. */
const SILENT = /[\p{Cc}\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]|\p{Variation_Selector}/gu
/** What the built-in Helvetica can write. */
const WESTERN =
  /^[\u0020-\u007e\u00a0-\u00ff\u20ac\u2013\u2014\u2018-\u201a\u201c-\u201e\u2020-\u2022\u2026\u2030\u2039\u203a\u2122\u0152\u0153\u0160\u0161\u0178\u017d\u017e\u0192]*$/

const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' })

export type Column = { readonly label: string; readonly end?: boolean }
export type TableRow = {
  readonly cells: readonly string[]
  /** A text under the row, over its whole width. */
  readonly note?: string | undefined
  readonly bold?: boolean
}

export class Paper {
  readonly document: PDFKit.PDFDocument
  readonly left = MARGIN
  readonly width: number
  y = MARGIN
  private readonly bottom: number
  private readonly fonts: FontSource
  private readonly held = new Map<string, boolean>()
  private readonly fontOf = new Map<string, string>()

  constructor(fonts: FontSource, info: PDFKit.DocumentInfo) {
    this.fonts = fonts
    this.document = new PDFDocument({
      size: 'A4',
      margin: 0,
      bufferPages: true,
      lang: 'en-US',
      displayTitle: true,
      info,
    })
    this.width = this.document.page.width - MARGIN * 2
    this.bottom = this.document.page.height - MARGIN - 14
  }

  /** Make sure that `height` fits, or go on with a new page. It says whether it did. */
  room(height: number): boolean {
    if (this.y + height <= this.bottom) return false
    this.document.addPage()
    this.y = MARGIN + HEAD
    return true
  }

  widthOf(text: string, style: TextStyle): number {
    return this.pieces(text, style).reduce(
      (sum, piece, index) =>
        sum + piece.width + (piece.spaced && index > 0 ? this.space(style) : 0),
      0
    )
  }

  heightOf(text: string, style: TextStyle, width = this.width): number {
    return this.lines(text, style, width).length * style.size * LEADING
  }

  /** Write a text where the page stands, line by line over the pages. */
  text(
    text: string,
    style: TextStyle,
    at: { readonly x?: number; readonly width?: number } = {}
  ): void {
    const { x = this.left, width = this.width } = at
    for (const line of this.lines(text, style, width)) {
      this.room(style.size * LEADING)
      this.line(line, style, x, this.y)
      this.y += style.size * LEADING
    }
  }

  /** Write a text at a place, without a move of the page. */
  put(
    text: string,
    style: TextStyle,
    at: { readonly x: number; readonly y: number; readonly width: number; readonly end?: boolean }
  ): void {
    this.lines(text, style, at.width).forEach((line, index) => {
      const x = at.end === true ? at.x + at.width - line.width : at.x
      this.line(line, style, x, at.y + index * style.size * LEADING)
    })
  }

  rule(color = HAIRLINE): void {
    this.document
      .moveTo(this.left, this.y)
      .lineTo(this.left + this.width, this.y)
      .lineWidth(0.75)
      .stroke(color)
  }

  /** The text cut to one line of a width. */
  cut(text: string, style: TextStyle, width: number): string {
    if (this.widthOf(text, style) <= width) return text
    const letters = [...graphemes.segment(text)].map(({ segment }) => segment)
    while (letters.length > 1 && this.widthOf(`${letters.join('')}…`, style) > width) letters.pop()
    return `${letters.join('').trimEnd()}…`
  }

  /** A table with its head on every page. A row that is longer than a page goes on. */
  table(columns: readonly Column[], rows: readonly TableRow[]): void {
    const head: TextStyle = { size: 8.5, bold: true, color: SOFT }
    const body: TextStyle = { size: 9.5, tabular: true }
    const leading = body.size * LEADING
    const pad = 6
    const widths = this.columnWidths(columns, rows, head, body, pad)
    const x = (index: number): number =>
      this.left + widths.slice(0, index).reduce((sum, width) => sum + width, 0) + pad
    const header = (): void => {
      const height =
        Math.max(
          ...columns.map(({ label }, index) => this.heightOf(label, head, widths[index] - pad * 2))
        ) + 8
      this.document.rect(this.left, this.y, this.width, height).fill(BAND)
      columns.forEach(({ label, end }, index) => {
        this.put(label, head, {
          x: x(index),
          y: this.y + 4,
          width: widths[index] - pad * 2,
          ...(end === true ? { end } : {}),
        })
      })
      this.y += height
    }
    this.room(60)
    header()
    for (const [at, row] of rows.entries()) {
      const style = row.bold === true ? { ...body, bold: true } : body
      let cells = row.cells.map((cell, index) => this.lines(cell, style, widths[index] - pad * 2))
      let more = true
      while (more) {
        const tallest = Math.max(1, ...cells.map((lines) => lines.length))
        let fits = Math.floor((this.bottom - this.y - pad * 2) / leading)
        if (fits < Math.min(tallest, 2)) {
          this.room(this.bottom)
          header()
          fits = Math.floor((this.bottom - this.y - pad * 2) / leading)
        }
        const taken = Math.min(tallest, fits)
        cells.forEach((lines, index) => {
          lines.slice(0, taken).forEach((line, at) => {
            const end = columns[index].end === true
            const start = end ? x(index) + widths[index] - pad * 2 - line.width : x(index)
            this.line(line, style, start, this.y + 5 + at * leading)
          })
        })
        this.y += taken * leading + 10
        cells = cells.map((lines) => lines.slice(taken))
        more = tallest > taken
      }
      if (row.note !== undefined) {
        this.y -= 4
        this.text(
          row.note,
          { size: 9.5, color: SOFT },
          { x: this.left + pad, width: this.width - pad * 2 }
        )
        this.y += 6
      }
      // The last row ends the table; what follows has a line of its own.
      if (at < rows.length - 1) this.rule()
    }
  }

  /** The bytes, after a head and a foot on every page. */
  finish(head: readonly [string, string], foot: string): Buffer {
    const { document } = this
    const { start, count } = document.bufferedPageRange()
    const style: TextStyle = { size: 8, color: SOFT }
    for (let index = 0; index < count; index += 1) {
      document.switchToPage(start + index)
      if (index > 0) {
        const side = this.widthOf(head[1], style)
        this.put(this.cut(head[0], style, this.width - side - 24), style, {
          x: this.left,
          y: FOOTER,
          width: this.width - side - 12,
        })
        this.put(head[1], style, { x: this.left, y: FOOTER, width: this.width, end: true })
        this.y = FOOTER + 16
        this.rule()
      }
      const page = `Page ${index + 1} of ${count}`
      const y = document.page.height - FOOTER - 8
      this.y = y - 6
      this.rule()
      this.put(this.cut(foot, style, this.width - 80), style, {
        x: this.left,
        y,
        width: this.width - 70,
      })
      this.put(page, style, { x: this.left, y, width: this.width, end: true })
    }
    document.end()
    const chunks: Buffer[] = []
    for (let chunk = document.read(); chunk !== null; chunk = document.read()) {
      chunks.push(chunk as Buffer)
    }
    return Buffer.concat(chunks)
  }

  /** Numbers and short words take what they need; the texts share the rest. */
  private columnWidths(
    columns: readonly Column[],
    rows: readonly TableRow[],
    head: TextStyle,
    body: TextStyle,
    pad: number
  ): readonly number[] {
    const wanted = columns.map(({ label }, index) => {
      const cells = rows.map((row) =>
        this.widthOf(row.cells[index] ?? '', row.bold === true ? { ...body, bold: true } : body)
      )
      return Math.min(300, Math.max(this.widthOf(label, head), ...cells)) + pad * 2 + 1
    })
    const sum = wanted.reduce((total, width) => total + width, 0)
    if (sum <= this.width) {
      const spare = this.width - sum
      const texts = columns.filter(({ end }) => end !== true).length
      return wanted.map(
        (width, index) =>
          width +
          (texts === 0 ? spare / columns.length : columns[index].end === true ? 0 : spare / texts)
      )
    }
    // The widest texts give way first, so that a date or an outcome stays on one line.
    const numbers = wanted.reduce(
      (all, width, at) => all + (columns[at].end === true ? width : 0),
      0
    )
    const texts = wanted.filter((_, at) => columns[at].end !== true).sort((a, b) => a - b)
    let room = this.width - numbers
    let most = 0
    for (const [at, width] of texts.entries()) {
      most = room / (texts.length - at)
      if (width > most) break
      room -= width
    }
    // More columns than a page can hold: all of them give way alike.
    if (most < 50) return wanted.map((width) => (width * this.width) / sum)
    return wanted.map((width, at) => (columns[at].end === true ? width : Math.min(width, most)))
  }

  private lines(text: string, style: TextStyle, width: number): readonly Line[] {
    return text.split(/\r\n|\r|\n/).flatMap((paragraph) => {
      const lines: Line[] = []
      let pieces: Piece[] = []
      let used = 0
      const close = (): void => {
        lines.push({ pieces, width: used })
        pieces = []
        used = 0
      }
      for (const piece of this.pieces(paragraph, style)) {
        for (const part of piece.width > width ? this.split(piece, style, width) : [piece]) {
          const gap = part.spaced && pieces.length > 0 ? this.space(style) : 0
          if (pieces.length > 0 && used + gap + part.width > width) close()
          used += (pieces.length === 0 ? 0 : gap) + part.width
          pieces.push(part)
        }
      }
      close()
      return lines
    })
  }

  /** The parts of a word that is wider than its column: after a hyphen or a slash, else each sign. */
  private split(piece: Piece, style: TextStyle, width: number): readonly Piece[] {
    let spaced = piece.spaced
    return piece.runs.flatMap((run) =>
      run.text
        .split(/(?<=[-_/.@])(?=.)/)
        .flatMap((part) => {
          const whole = this.piece([{ font: run.font, text: part }], style)
          return whole.width <= width
            ? [whole]
            : [...graphemes.segment(part)].map(({ segment }) =>
                this.piece([{ font: run.font, text: segment }], style)
              )
        })
        .map((part) => {
          const made = { ...part, spaced }
          spaced = false
          return made
        })
    )
  }

  private pieces(text: string, style: TextStyle): readonly Piece[] {
    return text
      .split(/[\s\u00a0]+/)
      .filter((word) => word !== '')
      .flatMap((word) =>
        (NO_SPACES.test(word)
          ? [...graphemes.segment(word)].map(({ segment }) => segment)
          : [word]
        ).map((part, index) => ({
          ...this.piece(this.runs(part, style), style),
          spaced: index === 0,
        }))
      )
  }

  private piece(runs: readonly Run[], style: TextStyle): Omit<Piece, 'spaced'> {
    const width = runs.reduce((sum, run) => sum + this.measure(run, style), 0)
    return { runs, width, rtl: runs.some(({ text }) => RTL.test(text)) }
  }

  private runs(word: string, style: TextStyle): readonly Run[] {
    const clean = word.replace(SILENT, '')
    if (/^[\u0021-\u007e]*$/.test(clean)) return [{ font: this.plain(style), text: clean }]
    const wide = `NotoSans-${style.bold === true ? 'SemiBold' : 'Regular'}`
    const letters = clean.normalize('NFC')
    // A word that the first font cannot hold stands in the wide one as a whole, not letter by letter.
    for (const font of [this.plain(style), wide]) {
      if (this.holds(font, letters)) return [{ font, text: letters }]
    }
    const runs: Run[] = []
    for (const { segment } of graphemes.segment(letters)) {
      const font = this.fontFor(segment, style)
      const missing = this.has('NotoSans-Regular')
      const text = font === undefined ? (missing ? '\ufffd' : '?') : segment
      const used = font ?? (missing ? 'NotoSans-Regular' : this.plain(style))
      const last = runs.at(-1)
      if (last?.font === used) runs[runs.length - 1] = { font: used, text: last.text + text }
      else runs.push({ font: used, text })
    }
    return runs
  }

  private plain(style: TextStyle): string {
    const weight = style.bold === true ? 'SemiBold' : 'Regular'
    if (this.has(`Figtree-${weight}`)) return `Figtree-${weight}`
    return style.bold === true ? 'Helvetica-Bold' : 'Helvetica'
  }

  /** The first font that holds every letter of a sign, or undefined. */
  private fontFor(sign: string, style: TextStyle): string | undefined {
    const plain = this.plain(style)
    const key = `${plain} ${sign}`
    const known = this.fontOf.get(key)
    if (known !== undefined) return known === '' ? undefined : known
    const script = SCRIPTS.find(([pattern]) => pattern.test(sign))?.[1]
    const found = [plain, `NotoSans-${style.bold === true ? 'SemiBold' : 'Regular'}`, script].find(
      (font) => font !== undefined && this.holds(font, sign)
    )
    this.fontOf.set(key, found ?? '')
    return found
  }

  private holds(font: string, sign: string): boolean {
    if (font.startsWith('Helvetica')) return WESTERN.test(sign)
    if (!this.has(font)) return false
    // PDFKit keeps the font it read here; the pinned version has no public way to ask.
    const open = this.document.font(font) as unknown as {
      readonly _font: { readonly font: { hasGlyphForCodePoint(point: number): boolean } }
    }
    return [...sign].every((letter) =>
      open._font.font.hasGlyphForCodePoint(letter.codePointAt(0) ?? 0)
    )
  }

  private has(font: string): boolean {
    const known = this.held.get(font)
    if (known !== undefined) return known
    const bytes = this.fonts(font)
    if (bytes !== undefined) this.document.registerFont(font, Buffer.from(bytes))
    this.held.set(font, bytes !== undefined)
    return bytes !== undefined
  }

  private measure({ font, text }: Run, style: TextStyle): number {
    return this.document.font(font).fontSize(style.size).widthOfString(text, optionsOf(style))
  }

  private space(style: TextStyle): number {
    return this.measure({ font: this.plain(style), text: ' ' }, style)
  }

  private line({ pieces }: Line, style: TextStyle, left: number, top: number): void {
    const { document } = this
    const baseline = top + style.size * 1.05
    let x = left
    // Words of a script from right to left stand in that order; the font turns each word itself.
    const order = pieces.map((piece, at) => ({ ...piece, gap: at > 0 && piece.spaced }))
    for (let from = 0; from < order.length; from += 1) {
      let to = from
      while (order[from].rtl && order[to + 1]?.rtl === true) to += 1
      if (to > from) {
        const gaps = order.slice(from, to + 1).map(({ gap }) => gap)
        const turned = order.slice(from, to + 1).reverse()
        turned.forEach((piece, at) => {
          order[from + at] = { ...piece, gap: at === 0 ? gaps[0] : true }
        })
      }
      from = to
    }
    const runs: { font: string; text: string; alone?: boolean }[] = []
    const plain = this.plain(style)
    const add = (font: string, text: string, alone = false): void => {
      const last = runs.at(-1)
      if (!alone && last?.font === font && last.alone !== true) last.text += text
      else runs.push({ font, text, alone })
    }
    for (const { runs: parts, gap, rtl } of order) {
      // The font of a further script need not have a space, and it would turn one too.
      if (gap) add(plain, ' ')
      for (const run of parts) add(run.font, run.text, rtl)
    }
    for (const run of runs) {
      document
        .font(run.font)
        .fontSize(style.size)
        .fillColor(style.color ?? INK)
        .text(run.text, x, baseline, {
          ...optionsOf(style),
          lineBreak: false,
          baseline: 'alphabetic',
        })
      x += this.measure(run, style)
    }
  }
}

const optionsOf = (style: TextStyle): PDFKit.Mixins.TextOptions =>
  style.tabular === true ? { features: ['tnum'] } : {}
