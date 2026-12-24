// Issue #224, #290, I12, A9, ADR 0009, ADR 0012: the entry of the interface.
// index.html mounts it with the injected sources; shell.ts signs in, frames
// the pages and follows the router, and pages/ holds one module per page.

export { type AppOptions, mountApp } from './shell.js'
