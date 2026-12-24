// Issue #106, #181, #262, FM-1, FM-3, FM-4, FM-7, I15: the form of one step in
// the DOM. It renders the sixteen controls, reads their values, marks what the
// server acknowledged and puts each refusal at the control it names. It
// validates nothing (A9).

import { RequestRefused } from '../client/client.js'
import { controlKind, type FormField, type JsonValue, type StepForm } from './form.js'
import { humanize, reasonOf } from './format.js'
import { h, type Person } from './ui.js'

/** One rendered form: the element, its readers and its rows by field key. */
export interface FormView {
  readonly form: HTMLFormElement
  readonly read: () => Record<string, JsonValue>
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
  const rows = new Map<string, HTMLElement>()
  const row = (field: FormField): HTMLElement => {
    const control = renderControl(field, readers, reads(field), people)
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
        field.required ? h('span', { class: 'required' }, ' (required)') : null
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
    read: () => {
      const values: Record<string, JsonValue> = {}
      for (const [key, read] of readers) {
        const value = read()
        if (value !== undefined) values[key] = value
      }
      return values
    },
    set: (values) => {
      for (const [key, value] of Object.entries(values)) setControls(form, key, value)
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

/** Fields the reader may not change, as answers rather than as disabled controls (FM-3). */
export function answers(
  fields: readonly FormField[],
  names: Readonly<Record<string, string>> = {}
): HTMLElement {
  return h(
    'dl',
    { class: 'answers' },
    fields.map((field) => {
      const text = answerText(field.value, names)
      return h(
        'div',
        { dataset: { fieldRow: field.key } },
        h('dt', null, field.label ?? humanize(field.key)),
        h('dd', { class: text === '' ? 'muted' : '' }, text === '' ? 'No answer' : text)
      )
    })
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
  if (error instanceof RequestRefused && error.errors.length > 0) {
    status.textContent = reasonOf(error)
    for (const failure of error.errors) {
      const host = row(failure.path) ?? form
      host.appendChild(
        h('p', { class: 'error', dataset: { errorFor: failure.path } }, failure.message)
      )
    }
    return
  }
  status.textContent = reasonOf(error)
}

function renderControl(
  field: FormField,
  readers: Map<string, () => JsonValue | undefined>,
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
      const input = document.createElement('input')
      input.type = 'email'
      input.name = field.key
      input.disabled = !field.editable
      if (typeof field.value === 'string') input.value = field.value
      keep(() => input.value)
      return input
    }
    case 'tel': {
      const input = document.createElement('input')
      input.type = 'tel'
      input.name = field.key
      input.disabled = !field.editable
      if (typeof field.value === 'string') input.value = field.value
      keep(() => input.value)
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
      if (field.control === 'money') input.step = '0.01'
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
        optionLabel.appendChild(document.createTextNode(option))
        group.appendChild(optionLabel)
        radios.push(radio)
      }
      keep(() => radios.find((radio) => radio.checked)?.value ?? null)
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
    case 'static': {
      const text = document.createElement('div')
      text.className = 'static'
      text.dataset.field = field.key
      text.textContent = field.value === undefined ? '' : String(field.value)
      return text
    }
    case 'repeating': {
      const fieldset = document.createElement('fieldset')
      fieldset.className = 'repeating'
      fieldset.dataset.field = field.key
      const rows: HTMLTextAreaElement[] = []
      const list = document.createElement('div')
      const add = document.createElement('input')
      add.type = 'button'
      add.value = 'Add row'
      add.dataset.addRow = field.key
      const addRow = (text: string): void => {
        const row = document.createElement('div')
        row.className = 'repeating-row'
        const textarea = document.createElement('textarea')
        textarea.name = field.key
        textarea.disabled = !field.editable
        textarea.value = text
        rows.push(textarea)
        const remove = document.createElement('input')
        remove.type = 'button'
        remove.value = 'Remove'
        remove.dataset.removeRow = field.key
        remove.addEventListener('click', () => {
          const index = rows.indexOf(textarea)
          if (index >= 0) rows.splice(index, 1)
          row.remove()
        })
        row.appendChild(textarea)
        row.appendChild(remove)
        list.appendChild(row)
      }
      add.addEventListener('click', () => addRow(''))
      fieldset.appendChild(list)
      fieldset.appendChild(add)
      if (Array.isArray(field.value)) {
        for (const record of field.value) addRow(JSON.stringify(record))
      }
      keep(() => {
        const records: JsonValue[] = []
        for (const row of rows) {
          const text = row.value.trim()
          if (text === '') continue
          let parsed: unknown
          try {
            parsed = JSON.parse(text)
          } catch {
            records.push(text)
            continue
          }
          // A row that is not a JSON object contributes its raw text, so the
          // server refuses it by field path (FM-4); the shell decides nothing.
          records.push(isJsonObject(parsed) ? parsed : text)
        }
        return records.length === 0 ? undefined : records
      })
      return fieldset
    }
  }
}

/** A JSON object: not null and not an array. */
function isJsonObject(value: unknown): value is Record<string, JsonValue> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
