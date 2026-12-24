// The browser edition: a finger that moves sideways brings the other screen.
// The page listens on the head of a screen, and each frame on its own page.

/** How far a finger goes across a device before that means the other screen. */
const SWIPE_PX = 56

/**
 * Say to which side a finger asks to go. A phone does not pass a sideways pan
 * of a frame on to the page around it, so frame.css leaves those to this
 * function. A part that scrolls sideways, such as the board, keeps its own.
 */
export function followSwipes(on: Window | HTMLElement, go: (to: 'left' | 'right') => void): void {
  let from: Touch | undefined
  const scrolls = (target: EventTarget | null): boolean => {
    for (let at = target instanceof Element ? target : null; at; at = at.parentElement) {
      if (at.matches('input[type="range"], canvas, [draggable="true"]')) return true
      // A part that takes every touch itself, such as the pad of a signature.
      if (getComputedStyle(at).touchAction === 'none') return true
      if (at.scrollWidth <= at.clientWidth || at === document.documentElement) continue
      // The stage itself slides between the screens.
      if (at.classList.contains('stage')) return false
      if (/auto|scroll/.test(getComputedStyle(at).overflowX)) return true
    }
    return false
  }
  on.addEventListener(
    'touchstart',
    (event: Event) => {
      const { touches } = event as TouchEvent
      from = touches.length === 1 && !scrolls(event.target) ? touches[0] : undefined
    },
    { passive: true }
  )
  on.addEventListener(
    'touchend',
    (event: Event) => {
      const [to] = (event as TouchEvent).changedTouches
      if (from === undefined || to === undefined) return
      const across = to.clientX - from.clientX
      const down = to.clientY - from.clientY
      from = undefined
      if (Math.abs(across) < SWIPE_PX || Math.abs(across) < 2 * Math.abs(down)) return
      if (getSelection()?.isCollapsed === false) return
      go(across < 0 ? 'right' : 'left')
    },
    { passive: true }
  )
}
