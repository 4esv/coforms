// A file of a form: a button until there is one, then a row with its name, its
// size, how far it is, and what can be done with it. A file that did not go
// through stays in the row, so nobody has to look for it again.

import { Button } from '@astryxdesign/core/Button'
import { Field as FieldShell } from '@astryxdesign/core/Field'
import { FileInput } from '@astryxdesign/core/FileInput'
import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import { Link } from '@astryxdesign/core/Link'
import { Spinner } from '@astryxdesign/core/Spinner'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import type { FormField, JsonValue } from '../../../app/form.js'
import { type Problem, problemOf } from '../../lib/errors.js'
import { useSession } from '../../lib/session.js'
import { FileIcon, TrashIcon } from '../icons.js'
import { fileOf, sizeWords, takes, useFiles } from './files.js'
import css from './form.module.css'

/** The sentence of a field whose file is kept by name only. */
const NAME_ONLY = 'Only the file name is saved.'

const refusalWords = (problem: Problem): string =>
  problem.kind === 'offline'
    ? 'A file needs a connection. Try again when you are online.'
    : problem.message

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
  const files = useFiles()
  const { limits } = useSession().session
  const [going, setGoing] = useState<
    { readonly file: File; readonly problem?: Problem } | undefined
  >(undefined)
  // A file that somebody took away meanwhile does not come back when its bytes arrive.
  const turn = useRef(0)
  const failure = useRef(false)
  const here = useRef(true)
  const tell = files?.tell
  // A field that leaves the page takes its failed file with it, so that nothing waits for it.
  useEffect(() => {
    here.current = true
    return () => {
      here.current = false
      if (failure.current) tell?.(field.key, undefined)
    }
  }, [field.key, tell])

  const send = async (file: File): Promise<void> => {
    if (files === undefined) {
      onChange(file.name)
      return
    }
    turn.current += 1
    const mine = turn.current
    setGoing({ file })
    failure.current = false
    tell?.(field.key, 'sending')
    try {
      const stored = await files.send(field.key, file)
      if (mine !== turn.current) return
      onChange(stored as unknown as JsonValue)
      tell?.(field.key, undefined)
      setGoing(undefined)
    } catch (refused: unknown) {
      if (mine !== turn.current) return
      failure.current = here.current
      tell?.(field.key, here.current ? 'failed' : undefined)
      setGoing({ file, problem: problemOf(refused) })
    }
  }
  const drop = (): void => {
    turn.current += 1
    failure.current = false
    tell?.(field.key, undefined)
    setGoing(undefined)
    onChange(undefined)
  }

  const about = files === undefined ? NAME_ONLY : limits === undefined ? undefined : takes(limits)
  const help = [props.help, about].filter(Boolean).join(' ')
  const failed = going?.problem === undefined ? undefined : refusalWords(going.problem)
  const wrong = failed ?? error
  const shared = {
    label,
    isRequired: field.required,
    isOptional: !field.required,
    ...(help === '' ? {} : { description: help }),
    ...(wrong === undefined ? {} : { status: { type: 'error' as const, message: wrong } }),
  }
  const readBy = [help === '' ? '' : `${id}-help`, wrong === undefined ? '' : `${id}-wrong`]
  const held =
    going === undefined
      ? fileOf(value)
      : { name: going.file.name, size: going.file.size, stored: false }
  if (held === undefined) {
    return (
      <FileInput
        {...shared}
        mode="input"
        value={null}
        {...(files === undefined || limits === undefined
          ? {}
          : {
              accept: [...limits.fileTypes, ...limits.fileExtensions].join(','),
              maxSize: limits.fileBytes,
            })}
        onChange={(next: File | File[] | null) => {
          const file = Array.isArray(next) ? next[0] : next
          if (file != null) void send(file)
        }}
      />
    )
  }
  const state = going === undefined ? 'held' : going.problem === undefined ? 'sending' : 'failed'
  return (
    <FieldShell
      {...shared}
      {...(wrong === undefined
        ? {}
        : { status: { type: 'error', message: wrong, messageID: `${id}-wrong` } })}
      inputID={id}
      isGroupLabel
      descriptionID={`${id}-help`}
      statusVariant="detached"
    >
      {/* biome-ignore lint/a11y/useSemanticElements: the shell draws the legend, so this is a group by role */}
      <div
        id={id}
        role="group"
        aria-label={label}
        aria-describedby={readBy.filter(Boolean).join(' ') || undefined}
        className={css.fileRow}
        data-file={field.key}
        data-file-state={state}
        data-failed={state === 'failed' ? '' : undefined}
      >
        {state === 'sending' ? (
          <Spinner size="sm" />
        ) : (
          <Icon icon={FileIcon} size="sm" color="secondary" />
        )}
        <span className={`truncate ${css.fileName}`} title={held.name}>
          {held.stored && files !== undefined ? (
            <Link href={files.url(field.key)} target="_blank" rel="noopener">
              {held.name}
            </Link>
          ) : (
            held.name
          )}
        </span>
        <span className={css.fileMeta} role="status">
          {state === 'sending'
            ? 'Uploading'
            : state === 'failed'
              ? 'Not uploaded'
              : held.size === undefined
                ? ''
                : sizeWords(held.size)}
        </span>
        {state === 'failed' && going !== undefined ? (
          <Button label="Try again" size="sm" onClick={() => void send(going.file)} />
        ) : null}
        <IconButton
          label={`Remove ${held.name}`}
          tooltip="Remove"
          variant="ghost"
          size="sm"
          icon={<Icon icon={TrashIcon} size="sm" />}
          onClick={drop}
        />
      </div>
    </FieldShell>
  )
}
