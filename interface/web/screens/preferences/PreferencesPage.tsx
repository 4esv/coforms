// The choices of a person (SCREENS.md 3.17): who they are, what tells them, how
// the product looks, and what this device keeps. Each one is saved when it is
// made and says so beside it. The server keeps the notifications; the rest is
// of this device, and the page says which.

import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'
import { Selector } from '@astryxdesign/core/Selector'
import { Switch } from '@astryxdesign/core/Switch'
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import {
  type NotificationPreference,
  type Preferences,
  readPreferences,
  writePreferences,
} from '../../../client/client.js'
import { to } from '../../lib/addresses.js'
import { type DateChoice, useDateChoice } from '../../lib/dates.js'
import { type Problem, problemOf } from '../../lib/errors.js'
import { usePref } from '../../lib/prefs.js'
import { patch, useQuery } from '../../lib/query.js'
import { navigate, type ScreenProps } from '../../lib/router.js'
import { useSession } from '../../lib/session.js'
import { useLetters } from '../../lib/shortcuts.js'
import { count, exactTime } from '../../lib/words.js'
import { type ThemeChoice, useThemeChoice } from '../../shell/AccountMenu.js'
import { Confirm } from '../../ui/dialogs.js'
import { ViewTabs } from '../../ui/filters.js'
import { InsetFrame } from '../../ui/inset.js'
import { ErrorState, Page, PageHeader, PageSection, TextSkeleton } from '../../ui/page.js'
import { None } from '../../ui/status.js'
import { usePhone } from '../../ui/table.js'
import { MyAgents } from '../agents/MyAgents.js'
import { WhenAway } from './Away.js'
import { bytes, clearChoices, type Kept, keptHere, kindWords, zones } from './preferences.js'
import css from './preferences.module.css'

const PARTS = [
  { key: 'general', label: 'General' },
  { key: 'notifications', label: 'Notifications' },
  { key: 'away', label: 'When you are away' },
  { key: 'agents', label: 'Agents' },
  { key: 'appearance', label: 'Appearance' },
  { key: 'device', label: 'This device' },
] as const

export default function PreferencesPage({ params }: ScreenProps): ReactNode {
  const part = PARTS.find((entry) => entry.key === params.part)?.key ?? 'general'
  return (
    <Page
      // A table of agents needs more room than a column of choices.
      width={part === 'agents' ? 'form' : 'text'}
      header={
        <PageHeader
          title="Preferences"
          tabs={
            <ViewTabs
              label="Preferences"
              views={PARTS}
              value={part}
              onChange={(next) => navigate(to.preferences(next === 'general' ? undefined : next))}
            />
          }
        />
      }
    >
      <div className={css.part} data-preferences={part}>
        {part === 'general' ? (
          <General />
        ) : part === 'notifications' ? (
          <NotificationChoices />
        ) : part === 'away' ? (
          <WhenAway />
        ) : part === 'agents' ? (
          <MyAgents />
        ) : part === 'appearance' ? (
          <Appearance />
        ) : (
          <Device />
        )}
      </div>
    </Page>
  )
}

/** Says "Saved" beside the control that was changed, for a moment. */
function useSaved(): readonly [string | undefined, (key: string) => void] {
  const [saved, setSaved] = useState<string | undefined>(undefined)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const say = useCallback((key: string) => {
    clearTimeout(timer.current)
    setSaved(key)
    timer.current = setTimeout(() => setSaved(undefined), 4000)
  }, [])
  useEffect(() => () => clearTimeout(timer.current), [])
  return [saved, say]
}

const Saved = ({ on }: { readonly on: boolean }): ReactNode => (
  <span className={css.saved} role="status" data-saved={on ? '' : undefined}>
    {on ? 'Saved' : ''}
  </span>
)

/** One choice: its name and what it does at the start, its control at the end. */
function Row(props: {
  readonly label: string
  readonly about?: ReactNode
  readonly saved?: boolean
  readonly children: ReactNode
}): ReactNode {
  return (
    <div className={css.row}>
      <div className={css.rowName}>
        <span>{props.label}</span>
        {props.about === undefined ? null : <span className={css.about}>{props.about}</span>}
      </div>
      <Saved on={props.saved === true} />
      <div className={css.control}>{props.children}</div>
    </div>
  )
}

/** A few choices that all show, on a phone as wide as the screen. */
function Pick<T extends string>(props: {
  readonly label: string
  readonly value: T
  readonly options: readonly { readonly value: T; readonly label: string }[]
  readonly onChange: (value: T) => void
}): ReactNode {
  const phone = usePhone()
  return (
    <SegmentedControl
      label={props.label}
      size={phone ? 'md' : 'sm'}
      layout={phone ? 'fill' : 'hug'}
      value={props.value}
      onChange={(value) => props.onChange(value as T)}
    >
      {props.options.map((option) => (
        <SegmentedControlItem key={option.value} value={option.value} label={option.label} />
      ))}
    </SegmentedControl>
  )
}

