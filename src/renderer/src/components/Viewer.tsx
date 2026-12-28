import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent, type RefObject } from 'react'
import { isCancelled, renderTextLayer, type Pdf } from '../pdf'
import { fitPage } from '../layout'
import { copyFormulasAsSource, type QuoteItem } from '../quote'
import { usePageCanvas } from '../usePageCanvas'
import { t } from '../i18n'
import { Icon } from './Icon'
import { SelectionToolbar } from './SelectionToolbar'
import { Toasts, type Toast } from './Toasts'
import { markWhole, ReadTextLayer, TranslationLayer } from './TranslationLayer'
import { blockAt, linesOnlyRead, pageColours, pageTableLines, type BlockColours, type ReadLine } from '../translation'
import type { Box, LayoutBlock } from '../../../shared/layout'
import type { HighlightMark } from '../../../shared/lesson'
import type { Laser } from '../laser'
import type { Pen } from '../useLesson'
import { LessonFloat, LessonMarks } from './LessonMarks'

interface Props {
  pdf: Pdf
  page: number
  numPages: number
  onPage: (page: number) => void
  /** Whether a selection can be sent to the question box right now. */
  canAsk: boolean
  onQuote: (item: QuoteItem, send: boolean) => void
  /** Whether the column of page thumbnails is showing, and the button that switches it. */
  thumbsShown: boolean
  onToggleThumbs: () => void
  /** The same for the column with explanations and notes. */
  aiShown: boolean
  onToggleAi: () => void
  /** What waits for the reader in that column while it is put away, and whether to say so in a banner. */
  aiWaiting: string | null
  aiBanner: boolean
  onDismissBanner: () => void
  /** What the rest of the app has to tell: shown above the viewer's own notices. */
  toasts: Toast[]
  /** The translation of the page in view. */
  translation: PageTranslation
  onTranslate: () => void
  /** All pages at once: how many are still to translate, and how far a run through them is. */
  all: { left: number; progress: { done: number; total: number } | null }
  onTranslateAll: () => void
  onCancelTranslateAll: () => void
  onDismissTranslationError: () => void
  /** MinerU's analysis of this PDF: whether there is a token for it, and how far a running one is. */
  mineru: { hasKey: boolean; local: boolean; progress: string | null }
  onAnalyse: () => void
  onCancelAnalysis: () => void
  onOpenSettings: () => void
  /** The spoken lesson that goes on, as far as the viewer shows it. Null: none. */
  lesson: LessonOnPage | null
}

/** What a lesson shows on the pages, and what the viewer tells it. */
export interface LessonOnPage {
  /** The teacher's laser pointer and the reader's own. */
  teacher: Laser
  own: Laser
  highlight: HighlightMark | null
  /** The page the teacher is on. */
  teacherPage: number | null
  following: boolean
  onFollow: () => void
  /** The reader's mouse is their laser pointer on the pages, and what it then does there. */
  laserOn: boolean
  onLaser: (on: boolean) => void
  pen: Pen
}

export interface PageTranslation {
  /** The page's blocks of text. Null: there is no layout analysis for this PDF yet. */
  blocks: LayoutBlock[] | null
  /** Where the things lie that are left as they stand on this page: formulas without words, pictures. */
  kept: Box[]
  /** What was read of the formulas of this page and of its text without words, to be selected. */
  formulas: Array<{ box: Box; text: string }>
  /** The translation of each block by its id. Null: the page was not translated yet. */
  translated: Record<string, string> | null
  /** A request for this page's translation is under way. */
  busy: boolean
  error: string | null
}

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2]
const MIN_ZOOM = ZOOMS[0]
const MAX_ZOOM = 3
/** Above and below the page, and for the line under it; the same numbers are in styles.css (.canvas-area, .page-caption). */
const AROUND_PAGE = 2 * 20 + 12 + 18
/** Shortest time between two page turns by wheel, so one flick turns one page. */
const WHEEL_PAGE_GAP_MS = 350
/** Between the two pages shown side by side; the same number is in styles.css (.page-pair). */
const PAIR_GAP = 12

