// AG-6, AG-1, I8, ADR 0036: `POST /mcp`, the Model Context Protocol over HTTP.

import type { Hono } from 'hono'

export function mountMcp(
  _app: Hono,
  _options: { readonly api: Hono; readonly publicUrl: string }
): void {}
