// Issue #106, #181, #262, FM-1, FM-3, FM-4, FM-7, I15: the form of one step in
// the DOM. It renders the sixteen controls, reads their values, marks what the
// server acknowledged and puts each refusal at the control it names. It
// validates nothing (A9).

import { RequestRefused } from '../client/client.js'
import { controlKind, type FormField, type JsonValue, type StepForm } from './form.js'
import { dateValue, humanize, moneyValue, reasonOf } from './format.js'
import { type SignatureView, signature, signaturePad } from './signature.js'
import { button, h, type Person } from './ui.js'

/** One rendered form: the element, its readers and its rows by field key. */
export interface FormView {
  readonly form: HTMLFormElement
  readonly read: () => Record<string, JsonValue>
  /** The marks that sign this form (FM-8); only a submit or a completion carries them. */
  readonly marks: () => Record<string, JsonValue>
  /** Put stored values back into the controls (RT-4). */
  readonly set: (values: Readonly<Record<string, unknown>>) => void
  /** Mark one field, or every field, saved on the device or acknowledged (I15). */
  readonly mark: (key: string | undefined, state: 'saved' | 'synced') => void
  readonly row: (key: string) => HTMLElement | undefined
  /** Show a refusal: the reason on the status line, each error at its control (FM-4). */
  readonly refuse: (status: HTMLElement, error: unknown) => void
}

/** Build the form of one step; `reads` says which fields a write carries (FM-3). */
export function buildForm(
  model: StepForm,
  reads: (field: FormField) => boolean,
  people: readonly Person[] = []
): FormView {
  const readers = new Map<string, () => JsonValue | undefined>()
  const marks = new Map<string, () => JsonValue | undefined>()
  const writers = new Map<string, (value: unknown) => void>()
  const rows = new Map<string, HTMLElement>()
  const row = (field: FormField): HTMLElement => {
    const control =
      field.control === 'signature'
        ? signatureControl(field, marks, writers, reads(field), people)
        : renderControl(field, readers, writers, reads(field), people)
    const id = `input-${field.key}`
    const single = control.matches('input, select, textarea')
    if (single) control.id = id
    else control.setAttribute('aria-labelledby', `${id}-label`)
    // The page marks what the step requires, so the person knows which field a
    // refusal will name; it enforces nothing (FM-2, FM-4, A9).
    const element = h(
      'div',
      {
        class: 'field',
        dataset: { fieldRow: field.key, required: field.required ? 'true' : undefined },
      },
      h(
        'label',
        { id: `${id}-label`, attributes: { for: single ? id : undefined } },
        field.label ?? humanize(field.key),
        field.required
          ? h(
              'span',
              { class: 'required', title: 'Needs an answer' },
              h('span', { aria: { hidden: 'true' } }, ' *'),
              h('span', { class: 'sr-only' }, ' (required)')
            )
          : null
      ),
      control,
      // Empty until the field changed (I15).
      h('span', { class: 'sync', dataset: { sync: '', syncFor: field.key } })
    )
    rows.set(field.key, element)
    return element
  }
  const form = h(
    'form',
    { class: 'step-form', onSubmit: (event) => event.preventDefault() },
    model.sections.map((section) =>
      h(
        'section',
        { class: 'form-section' },
        h('h2', null, humanize(section.key)),
        section.fields.map(row)
      )
    ),
    model.fields.map(row)
  )
  return {
    form,
    row: (key) => rows.get(key),
    read: () => collect(readers),
    marks: () => collect(marks),
    set: (values) => {
      for (const [key, value] of Object.entries(values)) {
        const write = writers.get(key)
        if (write === undefined) setControls(form, key, value)
        else write(value)
      }
    },
    mark: (key, state) => {
      for (const each of key === undefined ? [...rows.values()] : [rows.get(key)]) {
        const marker = each?.querySelector<HTMLElement>('[data-sync]')
        if (marker === undefined || marker === null) continue
        marker.dataset.sync = state
        marker.textContent = state === 'saved' ? 'Saved on this device' : 'Synced'
      }
    },
    refuse: (status, error) => showRefusal(status, form, error, (path) => rows.get(path)),
  }
}

