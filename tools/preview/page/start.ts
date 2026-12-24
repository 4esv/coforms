// The browser edition: the first script. It starts the server at once, and the
// page around the devices loads beside that.

import { start } from './host.js'

void start()
void import('./Page.js')
