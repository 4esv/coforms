// A file that the product made or keeps. This page cannot save one to the
// device, so it shows it: a PDF as pages, a list as a table, a picture, a text.

import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { EmptyState, TextSkeleton } from '../../../interface/web/ui/page.js'
import { usePhone } from '../../../interface/web/ui/table.js'
import type { DrawPdf } from '../pdf.js'
import { rowsOf } from '../rows.js'
import css from './file.module.css'
import { closeFile, type ShownFile } from './host.js'

const PICTURES: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
}

let drawer: Promise<DrawPdf> | undefined
/** The PDF renderer, loaded with the first PDF. */
function pdfDrawer(): Promise<DrawPdf> {
  drawer ??= new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = new URL('pdf.js', document.baseURI).href
    script.onload = () =>
      resolve((globalThis as unknown as { coformsDrawPdf: DrawPdf }).coformsDrawPdf)
    script.onerror = () => {
      drawer = undefined
      reject(new Error('The viewer did not load.'))
    }
    document.head.append(script)
  })
  return drawer
}

export function FileViewer({ file }: { readonly file: ShownFile }): ReactNode {
  const phone = usePhone()
  const kind = file.name.slice(file.name.lastIndexOf('.') + 1).toLowerCase()
  const size =
    file.bytes.byteLength < 1e6
      ? `${Math.ceil(file.bytes.byteLength / 1000)} KB`
      : `${(file.bytes.byteLength / 1e6).toFixed(1)} MB`
  return (
    <Dialog
      isOpen
      onOpenChange={(next) => !next && closeFile()}
      variant={phone ? 'fullscreen' : 'standard'}
      width="min(960px, 92vw)"
      maxHeight="92dvh"
      padding={phone ? 3 : 5}
    >
      <DialogHeader
        title={file.name}
        subtitle={`${size}. An installed CoForms downloads this file.`}
        onOpenChange={(next) => !next && closeFile()}
      />
      <div className={css.file} data-file={kind}>
        {kind === 'pdf' ? (
          <Pdf bytes={file.bytes} />
        ) : PICTURES[kind] !== undefined ? (
          <Picture bytes={file.bytes} type={PICTURES[kind]} name={file.name} />
        ) : kind === 'csv' ? (
          <Sheet bytes={file.bytes} />
        ) : /^(txt|json|md|ya?ml|xml|log)$/.test(kind) ? (
          <pre>{new TextDecoder().decode(file.bytes)}</pre>
        ) : (
          <EmptyState compact title="This workspace has no viewer for this type of file" />
        )}
      </div>
    </Dialog>
  )
}

function Pdf({ bytes }: { readonly bytes: ArrayBuffer }): ReactNode {
  const host = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<'drawing' | 'drawn' | Error>('drawing')
  useEffect(() => {
    let gone = false
    const pages = document.createElement('div')
    host.current?.replaceChildren(pages)
    pdfDrawer()
      // The renderer takes the bytes with it, and a second effect needs them again.
      .then((draw) => (gone ? undefined : draw(bytes.slice(0), pages)))
      .then(() => gone || setState('drawn'))
      .catch((error) => gone || setState(error instanceof Error ? error : new Error(String(error))))
    return () => {
      gone = true
    }
  }, [bytes])
  return (
    <>
      {state === 'drawing' ? <TextSkeleton lines={9} /> : null}
      {state instanceof Error ? (
        <EmptyState compact title="The PDF did not open" description={state.message} />
      ) : null}
      <div ref={host} className={css.pdf} data-pdf={state === 'drawn' ? '' : undefined} />
    </>
  )
}

function Picture(props: {
  readonly bytes: ArrayBuffer
  readonly type: string
  readonly name: string
}): ReactNode {
  const [address, setAddress] = useState<string | undefined>(undefined)
  useEffect(() => {
    const made = URL.createObjectURL(new Blob([props.bytes], { type: props.type }))
    setAddress(made)
    return () => URL.revokeObjectURL(made)
  }, [props.bytes, props.type])
  return address === undefined ? null : <img src={address} alt={props.name} />
}

/** More rows than this are counted and not drawn. */
const ROWS = 500

function Sheet({ bytes }: { readonly bytes: ArrayBuffer }): ReactNode {
  const [head = [], ...rows] = useMemo(() => rowsOf(new TextDecoder().decode(bytes)), [bytes])
  return (
    <>
      <table>
        <thead>
          <tr>
            {head.map((cell, at) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a column is its place
              <th key={at}>{cell}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, ROWS).map((row, line) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a row is its place
            <tr key={line}>
              {row.map((cell, at) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a column is its place
                <td key={at}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > ROWS ? <p>{rows.length - ROWS} more rows are in the file.</p> : null}
    </>
  )
}
