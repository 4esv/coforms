// #266: what the documentation does in a browser: search, copy, the menu on a
// phone, and the part of the page that you read. Every page is whole without it.

const root = document.body.dataset.root
const byId = (id) => document.getElementById(id)

// Copy.
for (const block of document.querySelectorAll('.block')) {
  const button = document.createElement('button')
  button.className = 'copy'
  button.type = 'button'
  button.textContent = 'Copy'
  button.addEventListener('click', async () => {
    const text = block.querySelector('code').textContent
    // A line that a person types starts with a dollar sign, which nobody wants to paste.
    const typed = text.split('\n').filter((line) => line.startsWith('$ '))
    const copied = typed.length > 0 ? typed.map((line) => line.slice(2)).join('\n') : text
    try {
      await navigator.clipboard.writeText(copied)
      button.textContent = 'Copied'
    } catch {
      button.textContent = 'Select the text to copy it'
    }
    setTimeout(() => {
      button.textContent = 'Copy'
    }, 1600)
  })
  block.append(button)
}

// The menu.
const side = byId('pages')
const menu = byId('menu')
menu.setAttribute('role', 'button')
menu.setAttribute('aria-expanded', 'false')
const setMenu = (open) => {
  side.classList.toggle('open', open)
  menu.setAttribute('aria-expanded', String(open))
  menu.textContent = open ? 'Close' : 'Menu'
}
menu.addEventListener('click', (event) => {
  event.preventDefault()
  setMenu(!side.classList.contains('open'))
})
menu.addEventListener('keydown', (event) => {
  if (event.key === ' ') {
    event.preventDefault()
    menu.click()
  }
})

// The part that is on the screen.
const parts = new Map(
  [...document.querySelectorAll('.parts a')].map((link) => [link.hash.slice(1), link])
)
const mark = () => {
  let now
  for (const id of parts.keys()) {
    if ((byId(id)?.getBoundingClientRect().top ?? Infinity) < 140) now = id
  }
  for (const [id, link] of parts) {
    if (id === now) link.setAttribute('aria-current', 'true')
    else link.removeAttribute('aria-current')
  }
}
if (parts.size > 0) {
  addEventListener('scroll', mark, { passive: true })
  mark()
}

// Search. The list of every section loads with the first question.
const find = byId('find')
const dialog = byId('search-box')
const input = byId('search-text')
const results = byId('results')
const none = byId('none')
let sections
let at = 0

const load = async () => {
  sections ??= fetch(`${root}assets/search.json`).then((answer) => answer.json())
  return sections
}

/** How well a section answers: the words of its heading count most, then the page, then the text. */
function score(section, words) {
  const [title, heading, , text] = section
  let sum = 0
  for (const word of words) {
    const inHeading = heading.toLowerCase().indexOf(word)
    const inTitle = title.toLowerCase().indexOf(word)
    const inText = text.toLowerCase().indexOf(word)
    if (inHeading < 0 && inTitle < 0 && inText < 0) return 0
    if (inHeading >= 0) sum += inHeading === 0 ? 14 : 9
    if (inTitle >= 0) sum += inTitle === 0 ? 8 : 5
    if (inText >= 0) sum += 1
  }
  return heading === '' ? sum + 2 : sum
}

function excerpt(text, words) {
  const first = Math.max(0, text.toLowerCase().indexOf(words[0]) - 50)
  const start = first === 0 ? 0 : text.indexOf(' ', first) + 1
  return `${start > 0 ? '… ' : ''}${text.slice(start, start + 130).trim()}${text.length > start + 130 ? ' …' : ''}`
}

const links = () => [...results.querySelectorAll('a')]
function choose(next) {
  const all = links()
  at = Math.max(0, Math.min(next, all.length - 1))
  all.forEach((link, index) => {
    link.setAttribute('aria-selected', String(index === at))
  })
  all[at]?.scrollIntoView({ block: 'nearest' })
  if (all[at]) input.setAttribute('aria-activedescendant', all[at].id)
  else input.removeAttribute('aria-activedescendant')
}

async function search() {
  const words = input.value.toLowerCase().split(/\s+/).filter(Boolean)
  const all = await load().catch(() => [])
  const best = all
    .map((section) => [score(section, words), section])
    .filter(([points]) => points > 0 && words.length > 0)
    .sort(([one], [other]) => other - one)
    .slice(0, 12)
  results.replaceChildren(
    ...best.map(([, [title, heading, address, text]], index) => {
      const item = document.createElement('li')
      const link = document.createElement('a')
      link.id = `result-${index}`
      link.href = root + address
      link.setAttribute('role', 'option')
      const name = document.createElement('strong')
      name.textContent = heading || title
      link.append(name)
      if (heading !== '') {
        const page = document.createElement('span')
        page.textContent = ` in ${title}`
        link.append(page)
      }
      const line = document.createElement('p')
      line.textContent = excerpt(text, words)
      link.append(line)
      item.append(link)
      return item
    })
  )
  none.hidden = best.length > 0
  none.textContent =
    words.length === 0
      ? 'Type a word, such as reminder, grant or backup.'
      : 'Nothing has all of these words.'
  choose(0)
}

const open = () => {
  if (dialog.open) return
  setMenu(false)
  dialog.showModal()
  input.select()
  search()
}
find.hidden = false
find.addEventListener('click', open)
input.addEventListener('input', search)
input.addEventListener('keydown', (event) => {
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    choose(at + (event.key === 'ArrowDown' ? 1 : -1))
  } else if (event.key === 'Enter') {
    event.preventDefault()
    links()[at]?.click()
  }
})
dialog.addEventListener('click', (event) => {
  if (event.target === dialog || event.target.closest('a')) dialog.close()
})
addEventListener('keydown', (event) => {
  const typing = /^(input|textarea|select)$/i.test(event.target.tagName ?? '')
  if ((event.key === 'k' && (event.metaKey || event.ctrlKey)) || (event.key === '/' && !typing)) {
    event.preventDefault()
    open()
  } else if (event.key === 'Escape') {
    setMenu(false)
  }
})
