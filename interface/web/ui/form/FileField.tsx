// A file of a form. A file that is chosen is a row with its name and what can
// be done with it. While the API keeps only the name (FM-1), the field says so
// and promises nothing more; the content goes through one seam, `useFiles`.

import { Field as FieldShell } from '@astryxdesign/core/Field'
import { FileInput } from '@astryxdesign/core/FileInput'
import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import { type ReactNode, useId } from 'react'
import type { FormField, JsonValue } from '../../../app/form.js'
import { FileIcon, TrashIcon } from '../icons.js'
import css from './form.module.css'

/** The sentence of a field whose file is kept by name only. */
const NAME_ONLY = 'Only the file name is saved.'

export function FileField(props: {
  readonly field: FormField
  readonly label: string
  readonly help: string | undefined
  readonly value: JsonValue | undefined
  readonly onChange: (value: JsonValue | undefined) => void
  readonly error?: string | undefined
}): ReactNode {
  const { field, label, value, onChange, error } = props
  const id = useId()
  const description = props.help === undefined ? NAME_ONLY : `${props.help} ${NAME_ONLY}`
  const status = error === undefined ? {} : { status: { type: 'error' as const, message: error } }
  const shared = {
    label,
    description,
    isRequired: field.required,
    isOptional: !field.required,
    ...status,
  }
  if (typeof value === 'string' && value !== '') {
    return (
      <FieldShell {...shared} inputID={id} isGroupLabel statusVariant="detached">
        <div id={id} className={css.fileRow} data-file={field.key}>
          <Icon icon={FileIcon} size="sm" color="secondary" />
          <span className={`truncate ${css.fileName}`} title={value}>
            {value}
          </span>
          <IconButton
            label={`Remove ${value}`}
            tooltip="Remove"
            variant="ghost"
            size="sm"
            icon={<Icon icon={TrashIcon} size="sm" />}
            onClick={() => onChange(undefined)}
          />
        </div>
      </FieldShell>
    )
  }
  return (
    <FileInput
      {...shared}
      mode="input"
      value={null}
      onChange={(next: File | File[] | null) => {
        const file = Array.isArray(next) ? next[0] : next
        if (file != null) onChange(file.name)
      }}
    />
  )
}
