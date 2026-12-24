// The browser edition: draw a PDF that the server made. A sandboxed frame has
// no PDF viewer and cannot save a file, so this renders the pages with PDF.js.
// The page loads this script when the first PDF arrives.

// @ts-expect-error: the build answers the two fonts that the server's PDF names
import fonts from 'virtual:fonts'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
// @ts-expect-error: PDF.js ships no types for its worker
import * as handler from 'pdfjs-dist/legacy/build/pdf.worker.mjs'

/** Hands PDF.js the embedded fonts in place of a download. */
class EmbeddedFonts {
  async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    const text = (fonts as Record<string, string>)[filename]
    if (text === undefined) throw new Error(`preview: the font ${filename} is not embedded`)
    return Uint8Array.from(atob(text), (char) => char.charCodeAt(0))
  }
}

/** Draw every page into a host, at the width of the host. */
async function drawPdf(bytes: ArrayBuffer, host: HTMLElement): Promise<void> {
  const file = await getDocument({
    data: new Uint8Array(bytes),
    BinaryDataFactory: EmbeddedFonts,
    useWorkerFetch: false,
    useSystemFonts: false,
    standardFontDataUrl: 'fonts/',
  }).promise
  for (let number = 1; number <= file.numPages; number += 1) {
    const page = await file.getPage(number)
    const natural = page.getViewport({ scale: 1 })
    const scale = (host.clientWidth / natural.width) * Math.min(devicePixelRatio, 3)
    const viewport = page.getViewport({ scale })
    const canvas = document.createElement('canvas')
    canvas.width = Math.floor(viewport.width)
    canvas.height = Math.floor(viewport.height)
    canvas.setAttribute('role', 'img')
    const { items } = await page.getTextContent()
    canvas.setAttribute(
      'aria-label',
      items.map((item) => ('str' in item ? item.str : '')).join(' ')
    )
    host.append(canvas)
    await page.render({ canvas, viewport }).promise
  }
}

/** What the page calls. */
export type DrawPdf = typeof drawPdf

// PDF.js finds its worker in the page's globals and runs it there, so no second worker starts.
Object.assign(globalThis, { pdfjsWorker: handler, coformsDrawPdf: drawPdf })
