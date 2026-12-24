// A browser hides Set-Cookie from the headers of a Response that a script
// builds. The server and the "browser" of the browser edition live in one page,
// so this Response keeps the cookies in a field that the bridge reads.

const Native = globalThis.Response

export class Response extends Native {
  readonly cookies: readonly string[]

  constructor(body?: BodyInit | null, init?: ResponseInit) {
    super(body, init)
    if (init instanceof Response) this.cookies = init.cookies
    else {
      const headers = new Headers(init?.headers)
      this.cookies = headers.getSetCookie?.() ?? [headers.get('set-cookie') ?? ''].filter(Boolean)
    }
  }
}
