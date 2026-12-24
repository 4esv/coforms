// Issue #295, DE-4: six months of the demo organization. The requests that
// people open first are written by hand (written.ts); the rest is made from a
// catalog (generate.ts).

import { generated } from './generate.js'
import type { Story } from './script.js'
import { written } from './written.js'

/** Every submission of the demo organization, for a history that ends now. */
export const storiesUntil = (now: number): readonly Story[] => [...written(now), ...generated(now)]
