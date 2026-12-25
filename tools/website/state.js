// #266: how the made-up university stands at one hour. The build writes the last
// hour into the page and the script asks for every hour that it plays.

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`

/** The step that has a request at this hour: `at` is -1 while the requester changes it. */
export const stayAt = (stays, hour) =>
  stays.find(([, from, to]) => from <= hour && (to < 0 || hour < to))

export function isLate({ forms }, form, [at, from], hour) {
  const due = at < 0 ? 0 : forms[form].steps[at].due
  return due > 0 && hour > from + due
}

/** What each form has open, late and closed, and one sentence about it. */
export function stateAt(data, hour) {
  const forms = data.forms.map(({ title }) => ({ title, open: 0, late: 0, closed: 0 }))
  const lateAt = new Map()
  for (const [form, stays] of data.requests) {
    if (hour < stays[0][1]) continue
    const stay = stayAt(stays, hour)
    if (stay === undefined) {
      forms[form].closed += 1
      continue
    }
    forms[form].open += 1
    if (!isLate(data, form, stay, hour)) continue
    forms[form].late += 1
    const key = `${form}:${stay[0]}`
    lateAt.set(key, (lateAt.get(key) ?? 0) + 1)
  }
  const sum = (name) => forms.reduce((all, form) => all + form[name], 0)
  const [open, late] = [sum('open'), sum('late')]
  const lateOnes = late === 0 ? 'none is' : plural(late, 'is', 'are')
  let text = `${plural(open, 'request waits', 'requests wait')} and ${lateOnes} late.`
  let slow
  const [worst, second] = [...lateAt].sort((a, b) => b[1] - a[1])
  if (worst !== undefined && worst[1] > 1 && worst[1] > (second?.[1] ?? 0)) {
    const [form, step] = worst[0].split(':').map(Number)
    slow = { form, step }
    text += ` ${worst[1]} of the late ones are at ${data.forms[form].steps[step].name}.`
  }
  return { forms, text, slow }
}
