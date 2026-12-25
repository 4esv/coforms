// AG-6, I8, I12: how a tool reaches CoForms, which is the public API and nothing else.

export type Method = 'GET' | 'POST' | 'PUT'
export type Answer = { readonly status: number; readonly body: unknown }

/** One call of the public API with the credential of whoever runs the tool. */
export type Call = (method: Method, path: string, body?: unknown) => Promise<Answer>

/** What every tool stands on. The clock and the ids are injected (I6). */
export type Ground = {
  readonly call: Call
  readonly clock: () => number
  readonly ids: () => string
  /** The address that people open, without a slash at the end. */
  readonly origin: string
}

/** A reason why a tool gives no result. A model reads it and corrects its call. */
export class Refusal extends Error {}

/** The API as the tools use it: a value, or a refusal that is thrown. */
export class Api {
  readonly ground: Ground
  constructor(ground: Ground) {
    this.ground = ground
  }
  async get<T>(path: string): Promise<T> {
    return (await this.ground.call('GET', path)).body as T
  }
  async changeId(_tool: string, _about: string, _requestKey: string | undefined): Promise<string> {
    return ''
  }
}

/** A UUID that follows from its parts. */
export const idFrom = (_parts: readonly string[]): string => ''

/** Refuse a `requestKey` that named another change before. */
export function sameChange(
  _asked: unknown,
  _held: unknown,
  _requestKey: string | undefined
): void {}
