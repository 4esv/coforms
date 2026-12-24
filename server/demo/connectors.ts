// SE-6, SE-7, DE-4, ADR 0023: the systems that the university tells. Each address
// ends in `.example`, which no name server ever answers, and a demo server
// calls nothing at all: a visitor sees what would go out and that it did not.

/** The connectors by name, as an administrator configures them. */
export const CONNECTORS = {
  accounting: {
    kind: 'http',
    purpose: 'Books a purchase order, opens a vendor, and knows the cost centers',
    url: 'https://accounting.example/api',
    operations: [
      { name: 'book-purchase', access: 'write', method: 'POST', path: '/purchases' },
      { name: 'create-vendor', access: 'write', method: 'POST', path: '/vendors' },
      { name: 'cost-centers', access: 'read', method: 'GET', path: '/cost-centers' },
    ],
  },
  chat: {
    kind: 'http',
    purpose: 'Tells the travel channel about an approved trip',
    url: 'https://chat.example',
    operations: [{ name: 'message', access: 'write', method: 'POST', path: '/', params: ['text'] }],
  },
} as const
