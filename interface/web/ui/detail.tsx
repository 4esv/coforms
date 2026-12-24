// The page of one record: what it is at the top, the record in the middle, what
// goes with it at the side, and what the reader can do in a bar that stays in
// view. On a phone the side becomes tabs and the bar stands at the thumb.

import { LayoutPanel } from '@astryxdesign/core/Layout'
import { ResizeHandle, useResizable } from '@astryxdesign/core/Resizable'
import { type ReactNode, useLayoutEffect, useState } from 'react'
import css from './detail.module.css'

/** The width that an element has now, so a part of a page can ask its own room and not the window. */
export function useWidth(): readonly [(element: HTMLElement | null) => void, number | undefined] {
  const [element, setElement] = useState<HTMLElement | null>(null)
  const [width, setWidth] = useState<number | undefined>(undefined)
  useLayoutEffect(() => {
    if (element === null) return
    setWidth(element.clientWidth)
    const observer = new ResizeObserver(() => setWidth(element.clientWidth))
    observer.observe(element)
    return () => observer.disconnect()
  }, [element])
  return [setElement, width]
}

export function DetailLayout(props: {
  readonly header: ReactNode
  readonly banners?: ReactNode
  readonly children: ReactNode
  /** The panel at the side; the page decides what a phone shows instead. */
  readonly side?: ReactNode
  readonly sideLabel?: string
  readonly sideOpen?: boolean
  /** The bar at the end of the main column: only while the reader can act. */
  readonly bar?: ReactNode
}): ReactNode {
  const panel = useResizable({
    defaultSize: 400,
    minSize: 320,
    maxSize: 560,
    autoSaveId: 'coforms.detail',
  })
  const side = props.side !== undefined && props.sideOpen !== false
  return (
    <div className={css.page}>
      {props.header}
      <div className={css.row}>
        <div className={css.main}>
          <div className={css.scroll}>
            {props.banners}
            <div className={css.content}>{props.children}</div>
          </div>
          {props.bar}
        </div>
        {side ? (
          <>
            <ResizeHandle
              direction="horizontal"
              hasDivider
              isAlwaysVisible={false}
              resizable={panel.props}
              label={`Resize ${props.sideLabel ?? 'the panel'}`}
            />
            <LayoutPanel
              width={panel.size}
              padding={0}
              role="complementary"
              label={props.sideLabel ?? 'Details'}
            >
              {props.side}
            </LayoutPanel>
          </>
        ) : null}
      </div>
    </div>
  )
}

/** The bar of what the reader can do now. The one primary button comes last. */
export function DecisionBar(props: {
  readonly note: ReactNode
  readonly children: ReactNode
  /** Over the buttons: a comment that goes with the decision, a refusal. */
  readonly above?: ReactNode
}): ReactNode {
  return (
    <section className={css.bar} aria-label="Your decision" data-decision="">
      {props.above}
      <div className={css.barRow}>
        <div className={css.barNote}>{props.note}</div>
        <div className={css.barActions}>{props.children}</div>
      </div>
    </section>
  )
}
