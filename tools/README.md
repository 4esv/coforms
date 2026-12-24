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
node tools/preview/prove.mjs preview-site <a folder with jsdom installed>
```

The build replaces the modules at the edges of the server with
`tools/preview/shims`; the server and the interface run as they are. `prove.mjs`
runs the built files under Node: two people build, publish, start and approve a
flow through the message protocol of the page. It is not a browser, so open the
folder in one before you publish it.