/** The answers that the readers give now; an empty one omits its key. */
function collect(
  readers: ReadonlyMap<string, () => JsonValue | undefined>
): Record<string, JsonValue> {
  const values: Record<string, JsonValue> = {}
  for (const [key, read] of readers) {
    const value = read()
    if (value !== undefined) values[key] = value
  }
  return values
}

/** A signature field (FM-8): a place to sign, or what is signed. */
function signatureControl(
  field: FormField,
  marks: Map<string, () => JsonValue | undefined>,
  writers: Map<string, (value: unknown) => void>,
  reads: boolean,
  people: readonly Person[]
): HTMLElement {
  const held = field.value as unknown as SignatureView | undefined
  const names = Object.fromEntries(people.map((person) => [person.id, person.displayName]))
  if (!reads) {
    return held === undefined ? h('p', { class: 'muted' }, 'Not signed') : signature(held, names)
  }
  const pad = signaturePad({
    field: field.key,
    ...(field.statement === undefined ? {} : { statement: field.statement }),
    ...(held === undefined ? {} : { held }),
    names,
  })
  marks.set(field.key, pad.mark)
  writers.set(field.key, pad.set)
  return pad.element
}

/**
 * Fields the reader may not change, as answers rather than as disabled
 * controls (FM-3). A short answer takes half a row, and what nobody answered
 * is one line at the end.
 */
export function answers(
  fields: readonly FormField[],
  names: Readonly<Record<string, string>> = {},
  now = 0
): HTMLElement {
  const said = fields.filter((field) => field.control !== 'static' && !isBlank(field.value))
  const blank = fields.filter((field) => field.control !== 'static' && isBlank(field.value))
  const label = (field: FormField): string => field.label ?? humanize(field.key)
  return h(
    'div',
    { class: 'answers-part' },
    said.length === 0
      ? null
      : h(
          'dl',
          { class: 'answers' },
          said.map((field) => {
            const body = answerOf(field, names, now)
            const long =
              typeof body !== 'string' ||
              body.length > 24 ||
              label(field).length > 40 ||
              field.control === 'long-text' ||
              field.control === 'file'
            return h(
              'div',
              { class: long ? 'answer-long' : '', dataset: { fieldRow: field.key } },
              h('dt', null, label(field)),
              h('dd', null, body)
            )
          })
        ),
    blank.length === 0
      ? null
      : h(
          'p',
          { class: 'small muted' },
          'Left blank: ',
          blank.flatMap((field, index) => [
            index === 0 ? null : ', ',
            h('span', { dataset: { fieldRow: field.key } }, label(field)),
          ])
        )
  )
}

const isBlank = (value: JsonValue | undefined): boolean =>
  value === undefined ||
  value === null ||
  value === '' ||
  (Array.isArray(value) && value.length === 0)

/**
 * How each control shows its stored value. A control with an answer of its
 * own, such as a signature, adds one entry here; any other shows as text.
 */
const ANSWERS: Partial<
  Record<
    FormField['control'],
    (value: JsonValue, names: Readonly<Record<string, string>>, now: number) => string | HTMLElement
  >
> = {
  money: (value) => (typeof value === 'number' ? moneyValue(value) : answerText(value)),
  number: (value) => (typeof value === 'number' ? value.toLocaleString() : answerText(value)),
  date: (value, _names, now) => dateValue(String(value), now),
  'yes-no': (value) => humanize(String(value)),
  email: (value) => h('a', { href: `mailto:${encodeURI(String(value))}` }, String(value)),
  phone: (value) => h('a', { href: `tel:${String(value).replace(/[^\d+]/g, '')}` }, String(value)),
  repeating: (value, names) => rowsTable(value, names),
  signature: (value, names) => signature(value as unknown as SignatureView, names),
}

