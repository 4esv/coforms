// #266: the landing page. Every sentence on it has to be true of `main`: the
// site test checks the numbers and the output that it shows, and
// `docs/compare.md` holds what is said about other products, with the sources.

import { highlight } from './highlight.mjs'
import { escapeHtml, linkTo, MARK } from './html.mjs'
import { stateAt } from './state.js'

const REPOSITORY_URL = 'https://github.com/4esv/coforms'

/** The step of `examples/time-off.flow.ts` that the reader changes. The site test finds it there. */
const STEP = [
  '    {',
  "      key: 'manager',",
  "      targets: [{ 'manager-of': 'starter' }],",
  "      fields: ['from', 'days', 'note'],",
  "      outcomes: ['approve', 'send_back'],",
  "      skipWhen: { '<=': [{ var: 'days' }, 2] },",
  '    },',
]

const FAILED = `$ coforms flow test
time-off.flow.ts
  ok    two days need no approval
  FAIL  a week goes to the manager first
        action 1, ben: approve
          expected  accepted
          got       refused: step office: ben is not an assignee
        route
          expected  request, manager, office
          got       request, office
                    manager is skipped when days <= 5; days is 5

1 of 2 cases failed`

const PASSED = `$ coforms flow test
time-off.flow.ts
  ok    two days need no approval
  ok    a week goes to the manager first

2 cases hold`

const START = `git clone https://github.com/4esv/coforms.git
cd coforms
deploy/demo.sh up`

/** A picture of the product in the scheme of the reader, with its real size. */
function picture(name, alt, { width = 1440, height = 900, first = false } = {}) {
  const loading = first ? 'fetchpriority="high"' : 'loading="lazy"'
  return `<picture><source srcset="assets/${name}-dark.webp" media="(prefers-color-scheme: dark)"><img src="assets/${name}-light.webp" alt="${escapeHtml(alt)}" width="${width}" height="${height}" ${loading}></picture>`
}

function code(text, language, label) {
  return `<pre tabindex="0" aria-label="${escapeHtml(label)}"><code>${highlight(text, language)}</code></pre>`
}

/** The step as a pull request shows it: as it is, and with the changed line. */
function change() {
  // A column for the sign, then the line without the four spaces that all of them have.
  const line = (text, name = '', sign = ' ') =>
    `<span class="row${name}">${sign} ${highlight(text.slice(4), 'ts')}</span>`
  const rows = STEP.map((text) =>
    text.includes('skipWhen')
      ? `${line(text, ' when-2')}${line(text, ' when-5 minus', '-')}${line(text.replace(', 2]', ', 5]'), ' when-5 plus', '+')}`
      : line(text)
  )
  return `<pre tabindex="0" aria-label="The manager step in TypeScript"><code>${rows.join('')}</code></pre>`
}

/** The letters that stand for a person in a circle. */
const lettersOf = (name) =>
  name
    .split(' ')
    .map((part) => part[0])
    .join('')

/** The steps of a trip as list items. The script of the page writes the same ones. */
function stops(route) {
  const items = route.stopsOf(route.FIRST_TRIP).map(
    (stop) => `<li class="${stop.state}" id="stop-${stop.key}">
<span class="dots" aria-hidden="true">${stop.who
      .split(', ')
      .filter((name) => stop.state === 'goes' && name !== '')
      .map((name) => `<i>${lettersOf(name)}</i>`)
      .join('')}</span>
<div><p class="step">${escapeHtml(stop.name)}</p><p class="who">${escapeHtml(stop.who)}</p><p class="why">${escapeHtml(stop.why)}</p></div></li>`
  )
  return `${items.join('\n')}
<li class="end" id="stop-end"><span class="dots" aria-hidden="true"><i><svg viewBox="0 0 24 24" width="24" height="24"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg></i></span>
<div><p class="step">Approved</p></div></li>`
}

/** One word of the sentence that the reader can change: the word, and the list over it. */
function word(id, label, options, chosen) {
  const list = options
    .map(
      ([value, text]) =>
        `<option value="${escapeHtml(value)}"${value === chosen ? ' selected' : ''}>${escapeHtml(text)}</option>`
    )
    .join('')
  const shown = options.find(([value]) => value === chosen)[1]
  return `<span class="word"><span id="${id}-text" aria-hidden="true">${escapeHtml(shown)}</span><select id="${id}" name="${id}" aria-label="${label}" disabled>${list}</select></span>`
}

