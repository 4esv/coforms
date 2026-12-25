// #266: how things move on the landing page. A value is a spring with a place,
// a speed and a target. A new target bends the move that is under way, so a
// reader who changes the trip five times fast sees one motion. One loop runs
// while something moves and stops when all of it is at rest.

export const calm = matchMedia('(prefers-reduced-motion: reduce)')

const SLICE = 1 / 240
const running = new Set()
let last = 0

export const spring = (stiffness, damping, x = 0) => ({ x, v: 0, to: x, stiffness, damping })

export function settle(one) {
  one.x = one.to
  one.v = 0
}

const atRest = (one, eps) => Math.abs(one.to - one.x) < eps && Math.abs(one.v) < eps * 12

/** Move the springs by `seconds`, and answer whether one of them still moves. */
export function step(springs, seconds, eps = 0.05) {
  const count = Math.max(1, Math.ceil(seconds / SLICE - 1e-6))
  const slice = seconds / count
  let moves = false
  for (const one of springs) {
    if (one.v === 0 && one.to === one.x) continue
    for (let i = 0; i < count; i += 1) {
      one.v += (one.stiffness * (one.to - one.x) - one.damping * one.v) * slice
      one.x += one.v * slice
    }
    if (atRest(one, eps)) settle(one)
    else moves = true
  }
  return moves
}

function frame(now) {
  const seconds = last === 0 ? 1 / 60 : Math.min(0.05, (now - last) / 1000)
  last = now
  for (const draw of running) if (!draw(seconds)) running.delete(draw)
  if (running.size > 0) requestAnimationFrame(frame)
  else last = 0
}

/** Call `draw(seconds)` for each frame until it answers false. */
export function run(draw) {
  const sleeping = running.size === 0
  running.add(draw)
  if (sleeping) requestAnimationFrame(frame)
}

/** Call `seen(true)` and `seen(false)` as the element comes onto the screen and leaves it. */
export function watch(element, seen, share = 0.35) {
  new IntersectionObserver(
    ([entry]) => {
      seen(entry.isIntersecting)
    },
    { threshold: share }
  ).observe(element)
}
