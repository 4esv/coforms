// The one line that is not the product: what this is, whose eyes it shows
// through, and the tools of the evaluation.

import { Button } from '@astryxdesign/core/Button'
import {
  DropdownMenu,
  DropdownMenuDivider,
  DropdownMenuItem,
} from '@astryxdesign/core/DropdownMenu'
import { useMediaQuery } from '@astryxdesign/core/hooks'
import { Icon } from '@astryxdesign/core/Icon'
import { type ReactNode, useEffect, useState } from 'react'
import { Confirm } from '../../../interface/web/ui/dialogs.js'
import { AuditIcon, MailIcon, PanelIcon, UndoIcon } from '../../../interface/web/ui/icons.js'
import { usePhone } from '../../../interface/web/ui/table.js'
import type { Keeping } from '../worker.js'
import { AboutDialog } from './AboutDialog.js'
import {
  ABOUT,
  closeSecond,
  endHint,
  nextDay,
  openSecond,
  reset,
  type State,
  show,
  showTasks,
  useHost,
} from './host.js'
import { PersonMenu } from './PersonMenu.js'
import css from './page.module.css'

/** Where the work of the visitor is, in the words of the bar. */
export const KEPT: Readonly<Record<Keeping, string>> = {
  saving: 'Data is invented and stays in this browser',
  saved: 'Data is invented and stays in this browser',
  nowhere: 'Data is invented and is gone when this page closes',
  elsewhere: 'Open in another tab, which saves its own work',
}

/** How long the bar tells a first visitor about the tasks. */
const HINT_MS = 12_000

export function Bar(): ReactNode {
  const state = useHost()
  const { panes, view, mails, keeping, tasks, live, hint } = state
  const phone = usePhone()
  const wide = useMediaQuery('(width >= 1100px)')
  const [asking, setAsking] = useState(false)
  const [about, setAbout] = useState(false)
  const unread = mails.filter((mail) => mail.unread).length
  const two = panes.length === 2
  const [main] = panes
  useEffect(() => {
    if (!hint) return
    const timer = setTimeout(endHint, HINT_MS)
    return () => clearTimeout(timer)
  }, [hint])
  return (
    <header className={css.bar} data-workspace-bar="" data-live={live ? '' : undefined}>
      {live ? null : <i className={css.starting} aria-hidden="true" />}
      {phone ? null : (
        <p className={css.what}>
          <strong>Evaluation workspace</strong>
          <span className={css.organization}>{ABOUT.organization}</span>
          <span className={css.data} data-keeping={keeping}>
            {live ? KEPT[keeping] : 'Starting. The first page is ready to read.'}
          </span>
        </p>
      )}
      {two ? null : <PersonMenu pane={main} compact={phone} />}
      <div className={css.tools}>
        <Button
          label="Try a task"
          variant="ghost"
          size="sm"
          aria-pressed={tasks}
          onClick={() => showTasks(!tasks || view !== 'product')}
          data-tasks=""
        >
          {hint && !phone && wide ? (
            <span className={css.hint} data-hint="">
              New here?
            </span>
          ) : null}
          <span className={hint ? css.hinted : undefined}>Try a task</span>
        </Button>
        {wide ? (
          <Button
            label="Second person"
            icon={<Icon icon={PanelIcon} size="sm" />}
            variant="ghost"
            size="sm"
            tooltip={two ? 'Close the second person' : 'Show a second person beside this one'}
            aria-pressed={two}
            onClick={() => (two ? closeSecond() : void openSecond())}
            data-second=""
          />
        ) : null}
        <Button
          label={unread === 0 ? 'Email outbox' : `Email outbox, ${unread} unread`}
          isIconOnly={phone}
          icon={
            <span className={css.mailIcon} data-unread={unread === 0 ? undefined : ''}>
              <Icon icon={MailIcon} size="sm" />
            </span>
          }
          variant="ghost"
          size="sm"
          aria-pressed={view === 'outbox'}
          onClick={() => show(view === 'outbox' ? 'product' : 'outbox')}
          data-outbox=""
        >
          Email outbox
          {unread === 0 ? null : <span className={css.count}>{unread}</span>}
        </Button>
        <Tools
          state={state}
          phone={phone}
          onReset={() => setAsking(true)}
          onAbout={() => setAbout(true)}
        />
      </div>
      <Confirm
        open={asking}
        title="Reset the workspace?"
        description="Every form, request and email that you made here is removed, and the workspace starts again with its original data."
        actionLabel="Reset workspace"
        onAction={reset}
        onClose={() => setAsking(false)}
      />
      <AboutDialog open={about} onClose={() => setAbout(false)} />
    </header>
  )
}

function Tools(props: {
  readonly state: State
  readonly phone: boolean
  readonly onReset: () => void
  readonly onAbout: () => void
}): ReactNode {
  return (
    <DropdownMenu
      placement="below"
      alignment="end"
      menuWidth={280}
      button={{
        label: 'Workspace menu',
        icon: <Icon icon="moreHorizontal" size="sm" />,
        isIconOnly: true,
        variant: 'ghost',
        size: 'sm',
      }}
      hasChevron={false}
    >
      {props.phone ? (
        <div className={css.menuAbout}>
          <strong>Evaluation workspace</strong>
          <span>{ABOUT.organization}</span>
          <span>{KEPT[props.state.keeping]}</span>
        </div>
      ) : null}
      {props.phone ? <DropdownMenuDivider /> : null}
      <DropdownMenuItem
        label="Move the clock on one day"
        description="Sends the email that is due by then"
        icon={AuditIcon}
        onClick={nextDay}
      />
      <DropdownMenuItem label="About this workspace" icon="info" onClick={props.onAbout} />
      <DropdownMenuDivider />
      <DropdownMenuItem
        label="Reset workspace"
        icon={UndoIcon}
        variant="destructive"
        onClick={props.onReset}
        data-reset=""
      />
    </DropdownMenu>
  )
}
