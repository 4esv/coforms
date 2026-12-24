// SE-2, A4: the page of an email, once as HTML and once as plain text with the
// same content. Outlook draws HTML with the engine of Word, so the page is made
// of tables with inline styles and a width in an attribute; what other programs
// add (dark colours, round corners) stands beside it and may be missing. The
// colours are those of the interface (interface/web/theme/coformsTheme.ts).

/** What an email shows, in the order that a reader needs it. */
export type Page = {
  readonly subject: string
  readonly organization: string | undefined
  readonly number: string | undefined
  /** What the request is about. */
  readonly title: string
  /** What happened, who did it and what is asked, in one or two sentences. */
  readonly lead: string
  readonly quote?: { readonly who: string | undefined; readonly words: string } | undefined
  readonly note?: string | undefined
  readonly rows: readonly (readonly [label: string, value: string])[]
  readonly action: { readonly label: string; readonly url: string }
  /** Why the reader gets it, after "because". */
  readonly why: string
  readonly preferences: string
}

const FONT = "Figtree,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"
const TEXT = `font-family:${FONT};font-size:14px;line-height:20px;color:#15181c`
const SMALL = `font-family:${FONT};font-size:12px;line-height:18px;color:#565d66`
const LINK = 'color:#1f56b5;text-decoration:underline'
/** A long word or address breaks, so that no table grows wider than the screen. */
const BREAK = 'word-break:break-word;overflow-wrap:anywhere'
const TABLE = 'role="presentation" border="0" cellpadding="0" cellspacing="0"'

const DARK = `
:root{color-scheme:light dark;supported-color-schemes:light dark}
@media (max-width:480px){.edge{padding-left:20px!important;padding-right:20px!important}.outer{padding:0!important}.card{border-left:0!important;border-right:0!important;border-radius:0!important}}
@media (prefers-color-scheme:dark){.page,.outer{background:#0f1113!important}.card{background:#16181b!important;border-color:#2a2e33!important}.line{border-color:#2a2e33!important}.bar{border-color:#3b4047!important}.text{color:#e8eaed!important}.soft{color:#a3aab4!important}.link{color:#8fb2f7!important}.act{background:#3a6fd8!important}}
[data-ogsc] .text{color:#e8eaed!important}[data-ogsc] .soft{color:#a3aab4!important}[data-ogsc] .link{color:#8fb2f7!important}`

