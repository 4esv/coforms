// The browser edition has no SMTP server: a message that the worker sends goes
// to the Mail tab of the page.

export type Message = {
  readonly to?: string
  readonly subject?: string
  readonly text?: string
  readonly html?: string
}

let receive: (message: Message) => void = () => {}

/** Say where the messages go. */
export function onMessage(next: (message: Message) => void): void {
  receive = next
}

export function createTransport() {
  return {
    sendMail: async (message: Message) => receive(message),
    verify: async () => true,
    close: () => {},
  }
}