function General(): ReactNode {
  const { me, title, role } = useSession()
  const [start, setStart] = usePref('start', '/inbox')
  const [dates, setDates] = useDateChoice()
  const [saved, say] = useSaved()
  const [example] = useState(() => Date.now())
  const phone = usePhone()
  const size = phone ? 'md' : 'sm'
  const change = (key: keyof DateChoice, value: string): void => {
    setDates({ ...dates, [key]: value } as DateChoice)
    say(key)
  }
  return (
    <>
      <PageSection title="Profile" note="Managed by your sign-in provider">
        <dl className={css.profile}>
          <div>
            <dt>Name</dt>
            <dd>{me.displayName}</dd>
          </div>
          <div>
            <dt>Email</dt>
            <dd>{me.email ?? <None label="No email address" />}</dd>
          </div>
          {title === undefined ? null : (
            <div>
              <dt>Title</dt>
              <dd>{title}</dd>
            </div>
          )}
          <div>
            <dt>Role</dt>
            <dd>{role}</dd>
          </div>
        </dl>
      </PageSection>
      <PageSection title="Start and dates" note="Kept on this device">
        <div className={css.rows}>
          <Row label="Start page" about="What opens when you sign in" saved={saved === 'start'}>
            <Selector
              label="Start page"
              isLabelHidden
              size={size}
              value={start}
              data-pref="start"
              onChange={(value: string | null) => {
                if (value === null) return
                setStart(value)
                say('start')
              }}
              options={[
                { value: '/inbox', label: 'Inbox' },
                { value: '/requests', label: 'Requests' },
                { value: '/reports', label: 'Reports' },
              ]}
            />
          </Row>
          <Row
            label="Date order"
            about={`For example ${exactTime(example)}`}
            saved={saved === 'order'}
          >
            <Selector
              label="Date order"
              isLabelHidden
              size={size}
              value={dates.order}
              data-pref="order"
              onChange={(value: string | null) => value !== null && change('order', value)}
              options={[
                { value: 'browser', label: 'Same as the browser' },
                { value: 'day', label: '24 Dec 2026' },
                { value: 'month', label: 'Dec 24, 2026' },
              ]}
            />
          </Row>
          <Row label="Clock" saved={saved === 'clock'}>
            <Selector
              label="Clock"
              isLabelHidden
              size={size}
              value={dates.clock}
              data-pref="clock"
              onChange={(value: string | null) => value !== null && change('clock', value)}
              options={[
                { value: 'browser', label: 'Same as the browser' },
                { value: '24', label: '17:30' },
                { value: '12', label: '5:30 PM' },
              ]}
            />
          </Row>
          <Row
            label="Time zone"
            about="For every date and time on the pages. Reports count days in UTC."
            saved={saved === 'zone'}
          >
            <Selector
              label="Time zone"
              isLabelHidden
              hasSearch
              size={size}
              value={dates.zone}
              data-pref="zone"
              onChange={(value: string | null) => value !== null && change('zone', value)}
              options={zones()}
            />
          </Row>
        </div>
      </PageSection>
    </>
  )
}

const KEY = ['preferences'] as const

