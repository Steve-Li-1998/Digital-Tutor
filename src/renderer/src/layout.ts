// How the reader arranged the window: which of the side columns are shown, and how wide the columns are.
// Not remembered: every launch starts from the default arrangement.

export interface Layout {
  /** Show the column of page thumbnails. */
  thumbs: boolean
  /** Width of the thumbnail column, in pixels. */
  thumbsWidth: number
  /** Show the column with explanations and notes. */
  ai: boolean
  /** Width of the column with explanations and notes, in pixels. */
  aiWidth: number
}

export const DEFAULT_LAYOUT: Layout = { thumbs: true, thumbsWidth: 132, ai: true, aiWidth: 480 }
export const THUMBS_RANGE = [96, 320] as const
/** The narrowest the column with explanations gets. It has no widest: it may take all the room the PDF does not need. */
export const AI_MIN_WIDTH = 340
/** The PDF always keeps at least this much width: what the row of buttons above it needs with all of them shown. */
export const MIN_VIEWER_WIDTH = 520

/**
 * How wide a page is drawn at 100%: as large as it goes with all of it in view, so it fills the room
 * either across or from top to bottom. `ratio` is the page's width divided by its height.
 */
export function fitPage(room: { width: number; height: number }, ratio: number): number {
  return Math.max(0, Math.floor(Math.min(room.width, room.height * ratio)))
}

const clamp = (value: number, [low, high]: readonly [number, number]): number => Math.min(high, Math.max(low, Math.round(value)))

/**
 * The widths the columns get in a window `total` pixels wide: what the reader chose, cut back as far as
 * needed for the PDF to keep its minimum. The explanation column gives way first, then the thumbnails.
 */
export function fitLayout(layout: Layout, total: number): { thumbsWidth: number; aiWidth: number } {
  const thumbsWidth = layout.thumbs ? clamp(layout.thumbsWidth, THUMBS_RANGE) : 0
  if (!layout.ai) return { thumbsWidth, aiWidth: 0 }
  const room = total - MIN_VIEWER_WIDTH - thumbsWidth
  const aiWidth = Math.max(AI_MIN_WIDTH, Math.min(Math.round(layout.aiWidth), room))
  return { thumbsWidth, aiWidth }
}
