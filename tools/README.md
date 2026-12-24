# Tools

Repository tooling and its tests. Nothing here is a public surface.

## The browser edition

`tools/preview` builds the whole of CoForms into a folder of files that runs in a
page, with nothing hosted: the server of `server/http.ts`, the worker and the
migrations on PGlite (PostgreSQL in WebAssembly), the demo directory, the demo
organization and the interface. One or two screens show side by side, each as a
person of its own.

```sh
mkdir -p /tmp/pglite && npm install --prefix /tmp/pglite @electric-sql/pglite
node tools/preview/build.mjs --pglite /tmp/pglite --out preview-site
node tools/preview/prove.mjs preview-site <a folder with jsdom and fake-indexeddb installed>
```

The folder works under any path of a static host, such as `/demo/` of a
documentation site: its files name each other by relative path. Give the build
`--base /demo/` when the host serves `/demo` without the last slash. The page needs
`script-src 'self' 'wasm-unsafe-eval'`, and `worker-src`, `style-src`, `connect-src`
and `frame-src` of `'self'`; nothing in it uses `eval` or an inline script. A link
to `/demo/#approve`, `/demo/#build` or `/demo/#overview` opens one of the three
things to try.

What a visitor does is saved in IndexedDB (`tools/preview/saved.ts`): the snapshot
once, then the 8 KB pages of the database that changed, each save in one
transaction. A newer build opens a saved demo and runs its migrations on it. It
starts over, and says so, when a migration that already ran has another text or
when PostgreSQL has another file format. The clock of the demo stops while the page
is closed. The page says when the browser gives it no storage.

The build replaces the modules at the edges of the server with
`tools/preview/shims`; the server and the interface run as they are. `prove.mjs`
runs the built files under Node: two people build, publish, start and approve a
flow through the message protocol of the page. It is not a browser, so open the
folder in one before you publish it.