function NotificationChoices(): ReactNode {
  const read = useQuery(KEY, readPreferences)
  const [saved, say] = useSaved()
  const [refused, setRefused] = useState<{ kind: string; problem: Problem } | undefined>(undefined)
  const change = async (
    row: NotificationPreference,
    channel: 'inApp' | 'email',
    on: boolean
  ): Promise<void> => {
    setRefused(undefined)
    const back = patch<Preferences>(KEY, (held) => ({
      notifications: held.notifications.map((entry) =>
        entry.kind === row.kind ? { ...entry, [channel]: on } : entry
      ),
    }))
    try {
      const kept = await writePreferences({ notifications: [{ kind: row.kind, [channel]: on }] })
      patch<Preferences>(KEY, () => kept)
      say(row.kind)
    } catch (error: unknown) {
      back()
      setRefused({ kind: row.kind, problem: problemOf(error) })
    }
  }
  if (read.data === undefined) {
    return read.problem === undefined ? (
      <TextSkeleton lines={10} />
    ) : (
      <ErrorState
        problem={read.problem}
        what="Your notification preferences"
        onRetry={() => void read.reload()}
      />
    )
  }
  return (
    <PageSection title="Notifications" note="The same on every device">
      <InsetFrame lines>
        <table className={css.kinds}>
          <thead>
            <tr>
              <th scope="col">Notification</th>
              <th scope="col">In CoForms</th>
              <th scope="col">Email</th>
            </tr>
          </thead>
          <tbody>
            {read.data.notifications.map((row) => {
              const words = kindWords(row.kind)
              return (
                <tr key={row.kind} data-kind={row.kind}>
                  <th scope="row">
                    <span className={css.kindName}>
                      {words.label}
                      <Saved on={saved === row.kind} />
                    </span>
                    <span className={css.about}>{words.about}</span>
                    {refused?.kind === row.kind ? (
                      <span role="alert" className={css.refused}>
                        <Banner status="error" title={refused.problem.message} />
                      </span>
                    ) : null}
                  </th>
                  <td data-channel="inApp">
                    {row.required ? (
                      <span className={css.about}>Always on</span>
                    ) : !row.inAppAvailable ? (
                      <span className={css.about}>Email only</span>
                    ) : (
                      <Switch
                        label={`${words.label}, in CoForms`}
                        isLabelHidden
                        size="sm"
                        value={row.inApp}
                        onChange={(on) => void change(row, 'inApp', on)}
                      />
                    )}
                  </td>
                  <td data-channel="email">
                    {row.emailAvailable ? (
                      <Switch
                        label={`${words.label}, by email`}
                        isLabelHidden
                        size="sm"
                        value={row.email}
                        onChange={(on) => void change(row, 'email', on)}
                      />
                    ) : (
                      <span className={css.about}>Not sent</span>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </InsetFrame>
    </PageSection>
  )
}

function Appearance(): ReactNode {
  const [theme, setTheme] = useThemeChoice()
  const [density, setDensity] = usePref<'compact' | 'balanced'>('density', 'compact')
  const [letters, setLetters] = useLetters()
  const [saved, say] = useSaved()
  const phone = usePhone()
  return (
    <PageSection title="Appearance and keyboard" note="Kept on this device">
      <div className={css.rows}>
        <Row label="Theme" saved={saved === 'theme'}>
          <Pick<ThemeChoice>
            label="Theme"
            value={theme}
            options={[
              { value: 'system', label: 'System' },
              { value: 'light', label: 'Light' },
              { value: 'dark', label: 'Dark' },
            ]}
            onChange={(value) => {
              setTheme(value)
              say('theme')
            }}
          />
        </Row>
        {phone ? null : (
          <Row
            label="Row height"
            about="Compact shows more rows of a table at once"
            saved={saved === 'density'}
          >
            <Pick<'compact' | 'balanced'>
              label="Row height"
              value={density}
              options={[
                { value: 'compact', label: 'Compact' },
                { value: 'balanced', label: 'Comfortable' },
              ]}
              onChange={(value) => {
                setDensity(value)
                say('density')
              }}
            />
          </Row>
        )}
        <Row
          label="Single-letter shortcuts"
          about="J and K move in a list, A approves. Switch them off if you dictate or type by accident. Shortcuts with Ctrl or Cmd stay."
          saved={saved === 'letters'}
        >
          <Switch
            label="Single-letter shortcuts"
            isLabelHidden
            value={letters}
            data-pref="letters"
            onChange={(on) => {
              setLetters(on)
              say('letters')
            }}
          />
        </Row>
      </div>
    </PageSection>
  )
}

function Device(): ReactNode {
  const { sync } = useSession()
  const [kept, setKept] = useState<Kept | undefined>(undefined)
  const [asking, setAsking] = useState<'data' | 'choices' | undefined>(undefined)
  useEffect(() => {
    let left = false
    void keptHere(sync).then((found) => !left && setKept(found))
    return () => {
      left = true
    }
  }, [sync])
  const unsent = kept?.unsent ?? 0
  return (
    <PageSection
      title="Kept on this device"
      note="Deleted when you sign out, or after 30 minutes without use"
    >
      <div className={css.rows}>
        <Row label="Changes not sent" about="They are sent when the connection returns">
          <span className="tnum" data-unsent={unsent}>
            {kept === undefined ? '' : unsent === 0 ? 'None' : unsent.toLocaleString()}
          </span>
        </Row>
        <Row
          label="Drafts and pages for work without a connection"
          about="Drafts are encrypted, and only this browser session can read them"
        >
          <span className="tnum">
            {kept === undefined
              ? ''
              : kept.bytes === undefined
                ? count(kept.files, 'file')
                : `${count(kept.files, 'file')}, ${bytes(kept.bytes)}`}
          </span>
        </Row>
        <Row label="Clear local data" about="Drafts that were synced stay on the server">
          <Button
            label="Clear local data"
            size="sm"
            data-clear="data"
            onClick={() => setAsking('data')}
          />
        </Row>
        <Row
          label="Reset the choices of this device"
          about="Theme, dates, start page, and the columns of your tables"
        >
          <Button
            label="Reset choices"
            size="sm"
            data-clear="choices"
            onClick={() => setAsking('choices')}
          />
        </Row>
      </div>
      <Confirm
        open={asking === 'data'}
        title="Clear local data"
        description={
          unsent === 0
            ? 'Everything here is on the server, so nothing is lost. The page loads again.'
            : `${count(unsent, 'change')} that ${unsent === 1 ? 'is' : 'are'} not sent will be lost. This cannot be undone.`
        }
        actionLabel="Clear local data"
        destructive={unsent > 0}
        onAction={() => void sync.destroy().then(() => window.location.reload())}
        onClose={() => setAsking(undefined)}
      />
      <Confirm
        open={asking === 'choices'}
        title="Reset the choices of this device"
        description="Theme, dates, start page and table columns go back to how they were at first. Your notifications stay as they are."
        actionLabel="Reset choices"
        destructive={false}
        onAction={() => {
          clearChoices()
          window.location.reload()
        }}
        onClose={() => setAsking(undefined)}
      />
    </PageSection>
  )
}
