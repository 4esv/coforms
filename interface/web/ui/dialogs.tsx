// A dialog that does one thing: a title that names it, its fields, the act and
// a way out. A refusal stays in it, beside what the person typed. On a phone it
// is a sheet from the bottom.

import { AlertDialog } from '@astryxdesign/core/AlertDialog'
import { Banner } from '@astryxdesign/core/Banner'
import { BottomSheet } from '@astryxdesign/core/BottomSheet'
import { Button } from '@astryxdesign/core/Button'
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog'
import { Drawer, DrawerHeader } from '@astryxdesign/core/Drawer'
import { type FormEvent, type ReactNode, useId, useState } from 'react'
import type { Problem } from '../lib/errors.js'
import css from './dialogs.module.css'
import { usePhone } from './phone.js'

export interface DialogAct {
  /** What happens, in the words of the title: "Reject request". */
  readonly label: string
  /** Answers why it did not happen, and then the dialog stays open. */
  readonly onAction: () => void | Promise<Problem | undefined>
  readonly destructive?: boolean
  readonly disabled?: boolean
}

export function ActionDialog(props: {
  readonly open: boolean
  readonly title: string
  /** What follows from it, when the title does not say so. */
  readonly description?: ReactNode
  readonly children?: ReactNode
  readonly action: DialogAct
  readonly onClose: () => void
  readonly cancelLabel?: string
  readonly onCancel?: () => void
  readonly width?: number
}): ReactNode {
  const { open, title, action, onClose } = props
  const phone = usePhone()
  const form = useId()
  const [running, setRunning] = useState(false)
  const [problem, setProblem] = useState<Problem | undefined>(undefined)
  const close = (): void => {
    setProblem(undefined)
    onClose()
  }
  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (running || action.disabled === true) return
    setRunning(true)
    setProblem(undefined)
    const refused = await action.onAction()
    setRunning(false)
    if (refused === undefined) close()
    else setProblem(refused ?? undefined)
  }
  if (!open) return null
  const body = (
    <form id={form} className={css.body} onSubmit={(event) => void submit(event)}>
      {props.description === undefined ? null : (
        <p className={css.description}>{props.description}</p>
      )}
      {props.children}
      {problem === undefined ? null : (
        <div role="alert">
          <Banner status="error" title={problem.message} />
        </div>
      )}
    </form>
  )
  const actions = (
    <div className={css.actions}>
      <Button
        label={props.cancelLabel ?? 'Cancel'}
        onClick={() => {
          props.onCancel?.()
          close()
        }}
      />
      <Button
        type="submit"
        form={form}
        label={action.label}
        variant={action.destructive === true ? 'destructive' : 'primary'}
        isLoading={running}
        isDisabled={action.disabled === true}
      />
    </div>
  )
  if (phone) {
    return (
      <BottomSheet
        isOpen
        onOpenChange={(next) => !next && close()}
        label={title}
        purpose="form"
        padding={4}
      >
        <h2 className={css.sheetTitle}>{title}</h2>
        {body}
        <div className={css.sheetEnd}>{actions}</div>
      </BottomSheet>
    )
  }
  return (
    <Dialog
      isOpen
      onOpenChange={(next) => !next && close()}
      width={props.width ?? 480}
      purpose="form"
      padding={5}
    >
      <DialogHeader title={title} onOpenChange={(next) => !next && close()} />
      {body}
      {actions}
    </Dialog>
  )
}

/** Ask before something that others see at once or that cannot be taken back. */
export function Confirm(props: {
  readonly open: boolean
  readonly title: string
  readonly description: string
  readonly actionLabel: string
  readonly onAction: () => void
  readonly onClose: () => void
  readonly destructive?: boolean
}): ReactNode {
  return (
    <AlertDialog
      isOpen={props.open}
      onOpenChange={(next) => !next && props.onClose()}
      title={props.title}
      description={props.description}
      actionLabel={props.actionLabel}
      actionVariant={props.destructive === false ? 'primary' : 'destructive'}
      onAction={() => {
        props.onAction()
        props.onClose()
      }}
    />
  )
}

/** A panel from the side for a thing of the page behind it; a sheet on a phone. */
export function SideSheet(props: {
  readonly open: boolean
  readonly title: string
  readonly onClose: () => void
  readonly children: ReactNode
  readonly width?: number
}): ReactNode {
  const phone = usePhone()
  if (!props.open) return null
  if (phone) {
    return (
      <BottomSheet
        isOpen
        onOpenChange={(next) => !next && props.onClose()}
        label={props.title}
        padding={4}
      >
        {props.children}
      </BottomSheet>
    )
  }
  return (
    <Drawer
      isOpen
      onOpenChange={(next) => !next && props.onClose()}
      label={props.title}
      width={props.width ?? 440}
      padding={5}
    >
      <div className={css.sideHead}>
        <DrawerHeader
          title={props.title}
          onOpenChange={(next: boolean) => !next && props.onClose()}
        />
      </div>
      {props.children}
    </Drawer>
  )
}
