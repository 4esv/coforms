// The browser edition: the page around the product. One bar, and under it the
// product with the whole window. The look is the product's own: its theme, its
// library and its words.

import { Button } from '@astryxdesign/core/Button'
import { LayerProvider } from '@astryxdesign/core/Layer'
import { useToast } from '@astryxdesign/core/Toast'
import { Theme } from '@astryxdesign/core/theme'
import { type ReactNode, StrictMode, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { coformsTheme } from '../../../interface/web/theme/built/coforms.js'
import '../../../interface/web/styles.css'
import { Bar } from './Bar.js'
import { FileViewer } from './FileViewer.js'
import { askReset, useHost } from './host.js'
import { Outbox } from './Outbox.js'
import { PaneView } from './PaneView.js'
import css from './page.module.css'
import { TaskPanel } from './TaskPanel.js'

function Workspace(): ReactNode {
  const { panes, view, ready, notice, tasks, file } = useHost()
  const toast = useToast()
  useEffect(() => {
    if (notice === undefined) return
    if (!notice.offer) {
      return toast({ body: notice.text, uniqueID: 'workspace', autoHideDuration: 7000 })
    }
    return toast({
      body: notice.text,
      uniqueID: 'workspace',
      isAutoHide: false,
      endContent: (
        <Button
          label="Get the new examples"
          variant="ghost"
          size="sm"
          onClick={() => askReset(true)}
          data-new-examples=""
        />
      ),
    })
  }, [notice, toast])
  return (
    <div className={css.page}>
      {ready ? <Bar /> : <div className={css.bar} />}
      <div
        className={css.stage}
        data-view={view}
        data-beside={ready && tasks && view === 'product' ? '' : undefined}
      >
        <div className={css.panes} inert={view !== 'product'} data-panes={panes.length}>
          {panes.map((pane) => (
            <PaneView key={pane.id} pane={pane} beside={panes.length === 2} />
          ))}
        </div>
        {view === 'outbox' ? <Outbox /> : null}
        {ready && tasks && view === 'product' ? <TaskPanel /> : null}
      </div>
      {file === undefined ? null : <FileViewer file={file} />}
    </div>
  )
}

function Page(): ReactNode {
  const { theme } = useHost()
  return (
    <Theme theme={coformsTheme} mode={theme}>
      <LayerProvider>
        <Workspace />
      </LayerProvider>
    </Theme>
  )
}

const root = document.getElementById('page')
if (root !== null) {
  createRoot(root).render(
    <StrictMode>
      <Page />
    </StrictMode>
  )
}
