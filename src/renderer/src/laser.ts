/**
 * A laser pointer on the pages: a dot that moves, with a tail behind it that fades at once, and lines it draws
 * that stay a little longer before they fade. The teacher has one and the reader has one.
 *
 * It keeps what there is to draw as short pieces of line, each with the time it was made. Whoever draws it
 * asks for its state at a moment (`at`), which also moves the dot along what it is on its way to.
 */

/** How long the tail behind the moving dot stays. */
export const TAIL_MS = 320
/** How long a drawn line stays after it was finished, and how long it then takes to fade. */
export const LINE_STAYS_MS = 900
export const LINE_FADES_MS = 700
/** How long the dot stays larger after it was pressed. */
export const PULSE_MS = 380
/** How long the teacher's dot stays where it was put, or where its line ended, before it goes by itself. */
export const DOT_STAYS_MS = 3000
/** How long it takes to go: it shrinks to nothing over the end of that time. */
export const DOT_GOES_MS = 300
/** How large the dot is while it only follows, against its size while it draws; and how much larger a press makes it. */
const RESTING = 0.5
const PULSE = 1.1
/** A dot that moves no further than this in one go is not worth a piece of its own. */
const SMALLEST = 0.0015

interface Piece {
  x1: number
  y1: number
  x2: number
  y2: number
  born: number
  /** The line it is part of. Null: only the tail of the dot. */
  line: number | null
}

interface Glide {
  fromX: number
  fromY: number
  toX: number
  toY: number
  start: number
  duration: number
  draw: boolean
}

/** What there is to draw at a moment. Places are from 0 to 1 of the page; `strength` from 0 to 1. */
export interface LaserFrame {
  page: number | null
  /** `size`: 1 is its usual size. */
  dot: { x: number; y: number; size: number } | null
  pieces: Array<{ x1: number; y1: number; x2: number; y2: number; strength: number; line: boolean }>
  /** Something is still moving or fading: it has to be drawn again. */
  live: boolean
}

export class Laser {
  private page: number | null = null
  private x = 0
  private y = 0
  private shown = false
  private pieces: Piece[] = []
  /** When each line was finished. One that is being drawn is not in here yet. */
  private readonly finished = new Map<number, number>()
  private line: number | null = null
  private lines = 0
  private glide: Glide | null = null
  private moved = 0
  private readonly watchers = new Set<() => void>()
  private pulsed = -Infinity
  /** When the dot goes by itself. Null: it stays, as while it draws a line. */
  private leaves: number | null = null

  /**
   * `small`: the dot is small as long as it draws no line, and grows for a moment when it is pressed.
   * `staysFor`: the dot goes by itself that long after it was put somewhere or its line was ended. Null: it stays.
   */
  constructor(private readonly small = false, private readonly staysFor: number | null = null) {}

  /** The dot was pressed: it is larger for a moment. */
  pulse(now: number): void {
    this.pulsed = now
    this.tell()
  }

  /** Called whenever there is something new to draw. */
  watch(watcher: () => void): () => void {
    this.watchers.add(watcher)
    return () => this.watchers.delete(watcher)
  }

  private tell(): void {
    for (const watcher of [...this.watchers]) watcher()
  }

  /** Whether a line is being drawn. */
  get drawing(): boolean {
    return this.line !== null
  }

  get onPage(): number | null {
    return this.page
  }

  /** Where the dot is on its way to, or where it is. */
  get target(): { x: number; y: number } | null {
    if (!this.shown) return null
    return this.glide ? { x: this.glide.toX, y: this.glide.toY } : { x: this.x, y: this.y }
  }