function answerOf(
  field: FormField,
  names: Readonly<Record<string, string>>,
  now: number
): string | HTMLElement {
  const value = field.value ?? null
  return ANSWERS[field.control]?.(value, names, now) ?? answerText(value, names)
}

/** The rows of a repeating section: a table when they share their columns, else lines. */
function rowsTable(
  value: JsonValue,
  names: Readonly<Record<string, string>>
): string | HTMLElement {
  const rows = Array.isArray(value) ? value.filter(isJsonObject) : []
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))]
  if (!Array.isArray(value) || rows.length < value.length || columns.length === 0) {
    return answerText(value, names)
  }
  if (columns.length === 1) {
    const only = columns[0] ?? ''
    return h(
      'ul',
      { class: 'answer-rows' },
      rows.map((row) => h('li', null, answerText(row[only], names)))
    )
  }
  const cell = (entry: JsonValue | undefined): string =>
    typeof entry === 'number' ? entry.toLocaleString() : answerText(entry, names)
  const numeric = (column: string): string =>
    rows.every((row) => typeof row[column] === 'number') ? 'number' : ''
  return h(
    'table',
    { class: 'answer-table' },
    h(
      'thead',
      null,
      h(
        'tr',
        null,
        columns.map((column) => h('th', { class: numeric(column) }, humanize(column)))
      )
    ),
    h(
      'tbody',
      null,
      rows.map((row) =>
        h(
          'tr',
          null,
          columns.map((column) => h('td', { class: numeric(column) }, cell(row[column])))
        )
      )
    )
  )
}

/** One stored value in words. */
export function answerText(
  value: JsonValue | undefined,
  names: Readonly<Record<string, string>> = {}
): string {
  if (value === undefined || value === null) return ''
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (typeof value === 'string') return names[value] ?? value
  if (Array.isArray(value)) {
    const parts = value.map((entry) => answerText(entry as JsonValue, names))
    return parts.join(value.some((entry) => typeof entry === 'object') ? '\n' : ', ')
  }
  if (typeof value === 'object') {
    return Object.entries(value)
      .map(([key, entry]) => `${humanize(key)}: ${answerText(entry, names)}`)
      .join(', ')
  }
  return String(value)
}

function setControls(form: HTMLElement, key: string, value: unknown): void {
  const controls = form.querySelectorAll<
    HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
  >(`[name="${key}"]`)
  for (const control of controls) {
    if (control instanceof HTMLInputElement && control.type === 'checkbox') {
      control.checked = Array.isArray(value) ? value.includes(control.value) : value === true
    } else if (control instanceof HTMLInputElement && control.type === 'radio') {
      control.checked = control.value === String(value)
    } else if (!(control instanceof HTMLInputElement && control.type === 'file')) {
      if (control instanceof HTMLSelectElement && typeof value === 'string' && value !== '') {
        const known = [...control.options].some((option) => option.value === value)
        if (!known) control.append(new Option(value, value))
      }
      control.value = value === undefined || value === null ? '' : String(value)
    }
  }
}

/** Remove the errors of an earlier attempt, so a second one does not stack them. */
export function clearErrors(scope: HTMLElement): void {
  for (const node of scope.querySelectorAll('[data-error-for]')) node.remove()
}

/**
 * Show a caught error (FM-4). A refusal that names field errors puts the
 * reason on the status line and each error at the control of its path; any
 * other error keeps the plain message.
 */
