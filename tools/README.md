# Tools

Repository tooling and its tests. Nothing here is a public surface.

## The browser edition

`tools/preview` builds the whole of CoForms into a folder of files that runs in a
page, with nothing hosted: the server of `server/http.ts`, the worker and the
migrations on PGlite (PostgreSQL in WebAssembly), the demo directory, the demo
university and the interface of `interface/web`. The page opens the product as its
administrator. One bar above it says what this is and holds View as, a second person
beside the first on a wide window, the email outbox, six tasks to start with, the
clock and the reset.

```sh
mkdir -p /tmp/pglite && npm install --prefix /tmp/pglite @electric-sql/pglite fake-indexeddb
node tools/preview/build.mjs --pglite /tmp/pglite --out preview-site
node tools/preview/prove.mjs preview-site /tmp/pglite [folder-of-an-earlier-build]
node tools/preview/prove-page.mjs preview-site --out preview-proof
```

The folder works under any path of a static host, such as `/demo/` of a
documentation site: its files name each other by relative path. Give the build
`--base /demo/` when the host serves `/demo` without the last slash. The page needs
`script-src 'self' 'wasm-unsafe-eval'`, `img-src 'self' data: blob:`, and `worker-src`
(or `blob:` there), `style-src`, `font-src`, `connect-src` and `frame-src` of `'self'`;
nothing in it uses `eval`, an inline script or an inline style. In a frame with a
sandbox and no origin of its own the host must also answer
`access-control-allow-origin`, and the page keeps nothing.

A link to `/demo/#approve`, `/demo/#offices`, `/demo/#stand-in`, `/demo/#submit`,
`/demo/#routing` or `/demo/#late` opens a task (`tools/preview/tasks.ts`), and `/demo/#/requests?view=overdue` opens that page of
the product. The address of the page itself does not change. Its history does: Back
and Forward go through the pages of the product.

The first PDF brings its fonts, 42 KB for Latin letters; the start does not wait for them.

What a visitor does is saved in IndexedDB (`tools/preview/saved.ts`): the snapshot
once, then the 8 KB pages of the database that changed, each save in one
transaction. A newer build opens a saved workspace and runs its migrations on it. It
starts over, and says so, when a migration that already ran has another text or
when PostgreSQL has another file format. The clock of the workspace stops while the
page is closed.

The examples of a newer build come to a visitor who changed nothing. The first start of
another build asks the saved database, before any migration, whether a person wrote an
event, a draft of a form or a file since the snapshot (`changedSince`). PostgreSQL names
in each row the transaction that made it, so this also holds for a workspace that an
older build saved. Reminders, sign-ins and what somebody has read do not count, and
moving the clock on is no change by itself. Every doubt keeps the workspace. A visitor
with work in it reads once that newer examples exist, with a button that opens the
question of the reset.

The bar says when the browser gives the page no storage.

| File | Holds |
|---|---|
| `worker.ts`, `shims/` | The server in a worker. The build puts the shims in the place of the Node modules at its edges |
| `bridge.ts` | The end of a device at the server: a fetch is a `Request` to the app, a socket is a connection of the hub |
| `app.html`, `device.ts`, `frame.ts` | One device: the interface as it is, in an iframe where `fetch`, `WebSocket`, `history`, the storages, the clock, downloads and `print` belong to the page. The build binds `location`, the one global that a page cannot replace |
| `index.html`, `loading.css` | The outline of the product while it starts, before any script |
| `page/` | The page around the devices: its state in `host.ts`, its look with the theme and the components of the interface |

`prove.mjs` runs the built server under Node: two people act through the message
protocol of the page, and a new worker opens what they left. With the folder of an earlier
build it proves the update from that build, for a workspace with work in it and for one
without. `prove-page.mjs` runs the whole page in Chromium under the policy above: people
sign in, approve, submit, build and publish, read the outbox, open a PDF and a list, and
load the page again, on a desktop and a phone, in light and dark, and in a sandboxed
frame. It writes pictures and how long the first screen takes.
