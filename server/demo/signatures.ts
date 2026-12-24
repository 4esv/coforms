// FM-8, DE-4: the marks that the people of the demo sign with. A drawn one is
// strokes in the box of 600 by 200, as a finger leaves them on a phone. Nobody
// can read it, as with most signatures. The others type their name.

import type { JsonValue } from '../../engine/definition.js'
import { PEOPLE, type PersonKey } from './people.js'

/** The people who draw, with the shape of their hand: letters, width of one, height and slant. */
const HANDS: Partial<Record<PersonKey, readonly [number, number, number, number]>> = {
  robert: [9, 46, 34, 10],
  catherine: [7, 58, 28, 16],
  william: [11, 38, 26, 6],
  wei: [5, 70, 36, 12],
}

/** The mark of one person. */
export function markOf(person: PersonKey): JsonValue {
  const hand = HANDS[person]
  if (hand !== undefined) return { drawn: strokes(...hand) }
  return { typed: PEOPLE.find((each) => each.key === person)?.displayName ?? person }
}

/** A large first letter, a line of smaller loops that runs out, and a stroke below. */
function strokes(letters: number, width: number, height: number, slant: number): number[][] {
  const point = (x: number, y: number): number[] => [
    Math.round(Math.min(598, Math.max(2, x))),
    Math.round(Math.min(198, Math.max(2, y))),
  ]
  const first: number[] = []
  for (let turn = 0; turn <= 26; turn += 1) {
    const angle = (turn / 26) * Math.PI * 2.6 + 0.6
    const y = 96 - Math.cos(angle) * 58
    first.push(...point(72 + Math.sin(angle) * 34 + (96 - y) * (slant / 60), y))
  }
  const rest: number[] = []
  for (let step = 0; step <= letters * 8; step += 1) {
    const done = step / (letters * 8)
    const angle = (step / 8) * Math.PI * 2
    const tall = height * (1 - done * 0.7) * (1 + 0.5 * Math.sin(step * 0.41))
    const y = 128 - Math.max(0, Math.sin(angle)) * tall - done * 14
    rest.push(...point(112 + done * letters * width + Math.cos(angle) * 9 + (128 - y) / 4, y))
  }
  const under = [96, 166, 190, 158, 300, 154, 400, 160].flat()
  return [first, rest, under]
}