function sentence(route) {
  const { FIRST_TRIP: trip } = route
  const who = word(
    'starter',
    'Who travels',
    route.STARTERS.map((key) => [key, route.nameOf(key)]),
    trip.starter
  )
  const where = word('region', 'Where the trip goes', Object.entries(route.PLACES), trip.region)
  const total = word(
    'total',
    'What it costs',
    route.TOTALS.map((amount) => [String(amount), route.money(amount)]),
    String(trip.total)
  )
  return `<form class="say" id="trip" autocomplete="off"><p>${who} <br class="narrow">travels <br class="wide-only">${where} <br class="narrow">for ${total}.</p></form>`
}

/** What the agent has done when the page opens, and the person who decides. */
function desk(agent, route) {
  const sent = agent.send()
  const row = (operation) =>
    `<li><b>${operation.actor === agent.AGENT ? agent.AGENT_NAME : route.nameOf(operation.actor)}</b> <span>${agent.WORDS[operation.type]}</span> <code>${operation.type}</code></li>`
  const answers = `<dl class="answers">${route
    .stopsOf({ starter: agent.ASKER, region: agent.TRIP.region, total: agent.TRIP.total })
    .slice(1)
    .map((stop) => `<div><dt>${stop.name}</dt><dd>${stop.who || 'skipped'}</dd></div>`)
    .join('')}</dl>`
  const turns = agent
    .turns(sent)
    .map(
      ({ title, text }, index, all) =>
        `<li${index === all.length - 1 ? ' class="refused"' : ''}><h3>${title}</h3><pre tabindex="0" aria-label="${title}">${escapeHtml(text)}</pre>${index === 0 ? answers : ''}${index === all.length - 1 ? `<p>Refused. Only ${route.nameOf(agent.PERSON)} can decide this step.</p>` : ''}</li>`
    )
    .join('\n')
  return `<div class="desk-two" id="desk">
<div class="shell">
<p class="who-is"><b>${agent.AGENT_NAME}</b> <span>an AI agent with an account of its own</span></p>
<p class="asked"><b>${route.nameOf(agent.ASKER)}</b> ${escapeHtml(agent.ASKED)}</p>
<ul class="rights" aria-label="What the agent may do">
${agent.RIGHTS.map((right) => `<li>${agent.MAY[right]}</li>`).join('\n')}
<li class="no"><span class="heard">Not allowed: </span>approve</li>
</ul>
<ol class="turns" id="turns">
${turns}
</ol>
</div>
<div class="person">
<p class="who-is"><b>${route.nameOf(agent.PERSON)}</b> <span>${escapeHtml(route.titleOf(agent.PERSON))}</span></p>
<div class="ask" id="ask">
<p class="number">${agent.NUMBER} <span>from ${agent.AGENT_NAME}</span></p>
<h3>${escapeHtml(agent.TRIP.trip)}</h3>
<dl><div><dt>Destination</dt><dd>${agent.TRIP.destination}</dd></div><div><dt>Total</dt><dd>${route.money(agent.TRIP.total)}</dd></div><div><dt>Dates</dt><dd>Feb 1 to 2</dd></div><div class="whole"><dt>Purpose</dt><dd>${escapeHtml(agent.TRIP.purpose)}</dd></div></dl>
<p class="press"><button type="button" class="yes" id="approve" hidden>Approve</button></p>
<p class="done" id="done" role="status" tabindex="-1"></p>
</div>
<ol class="path" id="path" aria-label="The way of the request"><li>Request</li><li>Manager approval</li><li>Approved</li></ol>
<div class="record"><h3>The log of ${agent.NUMBER}</h3><ol id="record">${sent.log.map(row).join('')}</ol></div>
</div>
</div>
<p class="fine">This panel and the route above run the code of the server. Names and numbers stand in place of long ids, and the lines on email and timers are left out.</p>`
}

const WEEKS = 6

const dateOf = ({ from }, days) =>
  new Date(from + days * 86_400_000).toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  })

/** The numbers of the last day, for a reader who does not see the dots. */
function table({ forms }) {
  const rows = forms.map(
    ({ title, open, late, closed }) =>
      `<tr><th scope="row">${escapeHtml(title)}</th><td>${open}</td><td>${late}</td><td>${closed}</td></tr>`
  )
  return `<table id="numbers" class="numbers"><caption>Requests on the last day</caption><thead><tr><th scope="col">Form</th><th scope="col">Open</th><th scope="col">Late</th><th scope="col">Closed</th></tr></thead><tbody>${rows.join('')}</tbody></table>`
}

