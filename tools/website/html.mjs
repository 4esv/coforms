// #266: what every part of the site generator needs to write HTML.

export function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** The address of one page of the site as another page links to it, so the site works under any path. */
export function linkTo(from, to) {
  const [path, anchor] = to.split('#')
  const depth = from.split('/').filter((part) => part !== '').length
  const up = '../'.repeat(depth)
  const address = `${up}${path}` || './'
  return anchor === undefined ? address : `${path === from ? '' : address}#${anchor}`
}

/** The mark of the product, as `interface/web/public/assets/icon.svg` draws it. */
export const MARK =
  '<svg class="mark" aria-hidden="true" viewBox="0 0 32 32" width="24" height="24"><rect width="32" height="32" rx="6" fill="#1f56b5"/><path d="M10 9.5h12M10 16h12M10 22.5h7" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/></svg>'
