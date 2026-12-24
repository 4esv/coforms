// FM-1, DE-4: the floor plan that somebody attaches to a work order: a PNG
// made here, byte by byte, so that the demo needs no image and no package. The
// pixels are packed two bits deep and stored without compression, because the
// browser edition has no zlib, and a plan of this size is small anyway.

const WIDTH = 600
const HEIGHT = 380
const [PAPER, FLOOR, WALL, MARK] = [0, 1, 2, 3]
/** White, a pale gray for the floor, near black for the walls and the words, red for the place. */
const PALETTE = [255, 255, 255, 238, 241, 244, 45, 52, 60, 196, 43, 28]

/** Capital letters and figures, three points wide and five high, as fifteen bits each. */
const LETTERS =
  'A2bed B6bae C3923 D6b6e E79a7 F79a4 G396b H5bed I7497 J126a K5bad L4927 M5fed N6b6d O7b6f P7be4 Q7b79 R6bad S388e T7492 U5b6f V5b6a W5bfd X5aad Y5a92 Z72a7 07b6f 12c97 262a7 3628e 45bc9 578ce 679ef 77292 87bef 97bcf'
const GLYPHS = new Map(
  LETTERS.split(' ').map((entry) => [entry[0], Number.parseInt(entry.slice(1), 16)])
)

/** A plan of a corridor with four rooms; the place of the work has a cross. */
export function floorPlan(words: {
  readonly building: string
  readonly room: string
  readonly date: string
}): Uint8Array {
  const pixels = new Uint8Array(WIDTH * HEIGHT).fill(PAPER)
  const box = (x: number, y: number, width: number, height: number, color: number): void => {
    for (let row = y; row < y + height; row += 1) {
      pixels.fill(color, row * WIDTH + x, row * WIDTH + x + width)
    }
  }
  const write = (x: number, y: number, size: number, text: string, color = WALL): void => {
    let at = x
    for (const letter of text.toUpperCase()) {
      const bits = GLYPHS.get(letter) ?? 0
      for (let point = 0; point < 15; point += 1) {
        if ((bits >> (14 - point)) & 1) {
          box(at + (point % 3) * size, y + Math.floor(point / 3) * size, size, size, color)
        }
      }
      at += 4 * size
    }
  }
  const [left, top, right, bottom] = [30, 70, WIDTH - 30, HEIGHT - 50]
  box(left, top, right - left, bottom - top, WALL)
  box(left + 5, top + 5, right - left - 10, bottom - top - 10, FLOOR)
  // The corridor, and the walls between the rooms, each with its door.
  for (const y of [top + 110, top + 150]) box(left, y, right - left, 4, WALL)
  for (const x of [left + 180, left + 360]) {
    box(x, top, 4, 112, WALL)
    box(x, top + 150, 4, bottom - top - 150, WALL)
  }
  for (const x of [left + 120, left + 300, left + 480]) {
    box(x, top + 110, 34, 4, FLOOR)
    box(x, top + 150, 34, 4, FLOOR)
  }
  write(left + 230, top + 124, 3, 'CORRIDOR')
  write(left, 24, 4, words.building.slice(0, 30))
  write(left + 196, top + 16, 3, words.room.slice(0, 13))
  // A cross where the work is.
  for (let step = -11; step <= 11; step += 1) {
    box(left + 268 + step, top + 72 + step, 4, 4, MARK)
    box(left + 268 + step, top + 72 - step, 4, 4, MARK)
  }
  write(left, HEIGHT - 34, 2, `SAMPLE PLAN NOT TO SCALE   ${words.date.replaceAll('-', ' ')}`)
  return png(pixels)
}

function png(pixels: Uint8Array): Uint8Array {
  const stride = WIDTH / 4 + 1
  const rows = new Uint8Array(stride * HEIGHT)
  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) {
      rows[y * stride + 1 + (x >> 2)] |= pixels[y * WIDTH + x] << (6 - (x % 4) * 2)
    }
  }
  return joined([
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    chunk('IHDR', joined([long(WIDTH), long(HEIGHT), Uint8Array.of(2, 3, 0, 0, 0)])),
    chunk('PLTE', Uint8Array.from(PALETTE)),
    chunk('IDAT', stored(rows)),
    chunk('IEND', new Uint8Array()),
  ])
}

function joined(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

const long = (value: number): Uint8Array =>
  Uint8Array.of(value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255)

/** A zlib stream of one stored block (RFC 1950, RFC 1951): the bytes as they are, with their sum. */
function stored(bytes: Uint8Array): Uint8Array {
  let [low, high] = [1, 0]
  for (let at = 0; at < bytes.length; at += 1) {
    low = (low + bytes[at]) % 65_521
    high = (high + low) % 65_521
  }
  const { length } = bytes
  if (length > 65_535) throw new Error('demo plan: a stored block holds 65,535 bytes')
  const head = [0x78, 0x01, 1, length & 255, length >> 8, ~length & 255, (~length >> 8) & 255]
  return joined([Uint8Array.from(head), bytes, long(((high << 16) | low) >>> 0)])
}

const CRC = Uint32Array.from({ length: 256 }, (_, value) => {
  let rest = value
  for (let bit = 0; bit < 8; bit += 1) rest = rest & 1 ? 0xedb88320 ^ (rest >>> 1) : rest >>> 1
  return rest
})

function chunk(name: string, data: Uint8Array): Uint8Array {
  const body = joined([Uint8Array.from(name, (letter) => letter.charCodeAt(0)), data])
  let sum = 0xffffffff
  for (let at = 0; at < body.length; at += 1) sum = CRC[(sum ^ body[at]) & 255] ^ (sum >>> 8)
  return joined([long(data.length), body, long((sum ^ 0xffffffff) >>> 0)])
}
