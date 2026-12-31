// The header of the builder: the form and where it stands, who else is here,
// the way back, the preview and the publication, and the tabs.

import { Avatar } from '@astryxdesign/core/Avatar'
import { Badge } from '@astryxdesign/core/Badge'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Heading } from '@astryxdesign/core/Heading'
import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import { MoreMenu } from '@astryxdesign/core/MoreMenu'
import { Popover } from '@astryxdesign/core/Popover'
import { Skeleton } from '@astryxdesign/core/Skeleton'
import { Tab, TabList } from '@astryxdesign/core/TabList'
import { TextInput } from '@astryxdesign/core/TextInput'
import { type ReactNode, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { keyFrom } from '../../../../app/builder/edits.js'
import { givenName } from '../../../../app/format.js'
import { createFlow, writeDraft } from '../../../../client/client.js'
import { to } from '../../../lib/addresses.js'
import { type Problem, problemOf } from '../../../lib/errors.js'
import { invalidate } from '../../../lib/query.js'
import { navigate } from '../../../lib/router.js'
import { useShortcut } from '../../../lib/shortcuts.js'
import { useToast } from '../../../lib/toast.js'
import { count, shortDate } from '../../../lib/words.js'
import { ActionDialog } from '../../../ui/dialogs.js'
import { UndoIcon } from '../../../ui/icons.js'
import { ParentLink, usePageTitle } from '../../../ui/page.js'
import { useNow } from '../../../ui/status.js'
import { usePhone } from '../../../ui/table.js'
import { useBuilder } from '../state/builder.js'
import { RedoIcon } from '../state/icons.js'
import {
  changedWords,
  partsOf,
  placeName,
  placeOfConflict,
  tabOfConflict,
  whereWords,
} from '../state/places.js'
import { problemsOf, tabOfProblem } from '../state/problems.js'
import css from './frame.module.css'
import { PublishDialog, TABS, TEST } from './tabs.js'

export function Header({ tab }: { readonly tab: string }): ReactNode {
  const builder = useBuilder()
  const phone = usePhone()
  const [publishing, setPublishing] = useState(false)
  const [copying, setCopying] = useState(false)
  usePageTitle(builder.title)
  useNotices()
  const { slug, save, may, conflicts } = builder
  const open = (next: string): void => navigate(to.editForm(slug, next))
  const group = 'Form builder'
  useShortcut({ keys: 'p', label: 'Preview and test', group }, () => open('test'), {
    when: TEST !== undefined,
  })
  const amount = builder.changes?.length
  const nothingNew =
    builder.publishedVersion !== undefined && amount === 0 && save.state === 'saved'
  const blocked =
    conflicts.length > 0
      ? 'Decide the conflict first'
      : nothingNew
        ? `No changes since version ${builder.publishedVersion}`
        : undefined
  const testing = tab === 'test'
  return (
    <header className={css.header}>
      <div className={css.line}>
        <div className={css.names}>
          <ParentLink parent={{ label: 'Forms', href: to.forms() }} />
          <Heading level={1} maxLines={1}>
            {builder.title}
          </Heading>
          <span className={css.standing} data-standing="">
            {standing(builder.publishedVersion, amount)}
          </span>
        </div>
        {may.text || save.state !== 'saved' ? <SaveState tab={tab} /> : null}
        <Others />
        <div className={css.acts}>
          {may.text ? (
            <>
              <IconButton
                label="Undo"
                variant="ghost"
                size="sm"
                icon={<Icon icon={UndoIcon} size="sm" />}
                isDisabled={!builder.canUndo}
                data-undo=""
                onClick={builder.undo}
              />
              <IconButton
                label="Redo"
                variant="ghost"
                size="sm"
                icon={<Icon icon={RedoIcon} size="sm" />}
                isDisabled={!builder.canRedo}
                data-redo=""
                onClick={builder.redo}
              />
            </>
          ) : null}
          {TEST === undefined || phone ? null : (
            <Button
              label={testing ? 'Back to the builder' : 'Preview and test'}
              size="sm"
              onClick={() => open(testing ? 'fields' : 'test')}
            />
          )}
          {PublishDialog === undefined || phone || !may.publish ? null : (
            <Button
              label="Publish"
              // On the test the one thing to do is to run it.
              variant={testing ? 'secondary' : 'primary'}
              size="sm"
              isDisabled={blocked !== undefined}
              {...(blocked === undefined ? {} : { tooltip: blocked })}
              data-publish=""
              onClick={() => setPublishing(true)}
            />
          )}
          <MoreMenu
            size="sm"
            alignment="end"
            items={[
              ...(phone && TEST !== undefined
                ? [{ label: 'Preview and test', onClick: () => open('test') }]
                : []),
              ...(builder.publishedVersion === undefined
                ? []
                : [
                    { label: 'Open the form', onClick: () => navigate(to.newRequest(slug)) },
                    {
                      label: 'Copy the link to the form',
                      onClick: () => {
                        void navigator.clipboard
                          .writeText(window.location.origin + to.newRequest(slug))
                          .then(() => builder.say('Link copied'))
                      },
                    },
                    { label: 'Report', onClick: () => navigate(to.reports(slug)) },
                  ]),
              { label: 'Duplicate form', onClick: () => setCopying(true) },
              { label: 'Download definition', onClick: () => download(slug, builder.definition) },
            ]}
          />
        </div>
      </div>
      <div className={css.tabs}>
        <TabList value={tab} onChange={open} aria-label="Parts of the form" size="sm">
          {TABS.map((entry, index) => (
            <TabWithKey
              key={entry.key}
              at={index + 1}
              label={entry.label}
              go={() => open(entry.key)}
            >
              <Tab value={entry.key} label={entry.label} data-builder-tab={entry.key} />
            </TabWithKey>
          ))}
        </TabList>
        <Problems />
      </div>
      {save.state === 'refused' ? (
        <Banner status="error" container="section" title={save.reason} />
      ) : null}
      {may.text && !may.build ? (
        <Banner
          status="info"
          container="section"
          title="You can edit labels and options. Fields, steps and access need the Builder role."
        />
      ) : null}
      {may.text ? null : (
        <Banner status="info" container="section" title="You can view this form, not change it." />
      )}
      {phone && may.publish && PublishDialog !== undefined && blocked === undefined ? (
        <div className={css.phoneBar} data-phone-bar="">
          <Button
            label="Publish"
            variant="primary"
            width="100%"
            onClick={() => setPublishing(true)}
          />
        </div>
      ) : null}
      {publishing && PublishDialog !== undefined ? (
        <Suspense fallback={null}>
          <PublishDialog onClose={() => setPublishing(false)} />
        </Suspense>
      ) : null}
      <CopyForm open={copying} onClose={() => setCopying(false)} />
    </header>
  )
}

/** A tab and the number key that opens it. */
function TabWithKey(props: {
  readonly at: number
  readonly label: string
  readonly go: () => void
  readonly children: ReactNode
}): ReactNode {
  useShortcut(
    { keys: String(props.at), label: `Open ${props.label}`, group: 'Form builder' },
    props.go
  )
  return props.children
}

function standing(version: number | undefined, changes: number | undefined): string {
  if (version === undefined) return 'Not published'
  if (changes === undefined) return `Version ${version}`
  if (changes === 0) return `Version ${version}, no unpublished changes`
  return `Version ${version}, ${count(changes, 'unpublished change')}`
}

/** Where the last edit is, always in the same place and in words (A4). */
function SaveState({ tab }: { readonly tab: string }): ReactNode {
  const { slug, save, conflicts, select, model } = useBuilder()
  const now = useNow()
  const { state } = save
  const words =
    state === 'saved' && save.at !== undefined ? `Saved ${shortDate(save.at, now)}` : save.words
  const [first] = conflicts
  return (
    <span className={css.save} data-save={state} role="status">
      {state === 'conflict' || conflicts.length > 0 ? (
        <Button
          label={count(conflicts.length, 'conflict')}
          size="sm"
          variant="ghost"
          icon={<Icon icon="warning" size="sm" color="warning" />}
          onClick={() => {
            if (first === undefined) return
            const at = partsOf(placeOfConflict(model, first.path))
            if (at.step !== undefined) select(at.step, at.field === undefined ? [] : [at.field])
            const next = tabOfConflict(model, first.path, tab)
            if (next !== tab) navigate(to.editForm(slug, next))
          }}
        />
      ) : (
        <>
          {state === 'offline' || state === 'refused' ? (
            <Icon icon="warning" size="sm" color={state === 'refused' ? 'error' : 'warning'} />
          ) : null}
          {words}
        </>
      )}
    </span>
  )
}

/** The other people in the form. A press goes where a person is and stays with them. */
function Others(): ReactNode {
  const { people, following, follow, model, recent } = useBuilder()
  const [place, last] = [...recent].at(-1) ?? []
  if (people.length === 0) return null
  const followed = people.find((person) => person.id === following)
  const [only] = people
  // What somebody just did comes first, on every tab; then where the one other person is.
  const words =
    last !== undefined && place !== undefined
      ? changedWords(last, placeName(model, place))
      : followed !== undefined
        ? `Following ${followed.displayName}`
        : people.length === 1 && only?.where !== undefined
          ? `${only.displayName} is at ${whereWords(model, only.where)}`
          : ''
  return (
    <section className={css.others} data-presence="" aria-label="Also here">
      {people.slice(0, 5).map((person) => {
        const at = person.where === undefined ? '' : `, ${whereWords(model, person.where)}`
        const on = person.id === following
        return (
          <button
            key={person.id}
            type="button"
            className={css.other}
            data-person={person.id}
            data-where={person.where}
            aria-pressed={on}
            aria-label={
              on ? `Stop following ${person.displayName}` : `Follow ${person.displayName}`
            }
            onClick={() => follow(on ? undefined : person.id)}
          >
            <Avatar
              name={givenName(person.displayName)}
              alt={person.displayName}
              size={24}
              tooltip={`${person.displayName}${at}`}
            />
          </button>
        )
      })}
      {people.length > 5 ? <span className={css.quiet}>+{people.length - 5}</span> : null}
      <span className={`truncate ${css.quiet} ${css.wide}`} title={words} data-others-words="">
        {words}
      </span>
    </section>
  )
}

/** What the form still needs, each with the way to its place. */
export function Problems(): ReactNode {
  const { model, select, slug } = useBuilder()
  const [open, setOpen] = useState(false)
  const found = useMemo(() => problemsOf(model), [model])
  const errors = found.filter((entry) => entry.level === 'error').length
  if (found.length === 0) return null
  return (
    <span className={css.problems}>
      <Popover
        label="Problems"
        alignment="end"
        width={380}
        padding={0}
        isOpen={open}
        onOpenChange={setOpen}
        content={
          <ul className={css.problemList}>
            {[...found]
              .sort((one, two) => one.level.localeCompare(two.level))
              .map((entry) => (
                <li key={`${entry.place} ${entry.words}`}>
                  <button
                    type="button"
                    onClick={() => {
                      const at = partsOf(entry.place)
                      if (at.step !== undefined)
                        select(at.step, at.field === undefined ? [] : [at.field])
                      // The place shows on its own tab, whichever one is open.
                      navigate(to.editForm(slug, tabOfProblem(entry)))
                      setOpen(false)
                    }}
                  >
                    <Icon
                      icon={entry.level === 'error' ? 'error' : 'warning'}
                      size="sm"
                      color={entry.level}
                    />
                    <span>
                      <span className="sr-only">
                        {entry.level === 'error' ? 'Error: ' : 'Warning: '}
                      </span>
                      {entry.words}
                    </span>
                  </button>
                </li>
              ))}
          </ul>
        }
      >
        <Button
          label="Problems"
          size="sm"
          variant="ghost"
          data-problems={found.length}
          endContent={
            <Badge variant={errors > 0 ? 'error' : 'warning'} label={String(found.length)} />
          }
        />
      </Popover>
    </span>
  )
}

/** Say what an act did, with the way back. */
function useNotices(): void {
  const { notice, undo } = useBuilder()
  const toast = useToast()
  const back = useRef(undo)
  back.current = undo
  const shown = useRef(notice?.id ?? 0)
  useEffect(() => {
    if (notice === undefined || notice.id === shown.current) return
    shown.current = notice.id
    const hide = toast({
      body: notice.words,
      uniqueID: 'builder',
      ...(notice.undo === true
        ? {
            endContent: (
              <Button
                label="Undo"
                size="sm"
                variant="ghost"
                data-undo-last=""
                onClick={() => {
                  back.current()
                  hide()
                }}
              />
            ),
          }
        : {}),
    })
  }, [notice, toast])
}

/** A form of its own with the same fields and steps. Nobody has access to it yet. */
function CopyForm(props: { readonly open: boolean; readonly onClose: () => void }): ReactNode {
  const { title, definition } = useBuilder()
  const [name, setName] = useState('')
  const wanted = name.trim() === '' ? `Copy of ${title}` : name.trim()
  const copy = async (): Promise<Problem | undefined> => {
    try {
      const slug = keyFrom(wanted.toLowerCase(), []).replace(/[_.]+/g, '-')
      const made = await createFlow({ slug, title: wanted })
      await writeDraft({ version: made.version, definition }, made.slug)
      invalidate('forms')
      invalidate('flows')
      props.onClose()
      navigate(to.editForm(made.slug))
      return undefined
    } catch (error) {
      return problemOf(error)
    }
  }
  return (
    <ActionDialog
      open={props.open}
      title="Duplicate form"
      description="The copy has the same fields, steps and settings. Nobody can use it until you publish it."
      action={{ label: 'Duplicate form', onAction: copy }}
      onClose={props.onClose}
    >
      <TextInput
        label="Title"
        value={name}
        placeholder={`Copy of ${title}`}
        onChange={(value) => setName(value)}
      />
    </ActionDialog>
  )
}

function download(slug: string, definition: object): void {
  const file = new Blob([`${JSON.stringify(definition, null, 2)}\n`], { type: 'application/json' })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(file)
  link.download = `${slug}.json`
  link.click()
  URL.revokeObjectURL(link.href)
}

export function HeaderSkeleton(): ReactNode {
  return (
    <header className={css.header}>
      <div className={css.line}>
        <Skeleton width={260} height={20} />
      </div>
      <div className={css.tabs}>
        <Skeleton width={380} height={16} />
      </div>
    </header>
  )
}