const NONE: Box[] = []
/** Whether the middle of a box lies in one of the others. */
const within = ([left, top, right, bottom]: Box, others: Box[]): boolean => {
  const x = (left + right) / 2
  const y = (top + bottom) / 2
  return others.some(([l, t, r, b]) => x >= l && x <= r && y >= t && y <= b)
}

/**
 * The page's own text, laid over its picture to be selected. Pieces under one of the `covered` parts of the
 * page (as fractions of it) are taken out: something else is written there.
 */
function usePageText(pdf: Pdf, page: number, width: number, on: boolean, covered: Box[]): RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null)
  const [laid, setLaid] = useState(0)
  useEffect(() => {
    const container = ref.current
    if (!container || !on || width <= 0) return
    let stale = false
    let layer: { cancel(): void } | null = null
    renderTextLayer(pdf, page, container, width)
      .then((rendered) => {
        layer = rendered
        if (stale) rendered.cancel()
        else setLaid((count) => count + 1)
      })
      .catch((error: unknown) => {
        if (!stale && !isCancelled(error)) console.error(error)
      })
    return () => {
      stale = true
      layer?.cancel()
      container.replaceChildren()
    }
  }, [pdf, page, width, on])
  useLayoutEffect(() => {
    const container = ref.current
    if (!container) return
    const area = container.getBoundingClientRect()
    if (area.width <= 0 || area.height <= 0) return
    for (const piece of Array.from(container.querySelectorAll<HTMLElement>('span:not(.markedContent)'))) {
      // Measured as it is laid out: a piece that was taken out before has no place to measure.
      piece.style.display = ''
      const { left, top, right, bottom } = piece.getBoundingClientRect()
      const box: Box = [(left - area.left) / area.width, (top - area.top) / area.height, (right - area.left) / area.width, (bottom - area.top) / area.height]
      if (within(box, covered)) piece.style.display = 'none'
    }
  }, [laid, covered])
  return ref
}

