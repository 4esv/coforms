// SE-6, SE-7, DE-4, ADR 0023: the systems that the museum tells. Each address
// ends in `.example`, which no name server ever answers, and a demo server
// calls nothing at all: a visitor sees what would go out and that it did not.

/** The connectors by name, as an administrator configures them. */
export const CONNECTORS = {
  accounting: {
    kind: 'http',
    purpose: 'Books an approved purchase, and knows the budget codes',
    url: 'https://accounting.example/api',
    operations: [
      { name: 'book-purchase', access: 'write', method: 'POST', path: '/purchases' },
      { name: 'budget-codes', access: 'read', method: 'GET', path: '/budget-codes' },
    ],
  },
  chat: {
    kind: 'http',
    purpose: 'Tells the travel channel about an approved trip',
    url: 'https://chat.example',
    operations: [{ name: 'message', access: 'write', method: 'POST', path: '/', params: ['text'] }],
  },
} as const