const INBOX =
  'The inbox of a department chair: requests by due date on the left, the chosen purchase with its line items on the right, and the buttons to decide at the bottom.'

/** What a kind of person gets, the picture of it, and the task of the demo that shows it. */
const PEOPLE = [
  {
    key: 'approve',
    title: 'You decide',
    text: 'Your inbox starts with what is due first. If the step asks for nothing more, one press approves it and the next one opens. It works the same on a phone.',
    ask: 'Approve a request',
    big: ['inbox', INBOX],
    hand: [
      'decide',
      'A purchase on a phone, with its answers and the buttons More, Return for changes and Approve at the bottom of the screen.',
    ],
  },
  {
    key: 'submit',
    title: 'You asked',
    text: 'Your request shows who has it, who had it and when it is due. If somebody returns it, you read why.',
    ask: 'Submit a purchase',
    big: [
      'request',
      'A purchase with its line items, and beside it each step: who approved it and when, and that it waits for Catherine Brandt and is a day overdue.',
    ],
  },
  {
    key: 'routing',
    title: 'You build the form',
    text: 'Draw the steps, say who decides at each and when a step is skipped. Test the form, then publish it.',
    ask: 'Edit a workflow',
    big: [
      'workflow',
      'The workflow of a travel form as a diagram: each step with who decides, when it is due, and where a rejected or returned request goes.',
    ],
  },
  {
    key: 'late',
    title: 'You run the process',
    text: 'The report starts with the step that takes longest. The audit log shows who changed what.',
    ask: 'Find the slow step',
    big: [
      'report',
      'The report of a travel form: cost review takes longest, with the numbers of the last 90 days and the median time of each step.',
    ],
    hand: [
      'slow-step',
      'The report of a travel form on a phone, with a bar for the median time of each step.',
    ],
  },
]

function role({ key, title, text, ask, big, hand }, index, demo) {
  const small = { width: 390, height: 780 }
  return `<div class="role ${key}">
<div class="tab"><input type="radio" name="role" id="role-${key}"${index === 0 ? ' checked' : ''}><h3><label for="role-${key}">${title}</label></h3><p>${text}</p><p><a href="${demo(key)}">${ask}</a></p></div>
<div class="shot"><div class="${hand === undefined ? 'big only' : 'big'}">${picture(...big)}</div>${hand === undefined ? '' : `<div class="hand">${picture(...hand, small)}</div>`}</div>
</div>`
}

