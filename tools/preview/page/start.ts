// The browser edition: the first script. It starts the server at once, and the
// page around the devices loads beside that.

import { start } from './host.js'

// The library looks for a frame around this page, which a sandbox refuses with an error in the console.
Object.defineProperty(window, 'frameElement', { value: null, configurable: true })

void start()
void import('./Page.js')
