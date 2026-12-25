// #266, VT-9: six months of the demo university. Each dot is one request, and
// it stands at the step that has it on the day that the reader looks at.
// `university.mjs` took the days from the log, as the reports do.

import { calm, run, spring, step, watch } from './motion.js'
import { isLate, stateAt, stayAt } from './state.js'

const byId = (id) => document.getElementById(id)
const canvas = byId('map')
const day = byId('day')
const play = byId('play')
const date = byId('date')
const tell = byId('tell')
const told = byId('told')
const pen = canvas.getContext('2d')
/** Days of the university for each second of the reader. */
const PACE = 2.8
const COLORS = {
  rail: '#33446a',
  stop: '#8ea2cc',
  name: '#eef2fa',
  label: '#aab6d0',
  dot: '#8fb6ff',
  late: '#ffab3d',
  back: '#c9d3e8',
  gone: '#5f7fc0',
}

let data
let dots = []
let size = { width: 0, height: 0 }
let layout
let hour = 0
let closed = []
/** The forms that stand on the map: all of them, or the ones with the most open on a phone. */
let lanes = []
let playing = false
let began = false
/** The reader scrolled away while it played, so it goes on when they come back. */
let away = false
let speaking = 0

function measure() {
  const width = canvas.clientWidth
  const small = width < 1000
  const lane = small ? 92 : 62
  const busy = stateAt(data, data.hours).forms.map(({ open }, form) => [open, form])
  lanes = small
    ? busy
        .sort((a, b) => b[0] - a[0])
        .slice(0, 5)
        .map(([, form]) => form)
        .sort((a, b) => a - b)
    : busy.map(([, form]) => form)
  const height = lane * lanes.length + (small ? 12 : 16)
  const left = small ? 0 : 184
  const right = small ? 48 : 92
  const columns = Math.max(...data.forms.map((form) => form.steps.length))
  const gap = (width - left - right) / columns
  layout = { small, lane, left, gap, end: width - right, right }
  size = { width, height }
  const ratio = Math.min(3, devicePixelRatio || 1)
  canvas.width = Math.round(width * ratio)
  canvas.height = Math.round(height * ratio)
  canvas.style.height = `${height}px`
  pen.setTransform(ratio, 0, 0, ratio, 0, 0)
}

const rowY = (form) =>
  layout.lane * lanes.indexOf(form) + layout.lane * (layout.small ? 0.66 : 0.62) + 6
const stopX = (index) => layout.left + layout.gap * (index + 0.5) - layout.gap * 0.28

/** Where each dot has to be at this hour. The ones at a step stand on the line in small rows. */
function place(jump) {
  const piles = new Map()
  for (const dot of dots) {
    const { form, stays } = dot
    if (hour < stays[0][1] || !lanes.includes(form)) {
      dot.shown = false
      // It comes in where its line begins, clear of the name of the form.
      dot.x.to = layout.left + 4
      dot.x.x = dot.x.to
      dot.y.to = rowY(form)
      dot.y.x = dot.y.to
      dot.x.v = 0
      dot.y.v = 0
      continue
    }
    dot.shown = true
    const stay = stayAt(stays, hour)
    if (stay === undefined) {
      // It goes to the end of the line, and the number there counts it.
      dot.x.to = layout.end + 8
      dot.y.to = rowY(form)
      dot.kind = 'gone'
    } else {
      const [at] = stay
      const key = `${form}:${at}`
      const index = piles.get(key) ?? 0
      piles.set(key, index + 1)
      const space = layout.small ? 10 : 13
      const across = Math.max(1, Math.floor((layout.gap - 8) / space))
      dot.x.to = stopX(at) + (index % across) * space
      dot.y.to = rowY(form) - (layout.small ? 9 : 11) - Math.floor(index / across) * space
      dot.kind = isLate(data, form, stay, hour) ? 'late' : at < 0 ? 'back' : 'open'
    }
    if (jump) {
      dot.x.x = dot.x.to
      dot.y.x = dot.y.to
      dot.x.v = 0
      dot.y.v = 0
    }
  }
  say(piles)
}

/** The step with the most late requests, which the sentence names. */
let slow
/** On a phone each line names the step that has the most requests. */
let most = []

function say(piles) {
  const { forms, text, slow: found } = stateAt(data, hour)
  slow = found
  closed = forms.map((form) => form.closed)
  most = data.forms.map((_, form) => {
    const at = data.forms[form].steps.map((_, index) => piles.get(`${form}:${index}`) ?? 0)
    const top = Math.max(...at)
    if (slow?.form === form) return slow.step
    return top === 0 ? -1 : at.indexOf(top)
  })
  const now = new Date(data.from + hour * 3_600_000)
  date.textContent = now.toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  })
  day.setAttribute('aria-valuetext', date.textContent)
  tell.textContent = text
}

