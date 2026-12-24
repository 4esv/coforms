// ADR 0025: the interface before the rebuild stays under /classic/ until its
// last screen moved. A suite that still drives it names its pages through this
// module; the suites of the present interface use the page objects of tools/ui.

/** The address of a classic page: the start page, or one that an old link names. */
export function classicPage(origin: string, href = '/'): string {
  const url = new URL(href, origin)
  if (url.pathname === '/' || url.pathname === '/app/') url.pathname = '/classic/'
  return url.toString()
}