  /**
   * Moves the dot to a place of a page, over `over` milliseconds from `now`. `draw`: it leaves a line on its
   * way, as part of the line that is being drawn (one is begun if none is). On another page than it was on,
   * everything of the old page is gone, and the dot is there at once.
   */
  to(page: number, x: number, y: number, now: number, { over = 0, draw = false }: { over?: number; draw?: boolean } = {}): void {
    this.settle(now)
    if (page !== this.page || !this.shown) {
      this.clear()
      this.page = page
      this.x = x
      this.y = y
      this.shown = true
      if (draw) this.line = ++this.lines
      this.leaves = draw || this.staysFor === null ? null : now + this.staysFor
      this.tell()
      return
    }
    if (draw && this.line === null) this.line = ++this.lines
    // Counted from where it arrives. While it draws it stays: the end of its line says when it goes.
    this.leaves = this.line !== null || this.staysFor === null ? null : now + Math.max(0, over) + this.staysFor
    this.glide = { fromX: this.x, fromY: this.y, toX: x, toY: y, start: now, duration: Math.max(0, over), draw }
    this.moved = now
    this.tell()
  }

  /** Begins a line where the dot is. */
  down(): void {
    if (this.line === null) this.line = ++this.lines
    this.leaves = null
  }

  /** The line that is being drawn is finished: it fades in a while. What the dot was on its way to, it reaches first. */
  lift(now: number): void {
    if (this.line === null) return
    this.settle(now, true)
    this.finished.set(this.line, now)
    this.line = null
    if (this.staysFor !== null) this.leaves = now + this.staysFor
    this.tell()
  }

  /** Takes the dot away, and with it what it drew. */
  clear(): void {
    this.pieces = []
    this.finished.clear()
    this.line = null
    this.glide = null
    this.shown = false
    this.leaves = null
    this.page = null
    this.tell()
  }

  /** Hides the dot; what it drew fades as it would have. */
  hide(now: number): void {
    this.lift(now)
    this.settle(now, true)
    this.shown = false
    this.leaves = null
    this.tell()
  }

  /** Brings the dot to where it is at `now` on its way, leaving behind it what it leaves. */
  private settle(now: number, whole = false): void {
    const glide = this.glide
    if (!glide) return
    const share = whole || glide.duration <= 0 ? 1 : Math.min(1, Math.max(0, (now - glide.start) / glide.duration))
    const x = glide.fromX + (glide.toX - glide.fromX) * share
    const y = glide.fromY + (glide.toY - glide.fromY) * share
    if (Math.hypot(x - this.x, y - this.y) >= SMALLEST || share >= 1) {
      if (x !== this.x || y !== this.y) this.pieces.push({ x1: this.x, y1: this.y, x2: x, y2: y, born: now, line: glide.draw ? this.line : null })
      this.x = x
      this.y = y
    }
    if (share >= 1) this.glide = null
  }

  private strengthOf(piece: Piece, now: number): number {
    if (piece.line === null) return 1 - (now - piece.born) / TAIL_MS
    const ended = this.finished.get(piece.line)
    if (ended === undefined) return 1
    return 1 - (now - ended - LINE_STAYS_MS) / LINE_FADES_MS
  }

  /** What there is to draw at `now`. */
  at(now: number): LaserFrame {
    this.settle(now)
    this.pieces = this.pieces.filter((piece) => this.strengthOf(piece, now) > 0)
    for (const [line, ended] of this.finished) if (now - ended > LINE_STAYS_MS + LINE_FADES_MS) this.finished.delete(line)
    const pieces = this.pieces.map((piece) => ({ x1: piece.x1, y1: piece.y1, x2: piece.x2, y2: piece.y2, strength: Math.min(1, this.strengthOf(piece, now)), line: piece.line !== null }))
    // A line that is being drawn stays as it is: only what moves or fades asks to be drawn again.
    const fading = this.pieces.some((piece) => piece.line === null || this.finished.has(piece.line))
    const pulse = Math.max(0, 1 - (now - this.pulsed) / PULSE_MS)
    if (this.shown && this.leaves !== null && now >= this.leaves) {
      this.shown = false
      this.leaves = null
    }
    const going = this.shown && this.leaves !== null ? Math.min(1, (this.leaves - now) / DOT_GOES_MS) : 1
    const size = ((this.small && this.line === null ? RESTING : 1) + PULSE * pulse) * going
    // A dot that is to go is drawn again until it has gone.
    return { page: this.page, dot: this.shown ? { x: this.x, y: this.y, size } : null, pieces, live: this.glide !== null || fading || (this.shown && (pulse > 0 || this.leaves !== null)) }
  }
}
