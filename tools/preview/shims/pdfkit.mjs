// The browser build of PDFKit is a stream without `read()`, and the engine
// reads the finished document at once (engine/pdf.ts). This adds that call.
import PDFDocument, { registerStdFonts } from 'pdfkit'
import Helvetica from 'pdfkit/standard-fonts/Helvetica'
import HelveticaBold from 'pdfkit/standard-fonts/HelveticaBold'

registerStdFonts(Helvetica, HelveticaBold)

export default class extends PDFDocument {
  read() {
    return this._buffer.shift() ?? null
  }
}
