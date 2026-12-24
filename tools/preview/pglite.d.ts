// The part of PGlite that the browser edition calls. PGlite is a tool of that
// build and not a dependency of CoForms (tools/preview/build.mjs).
declare module '@electric-sql/pglite' {
  export class PGlite {
    static create(options: {
      readonly pgliteWasmModule: WebAssembly.Module
      readonly initdbWasmModule: WebAssembly.Module
      readonly fsBundle: Blob
      readonly loadDataDir?: Blob
    }): Promise<PGlite>
    dumpDataDir(compression: 'none' | 'gzip'): Promise<Blob>
  }
}
