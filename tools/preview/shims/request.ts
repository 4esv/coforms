// A browser hides Cookie from the headers of a Request that a script builds.
// The server and the "browser" of the browser edition live in one page, so this
// Request keeps the headers that it was given, also when the server makes one
// out of another (the limit on a body, the number of a request in a path).

const Native = globalThis.Request

export class Request extends Native {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(input, init)
    const given = init?.headers ?? (input instanceof Native ? input.headers : undefined)
    const headers = new Headers(given)
    // What the browser adds of itself, such as the type of a text.
    for (const [name, value] of super.headers) if (!headers.has(name)) headers.set(name, value)
    Object.defineProperty(this, 'headers', { value: headers })
  }
}
