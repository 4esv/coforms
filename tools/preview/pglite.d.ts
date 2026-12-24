// The part of PGlite that the browser edition calls. PGlite is a tool of that
// build and not a dependency of CoForms (tools/preview/build.mjs).
declare module '@electric-sql/pglite' {
  export class MemoryFS {
    protected readonly pg: PGlite
    initialSyncFs(): Promise<void>
  }
  export class PGlite {
    static readonly paths: { readonly PGDATA: string }
    static create(options: {
      readonly pgliteWasmModule: WebAssembly.Module
      readonly initdbWasmModule: WebAssembly.Module
      readonly fsBundle: Blob
      readonly fs?: MemoryFS
    }): Promise<PGlite>
    /** What Emscripten made: the build gives it a file system in memory. */
    readonly Module: { readonly FS: import('./pack.js').FileSystem }
  }
}
