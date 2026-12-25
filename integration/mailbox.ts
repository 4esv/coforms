import type { AddressInfo } from 'node:net'
import { createServer } from 'node:net'

/** A mail server that keeps what it gets, for a suite without Mailpit. */
export async function catchMail() {
  const messages: string[] = []
  const server = createServer((socket) => {
    let data: string | undefined
    let rest = ''
    socket.setEncoding('utf8')
    socket.write('220 ready\r\n')
    socket.on('data', (chunk: string) => {
      const lines = `${rest}${chunk}`.split('\r\n')
      rest = lines.pop() ?? ''
      for (const line of lines) {
        if (data === undefined) {
          if (line === 'DATA') data = ''
          socket.write(
            line === 'DATA' ? '354 go on\r\n' : line === 'QUIT' ? '221 bye\r\n' : '250 ok\r\n'
          )
        } else if (line === '.') {
          messages.push(data)
          data = undefined
          socket.write('250 kept\r\n')
        } else data += `${line}\n`
      }
    })
    socket.on('error', () => {})
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  // A long line goes on behind `=`, and a byte of UTF-8 is `=E2` (RFC 2045).
  const plain = (text: string) =>
    decodeURIComponent(
      text
        .replace(/=\n/g, '')
        .replace(/%/g, '%25')
        .replace(/=([0-9A-F]{2})/g, '%$1')
    )
  return {
    port: (server.address() as AddressInfo).port,
    texts: () => messages.map(plain),
    subjects: () =>
      messages.map((one) => /^Subject: (.*(?:\n .*)*)/m.exec(one)?.[1]?.replace(/\n /g, ' ') ?? ''),
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}
