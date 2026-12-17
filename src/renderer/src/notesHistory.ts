// What the notes were before, so that a change can be taken back: the reader's typing and the model's changes
// alike, in the order they happened. Kept in memory for as long as the PDF is open.

export interface NotesHistory {
  now: string
  past: string[]
  future: string[]
  /** The typing the last step consists of: when it began and when it last went on. Null when it was not typing. */
  typing: { since: number; last: number } | null
}

const MAX_STEPS = 200
/** Typing goes on as one step until there is a pause this long (ms), or the step has lasted the longer time. */
const PAUSE = 1000
const LONGEST = 5000

export const startHistory = (text: string): NotesHistory => ({ now: text, past: [], future: [], typing: null })

/** The notes now read `text`. `typed`: the reader is typing, which is put together into steps. */
export function changed(history: NotesHistory, text: string, typed: boolean, at: number): NotesHistory {
  if (text === history.now) return history
  const { typing } = history
  if (typed && typing && at - typing.last < PAUSE && at - typing.since < LONGEST) {
    return { ...history, now: text, future: [], typing: { ...typing, last: at } }
  }
  return { now: text, past: [...history.past, history.now].slice(-MAX_STEPS), future: [], typing: typed ? { since: at, last: at } : null }
}

export function undone(history: NotesHistory): NotesHistory {
  const before = history.past.at(-1)
  if (before === undefined) return history
  return { now: before, past: history.past.slice(0, -1), future: [...history.future, history.now], typing: null }
}

export function redone(history: NotesHistory): NotesHistory {
  const after = history.future.at(-1)
  if (after === undefined) return history
  return { now: after, past: [...history.past, history.now], future: history.future.slice(0, -1), typing: null }
}

/** Where the caret goes after a step: the end of what is different in `after`. */
export function changeEnd(before: string, after: string): number {
  let same = 0
  const most = Math.min(before.length, after.length)
  while (same < most && before[before.length - 1 - same] === after[after.length - 1 - same]) same++
  let start = 0
  while (start < most && before[start] === after[start]) start++
  return Math.max(start, after.length - same)
}