export function landingBody({ route, agent, university, demoUrl, counts }) {
  const to = (path) => linkTo('', path)
  const demo = (task) => `${demoUrl}${task === undefined ? '' : `#${task}`}`
  const days = Math.ceil(university.hours / 24)
  const found = stateAt(university, university.hours)
  return `<header class="bar"><div class="wide">
<a class="brand" href="./">${MARK}CoForms</a>
<nav aria-label="Primary"><a href="${demo()}">Demo</a><a href="${to('docs/')}">Docs</a><a href="${REPOSITORY_URL}" rel="noopener">GitHub</a></nav>
</div></header>
<main id="content">
<section class="hero" id="route"><div class="wide">
<h1>Open source forms that go to the people who have to approve them</h1>
${sentence(route)}
<div class="line" id="line">
<svg id="way" aria-hidden="true"><path id="after"/><path id="rail"/><g id="token"><rect x="-13" y="-16" width="26" height="32" rx="4"/><path d="M-6 -7h12M-6 0h12M-6 7h7"/></g></svg>
<ol class="stops">
${stops(route)}
</ol>
</div>
<p class="heard" role="status" id="heard">${escapeHtml(route.summaryOf(route.FIRST_TRIP))}</p>
<div class="under">
<p class="acts"><a class="button first" href="${demo()}">Open the demo</a><a class="button" href="${to('docs/first-form/')}">Build your first form</a></p>
<p class="small">On your own server.<br>People and AI agents work under the same rules.</p>
<button type="button" class="pause" id="pause" hidden>Pause</button>
</div>
</div></section>

<section class="band agent" aria-labelledby="program"><div class="wide">
<div class="head"><h2 id="program">An agent prepares the request.<br>A person decides.</h2>
<p>An AI agent has its own account and the rights you give it. It decides only what is assigned to it, and only if you allow it. The log keeps each step under its name.</p></div>
${desk(agent, route)}
<p class="after"><a href="${to('docs/agents/')}">Use CoForms from an agent</a> <a href="${to('docs/reference/')}">${counts.operations} API operations</a> <a href="${to('llms.txt')}">llms.txt</a></p>
</div></section>

<section class="band months" id="months" aria-labelledby="where"><div class="wide">
<div class="head"><h2 id="where">See where every request waits</h2>
<p>Each dot is one request, at the step that has it. An orange square is late. The number at the end counts the closed ones. This is the made-up university of the demo, with ${university.requests.length} requests on ${university.forms.length} forms.</p></div>
<p class="tell" id="tell">${escapeHtml(found.text)}</p>
<div class="play"><button type="button" id="play" hidden>Play</button><input type="range" id="day" min="${days - WEEKS * 7}" max="${days}" value="${days}" aria-label="Day" aria-valuetext="${dateOf(university, days)}" disabled><p class="date" id="date">${dateOf(university, days)}</p></div>
<canvas id="map" aria-hidden="true" hidden></canvas>
<p class="heard" role="status" id="told"></p>
${table(found)}
<p class="after"><a href="${demo('late')}">Open a report in the demo</a></p>
</div></section>

<section class="band people" aria-labelledby="gets"><div class="wide">
<h2 id="gets">What your people see</h2>
<div class="roles">
${PEOPLE.map((one, index) => role(one, index, demo)).join('\n')}
</div>
</div></section>

<section class="band ink" aria-labelledby="file" data-limit="5"><div class="wide">
<div class="head"><h2 id="file">Change a form in a pull request</h2>
<p>A form is also a file. One person edits it in the browser, another in a repository, and both change the same draft. A test that names the approvers fails when a change skips one.</p></div>
<fieldset class="limit" id="limit" disabled><legend>Time off needs a manager above</legend><label><input type="radio" name="limit" value="2"><span>2 days</span></label><label><input type="radio" name="limit" value="5" checked><span>5 days</span></label></fieldset>
<div class="pair">
<figure><figcaption>time-off.flow.ts</figcaption>${change()}</figure>
<figure><figcaption>The test in the pull request</figcaption><div class="when-2">${code(PASSED, 'text', 'The output of a test that holds')}</div><div class="when-5">${code(FAILED, 'text', 'The output of a failed test').replace('  FAIL ', '  <b>FAIL</b> ')}</div>
<p><a href="${to('docs/test-a-flow/')}">Test a form</a></p></figure>
</div>
</div></section>

<section class="band run" aria-labelledby="run"><div class="wide split">
<div class="words">
<h2 id="run">Run it yourself</h2>
<p>With Docker, this starts the made-up university on your machine and prints a link.</p>
${code(START, 'sh', 'Three commands that start the demo server')}
<p><a href="${to('docs/try/')}">What to do first</a></p>
</div>
<dl class="facts">
<div><dt>The code is MIT</dt><dd>There is no paid tier. Group decisions, the audit log and undo are in the same code as everything else.</dd></div>
<div><dt>One database</dt><dd>PostgreSQL holds the requests, the files and the job queue.</dd></div>
<div><dt>For real work</dt><dd>You add Keycloak for sign-in and a mail server. <a href="${to('docs/deployment/')}">Deployment</a> has the Compose file, the systemd units and the settings.</dd></div>
<div><dt>Early version</dt><dd>The last release is 0.1.0, and nobody runs CoForms in production yet. <a href="${to('docs/limits/')}">What CoForms does not do</a></dd></div>
</dl>
</div></section>
</main>
<footer class="end"><div class="wide">
<p class="call">Try it with a <span class="keep">made-up</span> university</p>
<p class="acts"><a class="button first" href="${demo('approve')}">Open the demo</a><a class="button" href="${to('docs/')}">Read the docs</a></p>
<nav aria-label="Footer"><a href="${to('docs/concepts/')}">Concepts</a><a href="${to('docs/reference/')}">API reference</a><a href="${to('docs/compare/')}">Compare</a><a href="${to('docs/security/')}">Security</a><a href="${to('docs/changelog/')}">Changelog</a><a href="${REPOSITORY_URL}" rel="noopener">Source on GitHub</a><a href="${REPOSITORY_URL}/blob/main/LICENSE" rel="noopener">MIT license</a></nav>
</div></footer>`
}
