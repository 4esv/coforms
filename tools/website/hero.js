// #266: the sentence at the top of the landing page and the route under it. The
// engine answers each change (route.ts). The line goes to every step that the
// trip takes and passes under the ones that it does not need.

import { calm, run, settle, spring, step, watch } from './motion.js'
import { FIRST_TRIP, stopsOf, summaryOf } from './route.js'

const byId = (id) => document.getElementById(id)
const form = byId('trip')
const line = byId('line')
const way = byId('way')
const rail = byId('rail')
const after = byId('after')
const token = byId('token')
const end = byId('stop-end')
const items = [...line.querySelectorAll('li')]
const FIELDS = ['starter', 'region', 'total']

/** One spring for each stop: how far the line goes aside there. */
const aside = items.map(() => spring(170, 15))
const travel = spring(26, 10.2)
let places = []
let upright = false
let speaking = 0
let stuck = -1

const tripOf = () => {
  const data = new FormData(form)
  return {
    starter: String(data.get('starter') ?? FIRST_TRIP.starter),
    region: String(data.get('region') ?? FIRST_TRIP.region),
    total: Number(data.get('total') ?? FIRST_TRIP.total),
  }
}

const lettersOf = (name) =>
  name
    .split(' ')
    .map((part) => part[0])
    .join('')

/** Where the stops are, measured when the size changes and never while something moves. */
function measure() {
  const box = line.getBoundingClientRect()
  upright = getComputedStyle(items[0].parentElement).flexDirection === 'column'
  places = items.map((item) => {
    const dots = item.querySelector('.dots').getBoundingClientRect()
    return { x: dots.left - box.left + dots.width / 2, y: dots.top - box.top + dots.height / 2 }
  })
  way.setAttribute('viewBox', `0 0 ${box.width} ${box.height}`)
  draw()
}

/** The line through the stops. At a stop that it passes, it swings aside by the spring. */
function draw() {
  if (places.length === 0) return
  const far = upright ? 34 : 62
  const flat = upright ? 8 : 26
  const at = (place, along, off) =>
    upright ? `${place.x + off} ${place.y + along}` : `${place.x + along} ${place.y + off}`
  let path = `M${at(places[0], 0, 0)}`
  let sure = ''
  for (let i = 1; i < places.length; i += 1) {
    const [a, b] = [places[i - 1], places[i]]
    const [p, q] = [aside[i - 1].x * far, aside[i].x * far]
    const gap = upright ? b.y - a.y : b.x - a.x
    const start = flat
    const stop = -flat
    const bend = Math.max(10, (gap - 2 * flat) * 0.5)
    // Behind a step that nobody has, the way is not sure yet.
    if (i - 1 === stuck) {
      sure = path
      path = `M${at(a, 0, p)}`
    }
    path += `L${at(a, start, p)}C${at(a, start + bend, p)} ${at(b, stop - bend, q)} ${at(b, stop, q)}`
  }
  path += `L${at(places.at(-1), 0, 0)}`
  rail.setAttribute('d', sure || path)
  after.setAttribute('d', sure ? path : '')
  const length = rail.getTotalLength()
  const to = Math.max(0, Math.min(1, travel.x))
  const point = rail.getPointAtLength(length * to)
  token.setAttribute('transform', `translate(${point.x} ${point.y})`)
  token.setAttribute('opacity', to > 0.02 && to < 0.98 ? '1' : '0')
}

const move = (seconds) => {
  const bends = step(aside, seconds, 0.002)
  const goes = step([travel], seconds, 0.001)
  draw()
  return bends || goes
}

function show(first, quiet = first) {
  const trip = tripOf()
  const stops = stopsOf(trip)
  stuck = stops.findIndex((stop) => stop.state === 'nobody')
  stops.forEach((stop, index) => {
    const item = items[index]
    const changed = item.querySelector('.who').textContent !== stop.who
    item.className = stop.state
    item.querySelector('.who').textContent = stop.who
    item.querySelector('.why').textContent = stop.why
    const names = stop.state === 'goes' ? stop.who.split(', ') : []
    item.querySelector('.dots').replaceChildren(
      ...names.map((name) => {
        const dot = document.createElement('i')
        dot.textContent = lettersOf(name)
        return dot
      })
    )
    if (changed && !first && !calm.matches) {
      item
        .querySelector('.dots')
        .animate([{ scale: 0.72 }, { scale: 1.1, offset: 0.45 }, { scale: 1 }], {
          duration: 380,
          delay: index * 70,
          easing: 'ease-out',
          fill: 'backwards',
        })
    }
    aside[index].to = stop.state === 'skipped' ? 1 : 0
  })
  // Three faces are wider than one, so the stops stand elsewhere now.
  if (!first) measure()
  end.classList.toggle('waits', stuck >= 0)
  line.classList.toggle('stuck', stuck >= 0)
  for (const id of FIELDS) {
    byId(`${id}-text`).textContent = byId(id).selectedOptions[0].textContent
  }
  if (first || calm.matches) {
    for (const one of aside) settle(one)
    measure()
  } else {
    // The request sets off again, and stops where nobody has it.
    travel.x = 0
    travel.v = 0
    travel.to = 1
    run(move)
  }
  clearTimeout(speaking)
  if (!quiet) {
    speaking = setTimeout(() => {
      byId('heard').textContent = summaryOf(trip)
    }, 500)
  }
}

/** Until the reader takes over, the sentence changes by itself, and then it rests. */
const TRIPS = [
  ['total', '3200'],
  ['region', 'Domestic'],
  ['starter', 'christopher'],
  ['total', '2000'],
  ['region', 'International'],
  ['starter', 'margaret'],
  ['starter', 'monica'],
  ['total', '1450'],
]
let turn = 0
let timer = 0
const pause = byId('pause')
function next() {
  const [id, value] = TRIPS[turn]
  byId(id).value = value
  const text = byId(`${id}-text`)
  show(false, true)
  text.animate(
    [
      { opacity: 0.2, translate: '0 .18em' },
      { opacity: 1, translate: '0 0' },
    ],
    {
      duration: 260,
      easing: 'ease-out',
    }
  )
  turn += 1
  timer = turn < TRIPS.length ? setTimeout(next, 3200) : 0
  if (timer === 0) pause.textContent = 'Play'
}
const rest = () => {
  clearTimeout(timer)
  timer = 0
  pause.textContent = 'Play'
}

line.classList.add('drawn')
form.addEventListener('submit', (event) => event.preventDefault())
form.addEventListener('input', () => {
  rest()
  show(false)
})
form.addEventListener('pointerdown', rest)
pause.addEventListener('click', () => {
  if (timer !== 0) return rest()
  if (turn >= TRIPS.length) turn = 0
  pause.textContent = 'Pause'
  next()
})
for (const id of FIELDS) byId(id).disabled = false
form.addEventListener('focusin', rest)
new ResizeObserver(measure).observe(line)
document.fonts.ready.then(measure)
show(true)
if (!calm.matches && !location.hash) {
  pause.hidden = false
  let away = true
  watch(line, (seen) => {
    if (seen && away) timer = setTimeout(next, 2200)
    away = !seen && timer !== 0
    if (away) {
      clearTimeout(timer)
      timer = 0
    }
  })
}