export function showRefusal(
  status: HTMLElement,
  form: HTMLElement,
  error: unknown,
  row: (path: string) => HTMLElement | undefined = () => undefined
): void {
  clearErrors(form)
  delete status.dataset.calm
  if (error instanceof RequestRefused && error.errors.length > 0) {
    let text = reasonOf(error)
    let first: HTMLElement | undefined
    // An empty answer is only required: that it is no option either says nothing.
    const failures = error.errors.filter(
      (failure) =>
        failure.message === 'is required' ||
        !error.errors.some((e) => e.path === failure.path && e.message === 'is required')
    )
    for (const failure of failures) {
      const host = row(failure.path)
      const note = h('p', { class: 'error', dataset: { errorFor: failure.path } }, failure.message)
      ;(host ?? form).appendChild(note)
      first ??= host
      // The engine names the field by its key; a person knows its label.
      const label = host?.querySelector('label')?.firstChild?.textContent?.trim()
      if (label !== undefined && label !== '') {
        text = text.replace(new RegExp(`\\b${failure.path.replace(/\W/g, '\\$&')}\\b`, 'i'), label)
      }
    }
    // Several answers say what they need themselves; the line counts them.
    const wrong = new Set(failures.map((failure) => failure.path))
    status.textContent =
      wrong.size > 1 && [...wrong].every((path) => row(path) !== undefined)
        ? `${wrong.size} answers need another look`
        : text
    // The refusal is about an answer: go there.
    first?.scrollIntoView?.({ block: 'center' })
    first
      ?.querySelector<HTMLElement>('input, select, textarea, button')
      ?.focus({ preventScroll: true })
    return
  }
  status.textContent = reasonOf(error)
}

