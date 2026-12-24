// ADR 0025: the build of the interface. `pnpm build` writes interface/dist,
// which server/static.ts serves; `pnpm dev:web` serves the sources with fast
// reload and passes the API to a running server (COFORMS_DEV_SERVER).

import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

const server = process.env.COFORMS_DEV_SERVER ?? 'http://localhost:8080'
const passed = { target: server, changeOrigin: false, ws: true }

export default defineConfig(({ mode }) => ({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [
    {
      // The page policy refuses a style element, so these rules are in layers.css (theme/build.mjs).
      name: 'coforms:code-colours',
      transform: (code: string, id: string) =>
        /@astryxdesign\/core\/dist\/CodeBlock\/highlightStyles\.js$/.test(id.split('?')[0] ?? id)
          ? code.replace(
              'export function ensureHighlightStyles() {',
              'export function ensureHighlightStyles() {\n  return'
            )
          : undefined,
    },
  ],
  oxc: { jsx: { runtime: 'automatic' as const } },
  // The example pages of ui/ are for people who build the interface.
  define: { __DEV_PAGES__: JSON.stringify(mode !== 'production') },
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    // The page policy allows no data: font, and a file is cached better.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    target: 'es2023',
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      // 'use client' is for a server that renders; this build has none.
      onwarn: (warning, warn) => {
        if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning)
      },
      output: {
        // Two files that change only with a pinned version, beside one for each screen.
        manualChunks: (id: string) => {
          if (!id.includes('node_modules')) return undefined
          return /\/node_modules\/(?:react|react-dom|scheduler)\//.test(id) ? 'react' : 'library'
        },
      },
    },
  },
  server: {
    port: Number(process.env.PORT ?? 5173),
    proxy: {
      '/api': passed,
      '/classic': passed,
      '/app': passed,
      '/client': passed,
      '/version': passed,
    },
  },
}))