/** The message as a page. Every value is escaped. */
export function htmlOf(page: Page): string {
  const { action, quote } = page
  const url = escapeHtml(action.url)
  const block = (inner: string, top = 16): string =>
    `<tr><td class="edge" style="padding:${top}px 32px 0">${inner}</td></tr>`
  const words = (text: string): string => escapeHtml(text).replace(/\r?\n/g, '<br>')
  const parts = [
    `<tr><td class="edge line" style="padding:16px 32px;border-bottom:1px solid #e3e5e9"><table ${TABLE} width="100%"><tr>`,
    `<td class="text" align="left" valign="top" style="${TEXT};font-weight:600;${BREAK}">${escapeHtml(page.organization ?? 'CoForms')}</td>`,
    page.number === undefined
      ? ''
      : `<td class="soft" align="right" valign="top" style="${TEXT};color:#565d66;white-space:nowrap;padding-left:16px">${escapeHtml(page.number)}</td>`,
    '</tr></table></td></tr>',
    block(
      `<h1 class="text" style="margin:0;font-family:${FONT};font-size:20px;line-height:28px;font-weight:600;color:#15181c;${BREAK}">${escapeHtml(page.title)}</h1>`,
      24
    ),
    block(
      `<p class="text" style="margin:0;${TEXT};font-size:16px;line-height:24px;${BREAK}">${words(page.lead)}</p>`,
      8
    ),
    quote === undefined
      ? ''
      : block(
          `<table ${TABLE} width="100%"><tr><td class="bar" style="border-left:3px solid #cfd3d9;padding:0 0 0 14px">${
            quote.who === undefined
              ? ''
              : `<p class="soft" style="margin:0 0 2px;${SMALL}">${escapeHtml(quote.who)} wrote:</p>`
          }<p class="text" style="margin:0;${TEXT};${BREAK}">${words(quote.words)}</p></td></tr></table>`
        ),
    page.note === undefined
      ? ''
      : block(`<p class="soft" style="margin:0;${SMALL}">${words(page.note)}</p>`, 8),
    page.rows.length === 0
      ? ''
      : block(
          `<table ${TABLE} width="100%">${page.rows
            .map(
              ([label, value]) =>
                `<tr><td class="soft" width="112" valign="top" style="${TEXT};color:#565d66;width:112px;padding:3px 12px 3px 0">${escapeHtml(label)}</td><td class="text" valign="top" style="${TEXT};padding:3px 0;${BREAK}">${words(value)}</td></tr>`
            )
            .join('')}</table>`,
          20
        ),
    block(
      `<table ${TABLE}><tr><td class="act" align="center" bgcolor="#1f56b5" style="background:#1f56b5;border-radius:5px;mso-padding-alt:12px 20px"><a href="${url}" style="display:inline-block;padding:12px 20px;font-family:${FONT};font-size:14px;line-height:20px;font-weight:600;color:#ffffff;text-decoration:none">${escapeHtml(action.label)}</a></td></tr></table>`,
      24
    ),
    `<tr><td class="edge" style="padding:12px 32px 24px"><p class="soft" style="margin:0;${SMALL};${BREAK}">Or open <a class="link" href="${url}" style="${LINK}">${url}</a></p></td></tr>`,
    `<tr><td class="edge line" style="padding:16px 32px 20px;border-top:1px solid #e3e5e9"><p class="soft" style="margin:0;${SMALL};${BREAK}">${escapeHtml(whyOf(page))}<br><a class="link" href="${escapeHtml(page.preferences)}" style="${LINK}">Choose which emails you get</a></p></td></tr>`,
  ].join('')
  return [
    '<!doctype html><html lang="en" xmlns="http://www.w3.org/1999/xhtml"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">',
    `<title>${escapeHtml(page.subject)}</title><style>${DARK}</style></head>`,
    '<body class="page" style="margin:0;padding:0;background:#f6f7f8">',
    // The line that an inbox shows after the subject.
    `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${escapeHtml(page.lead)}</div>`,
    `<table ${TABLE} width="100%" class="outer" bgcolor="#f6f7f8" style="background:#f6f7f8;padding:24px 0"><tr><td align="center">`,
    '<!--[if mso]><table role="presentation" width="600" border="0" cellpadding="0" cellspacing="0"><tr><td><![endif]-->',
    `<table ${TABLE} width="100%" class="card" bgcolor="#ffffff" style="max-width:600px;background:#ffffff;border:1px solid #e3e5e9;border-radius:6px;border-collapse:separate;text-align:left">${parts}</table>`,
    '<!--[if mso]></td></tr></table><![endif]-->',
    '</td></tr></table></body></html>',
  ].join('')
}

/** The same message for a program that shows no HTML. */
export function textOf(page: Page): string {
  const { quote } = page
  const width = Math.max(0, ...page.rows.map(([label]) => label.length + 1))
  return [
    page.number === undefined ? page.title : `${page.number}: ${page.title}`,
    '',
    page.lead,
    ...(quote === undefined
      ? []
      : [
          '',
          ...(quote.who === undefined ? [] : [`${quote.who} wrote:`]),
          ...quote.words.split(/\r?\n/).map((line) => `> ${line}`),
        ]),
    ...(page.note === undefined ? [] : ['', page.note]),
    ...(page.rows.length === 0 ? [] : ['']),
    ...page.rows.map(([label, value]) => `${`${label}:`.padEnd(width)} ${value}`),
    '',
    `${page.action.label}:`,
    page.action.url,
    '',
    // The mark that mail programs know as the start of a signature.
    '-- ',
    whyOf(page),
    `Choose which emails you get: ${page.preferences}`,
  ].join('\n')
}

const whyOf = ({ organization, why }: Page): string =>
  `${organization === undefined ? 'CoForms' : `CoForms of ${organization}`} sent this because ${why}.`

/** Escape one value for the HTML body. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}