function renderControl(
  field: FormField,
  readers: Map<string, () => JsonValue | undefined>,
  /** A control that is not one named input puts a stored value back itself. */
  writers: Map<string, (value: unknown) => void>,
  readValue: boolean,
  people: readonly Person[]
): HTMLElement {
  // A completion captures only the fields the step read marks editable
  // (FM-3, FM-4), so a field the view locks registers no reader.
  const keep = (read: () => JsonValue | undefined): void => {
    if (readValue) readers.set(field.key, read)
  }
  const kind = controlKind(field.control)
  switch (kind) {
    case 'single-line': {
      const input = document.createElement('input')
      input.name = field.key
      input.disabled = !field.editable
      if (typeof field.value === 'string') input.value = field.value
      keep(() => input.value)
      return input
    }
    case 'date': {
      const input = document.createElement('input')
      input.type = 'date'
      input.name = field.key
      input.disabled = !field.editable
      if (typeof field.value === 'string') input.value = field.value
      // An empty date omits its key: the engine's validator never accepts ''.
      keep(() => (input.value === '' ? undefined : input.value))
      return input
    }
    case 'email': {
      // Blank omits the key, as for a date: '' is no address and no phone number.
      const input = document.createElement('input')
      input.type = 'email'
      input.name = field.key
      input.disabled = !field.editable
      if (typeof field.value === 'string') input.value = field.value
      keep(() => (input.value === '' ? undefined : input.value))
      return input
    }
    case 'tel': {
      const input = document.createElement('input')
      input.type = 'tel'
      input.name = field.key
      input.disabled = !field.editable
      if (typeof field.value === 'string') input.value = field.value
      keep(() => (input.value === '' ? undefined : input.value))
      return input
    }
    case 'textarea': {
      const textarea = document.createElement('textarea')
      textarea.name = field.key
      textarea.disabled = !field.editable
      if (typeof field.value === 'string') textarea.value = field.value
      keep(() => textarea.value)
      return textarea
    }
    case 'number': {
      const input = document.createElement('input')
      input.type = 'number'
      input.inputMode = 'decimal'
      if (field.control === 'money') {
        input.step = '0.01'
        input.placeholder = '0.00'
      }
      input.name = field.key
      input.disabled = !field.editable
      if (typeof field.value === 'number') input.value = String(field.value)
      // An empty number omits its key: Number('') is 0, which is a value the
      // user did not enter.
      keep(() => (input.value === '' ? undefined : Number(input.value)))
      return input
    }
    case 'select': {
      const select = document.createElement('select')
      select.name = field.key
      select.disabled = !field.editable
      // Nothing is chosen for the person: a first option that nobody picked
      // would go out as their answer.
      if (typeof field.value !== 'string') select.append(new Option('Choose', ''))
      for (const option of field.options) {
        const element = document.createElement('option')
        element.value = option
        element.textContent = option
        select.appendChild(element)
      }
      if (typeof field.value === 'string') select.value = field.value
      keep(() => (select.value === '' ? undefined : select.value))
      return select
    }
    case 'checkboxes': {
      const group = document.createElement('div')
      group.className = 'choices'
      group.setAttribute('role', 'group')
      const boxes: HTMLInputElement[] = []
      for (const option of field.options) {
        const box = document.createElement('input')
        box.type = 'checkbox'
        box.name = field.key
        box.value = option
        box.disabled = !field.editable
        if (Array.isArray(field.value) && field.value.includes(option)) box.checked = true
        const optionLabel = document.createElement('label')
        optionLabel.appendChild(box)
        optionLabel.appendChild(document.createTextNode(option))
        group.appendChild(optionLabel)
        boxes.push(box)
      }
      keep(() => boxes.filter((box) => box.checked).map((box) => box.value))
      return group
    }
    case 'radios': {
      const group = document.createElement('div')
      group.className = 'choices'
      group.setAttribute('role', 'group')
      const radios: HTMLInputElement[] = []
      // The engine accepts only 'yes' and 'no' for a yes-no control, so it
      // renders as two radios with those values (FM-1).
      const options = field.control === 'yes-no' ? ['yes', 'no'] : field.options
      for (const option of options) {
        const radio = document.createElement('input')
        radio.type = 'radio'
        radio.name = field.key
        radio.value = option
        radio.disabled = !field.editable
        if (field.value === option) radio.checked = true
        const optionLabel = document.createElement('label')
        optionLabel.appendChild(radio)
        optionLabel.appendChild(
          document.createTextNode(field.control === 'yes-no' ? humanize(option) : option)
        )
        group.appendChild(optionLabel)
        radios.push(radio)
      }
      // A rule can read a choice that nobody made yet as null; an optional one
      // omits its key, because the engine refuses null as an option.
      const none = field.required ? null : undefined
      keep(() => radios.find((radio) => radio.checked)?.value ?? none)
      return group
    }
    case 'switch': {
      const input = document.createElement('input')
      input.type = 'checkbox'
      input.name = field.key
      input.disabled = !field.editable
      input.checked = field.value === true
      keep(() => input.checked)
      return input
    }
    case 'file': {
      const input = document.createElement('input')
      input.type = 'file'
      input.name = field.key
      input.disabled = !field.editable
      // No chosen file omits its key; a chosen file contributes its name.
      keep(() => input.files?.[0]?.name)
      return input
    }
    case 'person': {
      // Where the session names the people, a person chooses one by name; the
      // value stays the immutable principal (ID-4).
      if (people.length > 0) {
        const select = document.createElement('select')
        select.name = field.key
        select.disabled = !field.editable
        const held = typeof field.value === 'string' ? field.value : ''
        select.append(new Option('Choose a person', ''))
        for (const person of people) select.append(new Option(person.displayName, person.id))
        if (held !== '' && !people.some((person) => person.id === held)) {
          select.append(new Option(held, held))
        }
        select.value = held
        keep(() => select.value)
        return select
      }
      const input = document.createElement('input')
      input.type = 'text'
      input.name = field.key
      input.disabled = !field.editable
      if (typeof field.value === 'string') input.value = field.value
      // ID-4: a person is an immutable principal. A reader who may not read
      // the directory writes the principal as text.
      keep(() => input.value)
      return input
    }
    case 'signature':
      // `signatureControl` builds it, because it is no value of the form.
      return h('div')
    case 'static': {
      const text = document.createElement('div')
      text.className = 'static'
      text.dataset.field = field.key
      text.textContent = field.value === undefined ? '' : String(field.value)
      return text
    }
    case 'repeating': {
      const { element, read, set } = repeatingRows(field)
      keep(read)
      writers.set(field.key, set)
      return element
    }
  }
}

/** The one column of a row that a person typed as plain words. */
const TEXT_COLUMN = 'text'

/**
 * The rows of a repeating section (FM-1). A row that holds named columns shows
 * one input for each, and a row added below it starts with the same columns. A
 * row of plain words is a record with one column; JSON typed into it stays the
 * record it says.
 */
