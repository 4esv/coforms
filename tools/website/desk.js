// #266: the agent and the person on the landing page. The page is whole before
// this runs. Then the agent's turns appear as it takes them, and the button of
// the person runs the engine (agent.ts).

import { AGENT, AGENT_NAME, approve, PERSON, send, WORDS } from './agent.js'
import { calm, watch } from './motion.js'
import { nameOf } from './route.js'

const byId = (id) => document.getElementById(id)
const turns = [...byId('turns').children]
const texts = turns.map((turn) => turn.querySelector('pre').textContent)
const ask = byId('ask')
const record = byId('record')
const yes = byId('approve')
const done = byId('done')

let desk = send()
const sent = desk.log.length
let started = false

function row(operation) {
  const item = document.createElement('li')
  const who = document.createElement('b')
  who.textContent = operation.actor === AGENT ? AGENT_NAME : nameOf(operation.actor)
  const what = document.createElement('span')
  what.textContent = WORDS[operation.type]
  const type = document.createElement('code')
  type.textContent = operation.type
  item.append(who, ' ', what, ' ', type)
  return item
}

const enter = (element, from = '0 0.6em') => {
  if (calm.matches) return
  element.animate(
    [
      { opacity: 0, translate: from },
      { opacity: 1, translate: '0 0' },
    ],
    {
      duration: 420,
      easing: 'cubic-bezier(.2, 1.3, .4, 1)',
    }
  )
}

/** A person who decides before the agent is done sees the rest at once. */
let hurry = false
const wait = (ms) =>
  hurry ? Promise.resolve() : new Promise((resolve) => setTimeout(resolve, calm.matches ? 0 : ms))

/** Write at the pace of a command line: a command in a moment, its answer at once. */
async function write(pre, text) {
  // A narrow screen shows a list in its place.
  if (pre.offsetParent === null) return wait(900)
  pre.textContent = ''
  for (const line of text.split('\n')) {
    const before = pre.textContent
    if (line.startsWith('$')) {
      for (let at = 4; at < line.length; at += 4) {
        pre.textContent = before + line.slice(0, at)
        await wait(14)
      }
      pre.textContent = `${before + line}\n`
      await wait(320)
    } else {
      pre.textContent = `${before + line}\n`
      await wait(50)
    }
  }
  pre.textContent = text
}

/** Before the reader comes, the panel goes back to where the agent begins. */
function clear() {
  for (const turn of turns) turn.classList.add('to-come')
  record.replaceChildren()
  ask.classList.add('empty')
}

let arrived
const sight = new Promise((resolve) => {
  arrived = resolve
})

/** The request comes to the person when the reader can see it, which on a phone is later. */
async function arrive() {
  await sight
  ask.classList.remove('empty')
  enter(ask, '-3rem 0')
  for (const operation of desk.log.slice(0, sent)) {
    const item = row(operation)
    record.append(item)
    enter(item)
    await wait(160)
  }
  await wait(1500)
  if (desk.log.length > sent) return
  yes.animate([{ scale: 1 }, { scale: 1.05 }, { scale: 1 }], {
    duration: 460,
    iterations: 2,
    easing: 'ease-out',
  })
}

async function play() {
  for (const [index, turn] of turns.entries()) {
    await wait(index === 0 ? 300 : 700)
    turn.classList.remove('to-come')
    turn.classList.add('now')
    enter(turn)
    await write(turn.querySelector('pre'), texts[index])
    turn.classList.remove('now')
    const last = turn.querySelector('p')
    if (last !== null) enter(last)
    if (index === 1) arrive()
  }
}

yes.hidden = false
yes.addEventListener('click', () => {
  const answer = approve(desk, PERSON)
  if (answer.refused !== undefined) return
  desk = answer.desk
  hurry = true
  for (const operation of desk.log.slice(sent)) {
    const item = row(operation)
    record.append(item)
    enter(item)
  }
  ask.parentElement.classList.add('approved')
  done.textContent = `You approved it as ${nameOf(PERSON)}`
  done.focus({ preventScroll: true })
  yes.hidden = true
})

// A panel that the reader sees already stays as it is.
const below = byId('desk').getBoundingClientRect().top > innerHeight
if (!calm.matches && below) {
  clear()
  watch(
    byId('turns'),
    (seen) => {
      if (!seen || started) return
      started = true
      play()
    },
    0.2
  )
  watch(ask, (seen) => seen && arrived(), 0.4)
}