export function Viewer({ pdf, page, numPages, onPage, canAsk, onQuote, thumbsShown, onToggleThumbs, aiShown, onToggleAi, aiWaiting, aiBanner, onDismissBanner, toasts, translation, onTranslate, all, onTranslateAll, onCancelTranslateAll, onDismissTranslationError, mineru, onAnalyse, onCancelAnalysis, onOpenSettings, lesson }: Props) {
  // The original on the left and the translation on the right, in place of one page that shows either.
  const [side, setSide] = useState(false)
  // Whether translated pages show their translation or the original. Kept while turning pages.
  const [showTranslated, setShowTranslated] = useState(true)
  const [colours, setColours] = useState<{ pdf: Pdf; page: number; of: Record<string, BlockColours> } | null>(null)
  const areaRef = useRef<HTMLDivElement>(null)
  const [room, setRoom] = useState({ width: 0, height: 0 })
  const [shape, setShape] = useState<{ pdf: Pdf; page: number; ratio: number } | null>(null)
  const [zoom, setZoom] = useState(1)
  const [draft, setDraft] = useState(String(page))

  useEffect(() => setDraft(String(page)), [page])

  useEffect(() => {
    const el = areaRef.current
    if (!el) return
    // The height is taken from the outside: a zoomed-in page brings a horizontal scrollbar, and if that
    // took height away the page would shrink, lose the scrollbar, grow again, and so on.
    const observer = new ResizeObserver(([entry]) =>
      setRoom({ width: entry.contentRect.width, height: entry.borderBoxSize[0].blockSize - AROUND_PAGE }),
    )
    observer.observe(el, { box: 'border-box' })
    return () => observer.disconnect()
  }, [])

  // Pages of one file can differ in shape, so it is looked up for each.
  useEffect(() => {
    let stale = false
    pdf
      .getPage(page)
      .then((loaded) => {
        const { width, height } = loaded.getViewport({ scale: 1 })
        if (!stale) setShape({ pdf, page, ratio: width / height })
      })
      .catch((error: unknown) => {
        if (!stale) console.error(error)
      })
    return () => {
      stale = true
    }
  }, [pdf, page])

  // At 100% the whole page is in view. Until its shape is known the width is 0, which leaves the last page standing.
  const known = shape?.pdf === pdf && shape.page === page
  const paired = side && translation.blocks !== null
  const width = known ? Math.round(fitPage(paired ? { width: (room.width - PAIR_GAP) / 2, height: room.height } : room, shape.ratio) * zoom) : 0
  const canvasRef = usePageCanvas(pdf, page, width)
  // The same page once more, for the translation to lie on.
  const secondRef = usePageCanvas(pdf, page, width, paired)

  // Wheel: turn pages; with Ctrl held: zoom. Registered by hand because the
  // handler must be able to cancel the event, which React's onWheel cannot.
  const wheel = useRef({ page, numPages, onPage, lastTurn: 0, landAtBottom: false })
  wheel.current.page = page
  wheel.current.numPages = numPages
  wheel.current.onPage = onPage
  useEffect(() => {
    const area = areaRef.current
    if (!area) return
    const onWheel = (event: WheelEvent): void => {
      if (event.ctrlKey) {
        event.preventDefault()
        // One wheel notch is about 16%; a trackpad pinch sends many small steps and zooms smoothly.
        setZoom((z) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number((z * Math.exp(-event.deltaY * 0.0015)).toFixed(3)))))
        return
      }
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY) || event.deltaY === 0) return
      // A zoomed-in page scrolls first; the page turns only at its top or bottom edge.
      const atTop = area.scrollTop <= 0
      const atBottom = area.scrollTop + area.clientHeight >= area.scrollHeight - 1
      const direction = event.deltaY > 0 ? 1 : -1
      if ((direction > 0 && !atBottom) || (direction < 0 && !atTop)) return
      const state = wheel.current
      const target = state.page + direction
      if (target < 1 || target > state.numPages) return
      event.preventDefault()
      const now = Date.now()
      if (now - state.lastTurn < WHEEL_PAGE_GAP_MS) return
      state.lastTurn = now
      state.landAtBottom = direction < 0
      state.onPage(target)
    }
    area.addEventListener('wheel', onWheel, { passive: false })
    return () => area.removeEventListener('wheel', onWheel)
  }, [])

  // Ctrl+0 with the pointer over the page puts the page back to 100%. It listens before the column of
  // explanations does and marks the key as used, so that only one of the two goes back.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || event.key !== '0') return
      if (!areaRef.current?.matches(':hover')) return
      event.preventDefault()
      setZoom(1)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  // What is read from a picture is marked whole. Before anything else looks at what was marked: the pointer
  // let go, or a key that moves the end of it.
  useEffect(() => {
    document.addEventListener('pointerup', markWhole, true)
    document.addEventListener('keyup', markWhole, true)
    return () => {
      document.removeEventListener('pointerup', markWhole, true)
      document.removeEventListener('keyup', markWhole, true)
    }
  }, [])

  // Arriving from the next page lands at the bottom of the previous one, as if the pages were continuous.
  useEffect(() => {
    const area = areaRef.current
    if (!area) return
    area.scrollTop = wheel.current.landAtBottom ? area.scrollHeight : 0
    wheel.current.landAtBottom = false
  }, [page])

  // What a page with a translation needs before it is laid over: the colours its text is written in.
  const { blocks, translated, kept, formulas } = translation
  // Where the translation lies on its page. The original's text under it is out of sight there, and must not be
  // selected along with what stands beside it.
  const covered = useMemo(() => (blocks && translated ? blocks.filter((block) => translated[block.id]).map((block) => block.box) : []), [blocks, translated])

  // Selectable text on top of the page image, and on the page the translation lies on: what was left
  // untranslated there is the original, and can be selected like it.
  const textRef = usePageText(pdf, page, width, true, NONE)
  const secondTextRef = usePageText(pdf, page, width, paired, covered)
  const nothing = blocks !== null && (blocks.length === 0 || (translated !== null && Object.keys(translated).length === 0))
  const has = blocks !== null && translated !== null && !nothing
  useEffect(() => {
    if (!has || !blocks) return
    let stale = false
    pageColours(pdf, page, blocks)
      .then((of) => {
        if (!stale) setColours({ pdf, page, of })
      })
      .catch((error: unknown) => {
        if (!stale) console.error(error)
      })
    return () => {
      stale = true
    }
  }, [pdf, page, has, blocks])
  const coloured = colours?.pdf === pdf && colours.page === page ? colours.of : null

  // Where the analysis read text that the PDF holds only as a picture, the original gets it as text to select.
  const [read, setRead] = useState<{ pdf: Pdf; page: number; lines: ReadLine[] } | null>(null)
  useEffect(() => {
    if (!blocks || blocks.length + formulas.length === 0) return
    let stale = false
    pdf
      .getPage(page)
      .then(async (loaded) => {
        const viewport = loaded.getViewport({ scale: 1 })
        const content = await loaded.getTextContent()
        const middles: Array<[number, number]> = []
        for (const item of content.items) {
          if (!('str' in item) || !item.str.trim()) continue
          const [x, y] = viewport.convertToViewportPoint(item.transform[4] + item.width / 2, item.transform[5] + item.height / 2)
          middles.push([x / viewport.width, y / viewport.height])
        }
        // A table has no lines of its own, and some analyses give none for any block. What the PDF has no text
        // for is then one piece to mark, whole: a table cell by cell, found on the page itself, and other
        // text block by block. Where the words of a block stand within it, nothing says.
        const unplaced = blocks.filter(
          ({ kind, lines, text, box: [left, top, right, bottom] }) =>
            (kind === 'table' || ((kind === 'text' || kind === 'title') && lines.length === 0 && text.trim() !== '')) &&
            !middles.some(([x, y]) => x >= left && x <= right && y >= top && y <= bottom),
        )
        const tables = unplaced.filter(({ kind }) => kind === 'table')
        const cells = tables.length ? await pageTableLines(pdf, page, tables) : []
        const whole = unplaced.filter(({ kind }) => kind !== 'table').map(({ id, box, text }) => ({ key: `${id}:whole`, box, text, whole: true }))
        // A formula is one line, as tall as it stands: marked, it is quoted as its LaTeX.
        const drawn = formulas
          .filter(({ box: [left, top, right, bottom] }) => !middles.some(([x, y]) => x >= left && x <= right && y >= top && y <= bottom))
          .map(({ box, text }, index) => ({ key: `formula:${index}`, box, text, whole: true }))
        if (!stale) setRead({ pdf, page, lines: [...linesOnlyRead(blocks, middles), ...cells, ...whole, ...drawn] })
      })
      .catch((error: unknown) => {
        if (!stale) console.error(error)
      })
    return () => {
      stale = true
    }
  }, [pdf, page, blocks, formulas])
  const readLines = read?.pdf === pdf && read.page === page && blocks ? read.lines : []
  const secondReadLines = useMemo(() => readLines.filter(({ box }) => !within(box, covered)), [readLines, covered])

  // With the two pages side by side, the block under the pointer is marked on both: the original and its
  // translation are found in each other. Only blocks that were translated have a counterpart to show.
  const [pointed, setPointed] = useState<{ page: number; id: string } | null>(null)
  const pairBlocks = useMemo(
    () =>
      paired && has && blocks && translated
        ? [
            ...blocks.filter((block) => translated[block.id]).map(({ id, box }) => ({ id, box })),
            // What is left as it stands is the same on both pages, and found there in the same way.
            ...kept.map((box, index) => ({ id: `kept:${index}`, box })),
          ]
        : [],
    [paired, has, blocks, translated, kept],
  )
  const marked = pointed?.page === page ? (pairBlocks.find((block) => block.id === pointed.id) ?? null) : null
  const point = (event: MouseEvent<HTMLDivElement>): void => {
    // Not while something is being selected: the mark would follow the pointer across the page.
    if (event.buttons !== 0) return
    const rect = event.currentTarget.getBoundingClientRect()
    const id = rect.width > 0 ? blockAt(pairBlocks, (event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height) : null
    setPointed((current) => (id === null ? null : current?.page === page && current.id === id ? current : { page, id }))
  }
  const pointing = pairBlocks.length > 0 ? { onMouseMove: point, onMouseLeave: () => setPointed(null) } : {}
  // With the reader's laser pointer switched on, the mouse over the page is that pointer: it follows the mouse,
  // a click is a point and a drag a line. Switched off, the mouse is what it always is.
  const lasering = lesson?.laserOn === true
  const placeOf = (event: PointerEvent<HTMLDivElement>): [number, number] | null => {
    const rect = event.currentTarget.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    return [Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)), Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height))]
  }
  const laserHandlers = lesson && lasering
    ? {
        onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
          const place = placeOf(event)
          if (!place) return
          if (event.buttons & 1) lesson.pen.drag(page, ...place)
          else lesson.pen.move(page, ...place)
        },
        onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
          const place = placeOf(event)
          if (!place || event.button !== 0) return
          // No selection begins, and the line goes on when the pointer leaves the page with the button held.
          event.preventDefault()
          event.currentTarget.setPointerCapture(event.pointerId)
          lesson.pen.down(page, ...place)
        },
        onPointerUp: (event: PointerEvent<HTMLDivElement>) => {
          const place = placeOf(event)
          if (place && event.button === 0) lesson.pen.up(page, ...place)
        },
        onPointerLeave: () => lesson.pen.leave(),
      }
    : {}
  const lessonMarks = lesson && <LessonMarks page={page} teacher={lesson.teacher} own={lesson.own} highlight={lesson.highlight} />
  const mark = marked && (
    <div
      className="block-mark"
      style={{
        left: `${marked.box[0] * 100}%`, top: `${marked.box[1] * 100}%`,
        width: `${(marked.box[2] - marked.box[0]) * 100}%`, height: `${(marked.box[3] - marked.box[1]) * 100}%`,
      }}
    />
  )

  const analysing = mineru.progress !== null
  const translateTitle = blocks === null
    ? analysing
      ? mineru.progress ?? ''
      : mineru.hasKey
        ? mineru.local ? t('用本机的 MinerU 服务解析这份课件的版面：之后可以翻译') : t('解析这份课件的版面：之后可以选中画出来的文字，也可以翻译。课件会上传到 MinerU 的服务器')
        : t('解析这份课件的版面：先在设置里填写 MinerU 令牌')
    : nothing
      ? t('这一页没有需要翻译的文字')
      : translated === null
        ? translation.busy ? t('正在翻译这一页…') : t('翻译这一页')
        : paired
          ? t('左边是原文，右边是译文（按住 Ctrl 点击某一段，可以只切换那一段）')
          : showTranslated ? t('显示原文（按住 Ctrl 点击某一段，可以只切换那一段）') : t('显示译文（按住 Ctrl 点击某一段，可以只切换那一段）')

  // Everything that is told over the page, in one list: what the app has to say, and what the viewer itself has.
  const floating: Toast[] = [
    ...toasts,
    ...(aiWaiting && aiBanner
      ? [{ id: `waiting:${aiWaiting}`, kind: 'waiting' as const, text: aiWaiting, open: { title: t('显示讲解栏'), run: onToggleAi }, close: { run: onDismissBanner } }]
      : []),
    ...(mineru.progress ? [{ id: 'analysis', kind: 'busy' as const, text: mineru.progress, close: { label: t('取消解析'), run: onCancelAnalysis } }] : []),
    ...(all.progress
      ? [{
          id: 'translate-all', kind: 'busy' as const,
          text: t('正在翻译全部：{done} / {total} 页', { done: all.progress.done, total: all.progress.total }),
          close: { label: t('停止翻译全部'), run: onCancelTranslateAll },
        }]
      : []),
    ...(translation.error ? [{ id: `translation:${translation.error}`, kind: 'error' as const, text: translation.error, close: { run: onDismissTranslationError } }] : []),
  ]

  const commitDraft = (): void => {
    const n = Number.parseInt(draft, 10)
    if (Number.isFinite(n)) onPage(Math.min(numPages, Math.max(1, n)))
    else setDraft(String(page))
  }
  // The buttons go to the next preset above or below the current zoom, which Ctrl+wheel may have left in between.
  const step = (direction: 1 | -1): void => {
    const next = direction > 0 ? ZOOMS.find((z) => z > zoom + 0.001) : [...ZOOMS].reverse().find((z) => z < zoom - 0.001)
    if (next) setZoom(next)
  }

  return (
    <section className="viewer">
      <div className="toolbar">
        <div className="tool-group">
          <button
            className={thumbsShown ? 'icon-btn on' : 'icon-btn'}
            onClick={onToggleThumbs}
            aria-pressed={thumbsShown}
            aria-label={thumbsShown ? t('隐藏页面缩略图') : t('显示页面缩略图')}
            title={thumbsShown ? t('隐藏页面缩略图') : t('显示页面缩略图')}
          >
            <Icon name="sidebar" />
          </button>
          <button className="icon-btn" onClick={() => onPage(page - 1)} disabled={page <= 1} aria-label={t('上一页')}>
            <Icon name="chevron-left" />
          </button>
          <input
            className="page-input"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitDraft}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            inputMode="numeric"
            aria-label={t('页码')}
          />
          <span className="muted">/ {numPages}</span>
          <button className="icon-btn" onClick={() => onPage(page + 1)} disabled={page >= numPages} aria-label={t('下一页')}>
            <Icon name="chevron-right" />
          </button>
        </div>
        <div className="tool-group">
          <button className="icon-btn" onClick={() => step(-1)} disabled={zoom <= MIN_ZOOM + 0.001} aria-label={t('缩小')}>
            <Icon name="minus" />
          </button>
          <span className="zoom-label">{Math.round(zoom * 100)}%</span>
          <button className="icon-btn" onClick={() => step(1)} disabled={zoom >= ZOOMS[ZOOMS.length - 1] - 0.001} aria-label={t('放大')}>
            <Icon name="plus" />
          </button>
          <button
            className={has && (showTranslated || paired) ? 'icon-btn on' : 'icon-btn'}
            onClick={() => {
              // Without a layout the PDF is analysed first, which takes a token: without one, the settings open.
              if (blocks === null) (mineru.hasKey ? onAnalyse : onOpenSettings)()
              else if (translated === null) onTranslate()
              else setShowTranslated((shown) => !shown)
            }}
            disabled={nothing || translation.busy || analysing || (has && paired)}
            aria-pressed={has ? showTranslated || paired : undefined}
            aria-label={translateTitle}
            title={translateTitle}
          >
            {/* Until the layout is known the button analyses it, and says so: only then is there something to translate. */}
            <Icon name={translation.busy || analysing ? 'loader' : blocks === null ? 'scan' : 'languages'} spin={translation.busy || analysing} />
          </button>
          {blocks !== null && (all.left > 0 || all.progress) && (
            <button
              className="icon-btn"
              onClick={onTranslateAll}
              disabled={all.progress !== null}
              aria-label={t('翻译全部（还有 {count} 页）', { count: all.left })}
              title={t('翻译全部（还有 {count} 页）', { count: all.left })}
            >
              <Icon name="layers" />
            </button>
          )}
          {blocks !== null && (
            <button
              className={side ? 'icon-btn on' : 'icon-btn'}
              onClick={() => setSide((on) => !on)}
              aria-pressed={side}
              aria-label={side ? t('只显示一页') : t('原文和译文并排显示')}
              title={side ? t('只显示一页') : t('原文和译文并排显示')}
            >
              <Icon name="columns" />
            </button>
          )}
          {lesson && (
            <button
              className={lesson.laserOn ? 'icon-btn on' : 'icon-btn'}
              onClick={() => lesson.onLaser(!lesson.laserOn)}
              aria-pressed={lesson.laserOn}
              aria-label={t('激光笔')}
              title={lesson.laserOn ? t('激光笔已打开：在课件上单击是指一下，按住拖动是画线；在板书上单击是指那一块。再点一次换回普通鼠标') : t('激光笔：把鼠标变成你的激光笔，说话时指给老师看')}
            >
              <Icon name="laser" />
            </button>
          )}
          {lesson && (
            <button
              className={lesson.following ? 'icon-btn on' : 'icon-btn'}
              onClick={lesson.onFollow}
              aria-pressed={lesson.following}
              aria-label={t('跟随讲解翻页')}
              title={lesson.following ? t('正在跟随讲解翻页。自己翻页后不再跟随') : t('回到讲解所在的页，并跟随讲解翻页')}
            >
              <Icon name="locate" />
            </button>
          )}
          <button
            className={aiShown ? 'icon-btn on' : aiWaiting ? 'icon-btn dot' : 'icon-btn'}
            onClick={onToggleAi}
            aria-pressed={aiShown}
            aria-label={aiShown ? t('隐藏讲解栏') : t('显示讲解栏')}
            title={aiShown ? t('隐藏讲解栏') : t('显示讲解栏')}
          >
            <Icon name="sidebar-right" />
          </button>
        </div>
      </div>
      <Toasts items={floating} />
      <div className="canvas-area" ref={areaRef} onCopy={copyFormulasAsSource}>
        <div className="page-pair">
          <div className={lasering ? 'page-sheet lasering' : 'page-sheet'} {...pointing} {...laserHandlers}>
            <canvas ref={canvasRef} />
            <div className="textLayer" ref={textRef} />
            {readLines.length > 0 && known && width > 0 && <ReadTextLayer lines={readLines} width={width} height={width / shape.ratio} />}
            {!paired && has && known && coloured && blocks && translated && width > 0 && (
              // There while the original is shown too: a block of it can still be turned to its translation.
              <TranslationLayer key={`${page}-${showTranslated}`} original={!showTranslated} blocks={blocks} translated={translated} colours={coloured} height={width / shape.ratio} />
            )}
            {mark}
            {lessonMarks}
          </div>
          {paired && (
            // Given its size here: the translation is measured against it before the page is drawn into it.
            <div className="page-sheet" style={known && width > 0 ? { width, height: Math.round(width / shape.ratio) } : undefined} {...pointing}>
              <canvas ref={secondRef} />
              <div className="textLayer" ref={secondTextRef} />
              {secondReadLines.length > 0 && known && width > 0 && <ReadTextLayer lines={secondReadLines} width={width} height={width / shape.ratio} />}
              {has && known && coloured && blocks && translated && width > 0 && (
                <TranslationLayer key={page} blocks={blocks} translated={translated} colours={coloured} height={width / shape.ratio} />
              )}
              {mark}
              {!nothing && translated === null && (
                <div className="page-untranslated">
                  <button className="secondary" onClick={onTranslate} disabled={translation.busy}>
                    <Icon name={translation.busy ? 'loader' : 'languages'} size={15} spin={translation.busy} />
                    {translation.busy ? t('正在翻译这一页…') : t('翻译这一页')}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
        <div className="page-caption">
          {t('第 {page} 页，共 {numPages} 页', { page, numPages })}
        </div>
      </div>
      {lesson && !lesson.following && lesson.teacherPage !== null && lesson.teacherPage !== page && (
        <LessonFloat pdf={pdf} page={lesson.teacherPage} teacher={lesson.teacher} highlight={lesson.highlight} onFollow={lesson.onFollow} />
      )}
      <SelectionToolbar containerRef={areaRef} scope=".textLayer, .read-layer, .tr-layer" canAsk={canAsk} onAsk={onQuote} />
    </section>
  )
}