function repeatingRows(field: FormField): {
  readonly element: HTMLElement
  readonly read: () => JsonValue | undefined
  readonly set: (value: unknown) => void
} {
  type Column = { readonly name: string; readonly number: boolean }
  type Entry = { readonly read: () => JsonValue | undefined; readonly columns: readonly Column[] }
  const entries: Entry[] = []
  const list = h('div')
  const addRow = (
    record: Readonly<Record<string, JsonValue>>,
    columns: readonly Column[],
    focus = false
  ): void => {
    const plain = columns.every(({ name }) => name === TEXT_COLUMN)
    let entry: Entry
    let body: HTMLElement
    if (plain) {
      const held = record[TEXT_COLUMN]
      const area = h('textarea', {
        name: field.key,
        rows: 1,
        disabled: !field.editable,
        value: held === undefined ? '' : String(held),
        aria: { label: `Row ${entries.length + 1}` },
      })
      entry = { columns: [], read: () => rowOfText(area.value) }
      body = area
    } else {
      const inputs = columns.map(({ name, number }) => {
        const value = record[name]
        const input = h('input', {
          type: 'text',
          disabled: !field.editable,
          value: value === undefined || value === null ? '' : answerText(value),
          attributes: { inputmode: number ? 'decimal' : undefined },
        })
        return { column: name, input, number }
      })
      entry = {
        columns,
        read: () => {
          if (inputs.every(({ input }) => input.value.trim() === '')) return undefined
          return Object.fromEntries(
            inputs.map(({ column, input, number }) => {
              const text = input.value.trim()
              const amount = Number(text)
              return [column, number && text !== '' && !Number.isNaN(amount) ? amount : text]
            })
          )
        },
      }
      body = h(
        'div',
        { class: 'repeating-columns' },
        inputs.map(({ column, input }) => h('label', null, humanize(column), input))
      )
    }
    entries.push(entry)
    const row = h(
      'div',
      { class: 'repeating-row' },
      body,
      button({
        label: 'Remove this row',
        icon: 'trash',
        iconOnly: true,
        kind: 'quiet',
        disabled: !field.editable,
        dataset: { removeRow: field.key },
        onClick: () => {
          entries.splice(entries.indexOf(entry), 1)
          row.remove()
          element.dispatchEvent(new Event('change', { bubbles: true }))
        },
      })
    )
    list.append(row)
    if (focus) row.querySelector<HTMLElement>('textarea, input')?.focus()
  }
  const element = h(
    'fieldset',
    { class: 'repeating', dataset: { field: field.key } },
    list,
    button({
      label: 'Add a row',
      icon: 'plus',
      disabled: !field.editable,
      dataset: { addRow: field.key },
      onClick: () => {
        addRow({}, entries.at(-1)?.columns ?? [], true)
      },
    })
  )
  const set = (value: unknown): void => {
    entries.length = 0
    list.replaceChildren()
    for (const each of (Array.isArray(value) ? value : []) as readonly JsonValue[]) {
      const record = isJsonObject(each) ? each : { [TEXT_COLUMN]: answerText(each) }
      addRow(
        record,
        Object.entries(record).map(([name, held]) => ({ name, number: typeof held === 'number' }))
      )
    }
  }
  set(field.value)
  return {
    element,
    set,
    read: () => {
      const records = entries.flatMap((entry) => {
        const record = entry.read()
        return record === undefined ? [] : [record]
      })
      return records.length === 0 ? undefined : records
    },
  }
}

/** What a row of words stores: the record its JSON says, else the words in one column. */
export function rowOfText(text: string): JsonValue | undefined {
  const words = text.trim()
  if (words === '') return undefined
  try {
    const parsed: unknown = JSON.parse(words)
    if (isJsonObject(parsed)) return parsed
  } catch {
    // Not JSON: the person wrote words.
  }
  return { [TEXT_COLUMN]: words }
}

/** A JSON object: not null and not an array. */
function isJsonObject(value: unknown): value is Record<string, JsonValue> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
