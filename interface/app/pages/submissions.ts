// Issue #290, #292: the page of VT-7. The board of #292 replaces this file.

import type { PageContext } from '../shell.js'
import { empty, linkButton } from '../ui.js'

export async function render(ctx: PageContext): Promise<void> {
  ctx.title('Submissions')
  ctx.host.append(
    empty({
      title: 'Submissions',
      body: 'The forms you started are on Home.',
      action: linkButton({ label: 'Go to Home', href: '/', icon: 'home' }),
    })
  )
}
