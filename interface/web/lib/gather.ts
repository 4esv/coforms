// Many signs of one change become one read. A decision is two writes, and the
// server tells the page of each: without this, one press reads the request, the
// inbox and the bell five times, and the second write waits behind the first reads.

export interface Gathered {
  /** Something changed. The first call runs at once, the ones close behind it run once more, together. */
  readonly call: () => void
  /** Nothing runs until the answer is called; then what was held back runs once. */
  readonly hold: () => () => void
}

export function gather(run: () => void, quietMs: number): Gathered {
  let holds = 0
  let missed = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const quiet = (): void => {
    timer = undefined
    if (missed) call()
  }
  const call = (): void => {
    if (holds > 0 || timer !== undefined) {
      missed = true
      return
    }
    missed = false
    timer = setTimeout(quiet, quietMs)
    run()
  }
  return {
    call,
    hold: () => {
      holds += 1
      let held = true
      return () => {
        if (!held) return
        held = false
        holds -= 1
        if (holds === 0 && missed && timer === undefined) call()
      }
    },
  }
}