function draw() {
  pen.clearRect(0, 0, size.width, size.height)
  const { small, left, end } = layout
  pen.textBaseline = 'alphabetic'
  for (const index of lanes) {
    const form = data.forms[index]
    const y = rowY(index)
    pen.strokeStyle = COLORS.rail
    pen.lineWidth = 3
    pen.beginPath()
    pen.moveTo(small ? 0 : left, y)
    pen.lineTo(end, y)
    pen.stroke()
    pen.fillStyle = COLORS.name
    pen.textAlign = 'right'
    pen.font = `600 ${small ? 18 : 26}px Figtree, sans-serif`
    pen.fillText(String(closed[index]), size.width, y + (small ? 6 : 9))
    pen.textAlign = 'left'
    pen.fillStyle = COLORS.name
    pen.font = `600 ${small ? 13 : 16}px Figtree, sans-serif`
    pen.fillText(form.title, 0, small ? y - 42 : y + 5)
    form.steps.forEach((one, at) => {
      const x = stopX(at)
      pen.fillStyle = COLORS.stop
      pen.fillRect(x - 5, y - 1, 3, small ? 6 : 9)
      if (small && at !== most[index]) return
      const named = slow?.form === index && slow.step === at
      pen.fillStyle = named ? COLORS.late : COLORS.label
      pen.font = `${named ? 600 : 400} ${small ? 13 : 12.5}px Figtree, sans-serif`
      const wide = small ? pen.measureText(one.name).width : 0
      pen.fillText(
        one.name,
        small ? Math.min(x - 5, end - wide) : x - 5,
        y + (small ? 21 : 22),
        small ? end : layout.gap - 8
      )
    })
  }
  for (const kind of ['gone', 'back', 'open', 'late']) {
    const color = COLORS[kind === 'open' ? 'dot' : kind]
    const radius = small ? 4 : 5.2
    pen.fillStyle = color
    pen.strokeStyle = color
    pen.lineWidth = radius * 1.1
    pen.lineCap = 'round'
    pen.beginPath()
    const trails = new Path2D()
    for (const dot of dots) {
      if (!dot.shown || dot.kind !== kind) continue
      const { x, y } = dot
      const speed = Math.abs(x.v)
      // At the end of the line it goes into the number.
      if (kind === 'gone' && speed < 30) continue
      if (kind === 'late') {
        pen.rect(x.x - radius, y.x - radius, radius * 2, radius * 2)
      } else {
        pen.moveTo(x.x + radius, y.x)
        pen.arc(x.x, y.x, radius, 0, 7)
      }
      if (speed > 60) {
        trails.moveTo(x.x, y.x)
        trails.lineTo(x.x - Math.max(-90, Math.min(90, x.v * 0.09)), y.x)
      }
    }
    pen.fill()
    pen.globalAlpha = 0.35
    pen.stroke(trails)
    pen.globalAlpha = 1
  }
}

const first = () => Number(day.min) * 24
const last = () => data.hours

const move = (seconds) => {
  if (playing) {
    hour = Math.min(last(), hour + seconds * PACE * 24)
    day.value = String(hour / 24)
    if (hour >= last()) stop()
    place(false)
  }
  const moves = step(
    dots.flatMap((dot) => [dot.x, dot.y]),
    seconds,
    0.1
  )
  draw()
  return playing || moves
}

function stop() {
  playing = false
  play.textContent = hour >= last() ? 'Play again' : 'Play'
  announce()
}

/** Say the day and its numbers when the reader has settled on it. */
function announce() {
  clearTimeout(speaking)
  speaking = setTimeout(() => {
    told.textContent = `${date.textContent}. ${tell.textContent}`
  }, 600)
}
function start() {
  if (hour >= last()) {
    hour = first()
    place(true)
  }
  playing = true
  play.textContent = 'Pause'
  run(move)
}

async function open() {
  // Without the numbers the table of the last day stays on the page.
  const answer = await fetch('assets/university.json')
  if (!answer.ok) return
  data = await answer.json()
  byId('numbers').className = 'heard'
  canvas.hidden = false
  day.disabled = false
  dots = data.requests.map(([form, stays], index) => ({
    form,
    stays,
    shown: false,
    kind: 'open',
    // No two dots move alike, so a crowd is a crowd.
    x: spring(60 + ((index * 7) % 50), 13 + ((index * 3) % 5)),
    y: spring(90 + ((index * 11) % 60), 14 + ((index * 5) % 5)),
  }))
  // The reader finds the first day and sees it run. With less motion it is the last one.
  hour = calm.matches ? last() : first()
  day.value = String(hour / 24)
  if (!calm.matches) play.textContent = 'Play'
  measure()
  place(true)
  draw()
  play.hidden = false
  new ResizeObserver(() => {
    if (canvas.clientWidth === size.width) return
    measure()
    place(true)
    draw()
  }).observe(canvas)
  day.addEventListener('input', () => {
    began = true
    stop()
    hour = Math.min(last(), Number(day.value) * 24)
    if (hour >= last()) play.textContent = 'Play again'
    place(calm.matches)
    run(move)
  })
  play.addEventListener('click', () => {
    began = true
    if (playing) stop()
    else start()
  })
  watch(
    canvas,
    (seen) => {
      if (!seen && playing) {
        away = true
        stop()
      }
      if (seen && away) {
        away = false
        start()
      }
      if (!seen || began || calm.matches) return
      began = true
      start()
    },
    0.45
  )
}
// The numbers load when the reader comes near.
const near = new IntersectionObserver(
  ([entry]) => {
    if (!entry.isIntersecting) return
    near.disconnect()
    document.fonts
      .load('600 15px Figtree')
      .then(open, open)
      .catch(() => {})
  },
  { rootMargin: '900px' }
)
near.observe(byId('months'))
