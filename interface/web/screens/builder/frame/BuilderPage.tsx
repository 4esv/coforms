// The builder of one form (SCREENS.md 3.7): the header that stays, and the tab
// that the address names. The tabs read the open form with useBuilder.

import { type FocusEvent, type ReactNode, Suspense, useEffect } from 'react'
import { to } from '../../../lib/addresses.js'
import { navigate, type ScreenProps } from '../../../lib/router.js'
import { useShortcut } from '../../../lib/shortcuts.js'
import { ErrorState, TextSkeleton, useSlow } from '../../../ui/page.js'
import { BuilderProvider, useBuilder } from '../state/builder.js'
import { placeOf } from '../state/places.js'
import { controlName } from './control.js'
import css from './frame.module.css'
import { Header, HeaderSkeleton } from './Header.js'
import { Pointers } from './Pointers.js'
import { TABS, TEST } from './tabs.js'

export default function BuilderPage({ params }: ScreenProps): ReactNode {
  const slug = params.form ?? ''
  const tab = params.tab ?? 'versions'
  return (
    <BuilderProvider
      key={slug}
      slug={slug}
      waiting={<Waiting />}
      failed={(problem, again) => (
        <ErrorState problem={problem} page what="This form" onRetry={again} />
      )}
    >
      <Frame tab={tab} />
    </BuilderProvider>
  )
}

function Waiting(): ReactNode {
  const slow = useSlow(true)
  return (
    <div className={css.page} aria-busy="true">
      <HeaderSkeleton />
      {slow ? (
        <div className={css.waiting}>
          <TextSkeleton lines={8} />
        </div>
      ) : null}
    </div>
  )
}

function Frame({ tab }: { readonly tab: string }): ReactNode {
  const builder = useBuilder()
  const { slug } = builder
  const found = tab === TEST?.key ? TEST : TABS.find((entry) => entry.key === tab)
  const known = found !== undefined
  useEffect(() => {
    if (!known) navigate(to.editForm(slug, TABS[0]?.key), { replace: true })
  }, [known, slug])

  const steps = builder.model.steps
  const go = (by: -1 | 1): void => {
    const next = steps[builder.stepIndex + by]
    if (next !== undefined) builder.select(next.key)
  }
  const group = 'Form builder'
  // Shift makes it a redo; the key is the same one for the browser.
  useShortcut({ keys: 'mod+z', label: 'Undo, with Shift redo', group }, (event) =>
    event.shiftKey ? builder.redo() : builder.undo()
  )
  useShortcut({ keys: 'mod+y', label: 'Redo', group }, () => builder.redo())
  useShortcut({ keys: 'mod+s', label: 'Save now', group }, () => void builder.flush())
  useShortcut({ keys: '[', label: 'Step before', group }, () => go(-1))
  useShortcut({ keys: ']', label: 'Step after', group }, () => go(1))
  // Which control this person is in, for the others (RT-2): the words beside it.
  const { at, step, fields } = builder
  const page = tab === 'settings' ? 'flow' : undefined
  const place = page ?? placeOf(step.key, tab === 'fields' ? fields.at(-1) : undefined)
  useEffect(() => at(page), [at, page])
  const enter = (event: FocusEvent): void => {
    const control = controlName(event.target)
    at(control === undefined ? page : `${place}/${control}`)
  }
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it hears which control inside has the focus
    <div
      className={css.page}
      data-builder={slug}
      data-step-index={builder.stepIndex}
      onFocus={enter}
      onBlur={(event) => {
        if (event.relatedTarget === null) at(page)
      }}
    >
      <Header tab={found?.key ?? ''} />
      <div className={css.body}>
        <Suspense fallback={null}>{found === undefined ? null : <found.Body />}</Suspense>
      </div>
      <Pointers />
    </div>
  )
}
