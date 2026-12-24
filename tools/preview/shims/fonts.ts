// server/fonts.ts in a page: the two fonts of Latin letters come when the first
// PDF is asked for (worker.ts). Until then, and for the letters of other scripts,
// a PDF has the fonts that every reader brings.

const held = new Map<string, Uint8Array>()

export const readFont = (name: string): Uint8Array | undefined => held.get(name)

/** Keep the fonts that the page downloaded: base64 by name. */
export function keepFonts(fonts: Readonly<Record<string, string>>): void {
  for (const [name, text] of Object.entries(fonts)) {
    held.set(
      name,
      Uint8Array.from(atob(text), (char) => char.charCodeAt(0))
    )
  }
}
