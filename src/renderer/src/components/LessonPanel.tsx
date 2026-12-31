import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import type { CiteMark, LessonEntry, LessonInfo, LinkMark } from '../../../shared/lesson'
import { pillLabel } from '../../../shared/citations'
import { t } from '../i18n'
import type { LessonView } from '../useLesson'
import { Icon } from './Icon'
import { ImageStrip, useAttachments } from './ImageStrip'
import { Markdown } from './Markdown'
import { composeQuestion, parseQuestion, selectionToText, type QuoteItem } from '../quote'
import { QuoteChips, QuotedPassages } from './Quotes'
import { SelectionToolbar } from './SelectionToolbar'

/** A passage picked for the lesson's line, held until the line has taken it. `send`: said at once. */
export type LessonQuote = { item: QuoteItem; send: boolean }

/** How tall the transcript is to begin with: room for a question and its answer. */
const TRANSCRIPT_HEIGHT = 150
const MIN_PART = 70

const boardOf = (entries: LessonEntry[]): string[] =>
  entries.flatMap((entry) => (entry.by === 'teacher' ? entry.marks.flatMap((placed) => (placed.mark.kind === 'board' ? [placed.mark.markdown] : [])) : []))

function duration(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60))
  return minutes < 60 ? t('{n} 分钟', { n: minutes }) : t('{h} 小时 {m} 分钟', { h: Math.floor(minutes / 60), m: minutes % 60 })
}

/** Shows for a moment that a part of the board is pointed at: once more from the start when it is pointed at again. */
function flash(part: HTMLElement, how: 'pointed-own'): void {
  part.classList.remove(how)
  // Read once, so that the browser takes the class as newly given.
  void part.offsetWidth
  part.classList.add(how)
  part.addEventListener('animationend', () => part.classList.remove(how), { once: true })
}

/** The parts of a passage that can be pointed at one by one: what stands in it block by block, and the items of its lists. */
const partsOf = (passage: HTMLElement): HTMLElement[] => {
  const root = passage.querySelector<HTMLElement>('.markdown')
  return root ? [...root.querySelectorAll<HTMLElement>(':scope > *, li')] : []
}

/** What a part of the board reads, with its formulas as they were written. */
const readPart = (part: HTMLElement): string => {
  const range = document.createRange()
  range.selectNodeContents(part)
  return selectionToText(range).replace(/\s+/g, ' ').trim()
}

const plain = (text: string): string => text.replace(/\s+/g, '').toLowerCase()

/** How pointing at the board goes while a lesson is on. */
interface BoardPointing {
  /** The reader's laser pointer is on: a click on a part of the board points at it. */
  on: boolean
  onPoint: (passage: number, text: string) => void
  /** Where the teacher points. */
  teacher: LessonView['boardPoint']
  /** The passages written last. */
  fresh: number[]
}

/** The board above, the transcript below, each scrolling by itself, with a line between them that can be dragged. */
function BoardAndTranscript({ board, entries, partial, live, shown, pointing, onQuote }: { board: string[]; entries: LessonEntry[]; partial?: string; live: boolean; shown: boolean; pointing?: BoardPointing; onQuote?: (item: QuoteItem, send: boolean) => void }) {
  const [height, setHeight] = useState(TRANSCRIPT_HEIGHT)
  const box = useRef<HTMLDivElement>(null)
  const boardRef = useRef<HTMLDivElement>(null)
  const transcriptRef = useRef<HTMLDivElement>(null)
  // The latest is kept in view, unless the reader has scrolled back to read.
  const stick = useRef(true)
  const last = entries.at(-1)
  useEffect(() => {
    const el = transcriptRef.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
    // Also when the tab comes back into sight: out of sight nothing can be scrolled.
  }, [last?.id, last?.text, partial, shown])
  useEffect(() => {
    const el = boardRef.current
    if (el && live) el.scrollTop = el.scrollHeight
  }, [board.length, live, shown])

  // Where the teacher points on the board is shown in red and brought into view, and stays so until they point
  // elsewhere or it is taken away.
  const teacher = pointing?.teacher ?? null
  const pointed = useRef<HTMLElement | null>(null)
  useEffect(() => {
    pointed.current?.classList.remove('pointed-teacher')
    pointed.current = null
    const el = boardRef.current
    if (!teacher || !el) return
    const passages = [...el.querySelectorAll<HTMLElement>('[data-passage]')]
    const named = passages.find((passage) => Number(passage.dataset.passage) === teacher.passage)
    const wanted = teacher.text ? plain(teacher.text) : ''
    // The part that holds the words, in the passage named or, where none is, anywhere; else the passage itself.
    const holding = wanted ? (named ? [named] : passages).flatMap(partsOf).filter((each) => plain(each.textContent ?? '').includes(wanted) || plain(readPart(each)).includes(wanted)) : []
    // Of those that hold them the smallest: an item of a list, not the list.
    const part = holding.sort((a, b) => (a.textContent ?? '').length - (b.textContent ?? '').length)[0]
    const target = part ?? named
    if (!target) return
    target.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    // Read once, so that pointing at the same part again shows anew.
    void target.offsetWidth
    target.classList.add('pointed-teacher')
    pointed.current = target
    // Only when it is pointed at anew, not when the board grows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teacher?.key])

  const pointAt = (event: React.MouseEvent<HTMLDivElement>): void => {
    if (!pointing?.on) return
    const hit = event.target as HTMLElement
    const passage = hit.closest<HTMLElement>('[data-passage]')
    if (!passage) return
    // The smallest part the click is in: an item of a list before the list, a block before the passage.
    const part = partsOf(passage).reverse().find((each) => each.contains(hit)) ?? passage
    flash(part, 'pointed-own')
    pointing.onPoint(Number(passage.dataset.passage), readPart(part).slice(0, 240))
  }

  const drag = (event: React.PointerEvent): void => {
    if (event.button !== 0) return
    event.preventDefault()
    document.body.classList.add('resizing-rows')
    const move = (e: PointerEvent): void => {
      const rect = box.current?.getBoundingClientRect()
      if (rect) setHeight(Math.min(rect.height - MIN_PART, Math.max(MIN_PART, rect.bottom - e.clientY)))
    }
    const stop = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
      window.removeEventListener('blur', stop)
      document.body.classList.remove('resizing-rows')
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
    window.addEventListener('blur', stop)
  }

  return (
    <div className="lesson-parts" ref={box}>
      <div className={pointing?.on ? 'lesson-board lasering' : 'lesson-board'} ref={boardRef} onClick={pointAt}>
        {board.length === 0 ? (
          <p className="muted lesson-empty">{t('板书会写在这里。')}</p>
        ) : (
          // Counted from 1, as they are where one of them is pointed at.
          board.map((passage, i) => (
            <Fragment key={i}>
              {i > 0 && <hr className="lesson-rule" />}
              <div className={pointing?.fresh.includes(i + 1) ? 'lesson-passage fresh' : 'lesson-passage'} data-passage={i + 1}>
                <Markdown text={passage} />
              </div>
            </Fragment>
          ))
        )}
      </div>
      <div
        className="lesson-divider"
        role="separator"
        aria-orientation="horizontal"
        aria-label={t('板书和文字稿之间的分割线')}
        title={t('拖动调整，双击恢复默认')}
        onPointerDown={drag}
        onDoubleClick={() => setHeight(TRANSCRIPT_HEIGHT)}
      />
      <div
        className="lesson-transcript"
        ref={transcriptRef}
        style={{ height }}
        onScroll={(event) => {
          const el = event.currentTarget
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 30
        }}
      >
        {entries.map((entry) => (
          <div key={entry.id} className={entry.by === 'reader' ? 'lesson-said reader' : 'lesson-said'}>
            {entry.images && <ImageStrip images={entry.images} />}
            <Said entry={entry} />
          </div>
        ))}
        {partial && <p className="lesson-said reader partial">{partial}</p>}
      </div>
      {onQuote && <SelectionToolbar containerRef={box} scope=".lesson-passage .markdown, .lesson-said" canAsk onAsk={onQuote} />}
    </div>
  )
}

/** What an entry says: of the reader's, the passages it quotes first, as in a question. */
function Said({ entry }: { entry: LessonEntry }) {
  if (entry.by !== 'reader') {
    // The sources it cited stand where they were written, as the pills an answer shows them as; of a link
    // only the name was said, and those words are the link.
    const linked = entry.marks.filter((placed) => (placed.mark.kind === 'cite' || placed.mark.kind === 'link') && placed.at <= entry.text.length).sort((a, b) => a.at - b.at)
    if (!linked.length) return <>{entry.text}</>
    const parts: ReactNode[] = []
    let from = 0
    linked.forEach((placed, i) => {
      const mark = placed.mark as CiteMark | LinkMark
      if (placed.at < from) return
      parts.push(entry.text.slice(from, placed.at))
      // As much of the name as was heard.
      const to = mark.kind === 'link' ? Math.min(placed.at + mark.name.length, entry.text.length) : placed.at
      if (mark.kind === 'cite' || to > placed.at) {
        parts.push(
          <a key={i} className={mark.kind === 'cite' ? 'cite' : undefined} href={mark.url} target="_blank" rel="noreferrer" title={mark.url}>
            {mark.kind === 'cite' ? pillLabel(mark.name, mark.url) : entry.text.slice(placed.at, to)}
          </a>,
        )
      }
      from = to
    })
    return (
      <>
        {parts}
        {entry.text.slice(from)}
      </>
    )
  }
  const { items, body } = parseQuestion(entry.text)
  if (!items.length) return <>{entry.text}</>
  return (
    <>
      <QuotedPassages items={items} />
      {body}
    </>
  )
}

/** What the microphone hears, as a few bars. */
function Level({ level }: { level: number | null }) {
  const shape = [0.5, 0.8, 1, 0.7, 0.45]
  return (
    <span className={level === null ? 'lesson-level off' : 'lesson-level'} aria-hidden="true">
      {shape.map((part, i) => (
        <span key={i} style={{ height: `${Math.round(4 + Math.min(1, (level ?? 0) * 1.6) * part * 14)}px` }} />
      ))}
    </span>
  )
}

function statusOf(lesson: LessonView, page: number): { main: string; hint: string } {
  if (lesson.ending) return { main: t('正在下课…'), hint: t('模型在写这堂课的概要') }
  if (lesson.hearing) return { main: t('正在听你说…'), hint: lesson.partial ? '' : t('说完停一下就会发出去') }
  if (lesson.paused) return { main: t('已暂停'), hint: t('点继续接着听') }
  if (lesson.state === 'compacting') return { main: t('正在整理这堂课的内容…'), hint: t('对话太长了，整理后接着讲') }
  if (lesson.speaking) return { main: t('正在讲解第 {page} 页', { page: lesson.teacherPage ?? page }), hint: lesson.muted ? t('麦克风已静音') : t('直接说话即可打断') }
  if (lesson.state === 'thinking') {
    const action = lesson.action
    return { main: action?.kind === 'page' ? t('正在看第 {page} 页…', { page: action.detail }) : action?.kind === 'search' ? t('正在搜索…') : t('正在思考…'), hint: lesson.muted ? t('麦克风已静音') : t('直接说话即可打断') }
  }
  return { main: t('在等你说话'), hint: lesson.muted ? t('麦克风已静音，取消静音后再说') : t('说“继续”可以接着讲') }
}

/** A line to write to the teacher in, for when speaking is not the thing to do. */
function Typed({ lesson, quote, onQuoteTaken }: { lesson: LessonView; quote: LessonQuote | null; onQuoteTaken: () => void }) {
  const [text, setText] = useState('')
  // Passages picked from the pages, the board or the transcript: like pictures, they go with what is typed only.
  const [quoted, setQuoted] = useState<QuoteItem[]>([])
  const attachments = useAttachments()
  const inputRef = useRef<HTMLInputElement>(null)
  const empty = !text.trim() && quoted.length === 0 && attachments.images.length === 0
  const send = (more: QuoteItem[] = []): void => {
    const all = [...quoted, ...more]
    if ((!text.trim() && all.length === 0 && attachments.images.length === 0) || lesson.ending) return
    const images = attachments.images
    setText('')
    setQuoted([])
    attachments.setImages([])
    void lesson.say(composeQuestion(all, text.trim()), images)
  }
  const sendRef = useRef(send)
  sendRef.current = send
  useEffect(() => {
    if (!quote) return
    if (quote.send) sendRef.current([quote.item])
    else {
      setQuoted((all) => [...all, quote.item])
      inputRef.current?.focus()
    }
    onQuoteTaken()
  }, [quote, onQuoteTaken])
  return (
    <div className="lesson-typed" onDrop={lesson.ending ? undefined : attachments.onDrop} onDragOver={lesson.ending ? undefined : attachments.onDragOver}>
      <QuoteChips items={quoted} onRemove={(i) => setQuoted((all) => all.filter((_, at) => at !== i))} />
      <ImageStrip images={attachments.images} onRemove={attachments.remove} />
      <input
        ref={inputRef}
        type="text"
        value={text}
        placeholder={t('也可以打字，回车发送')}
        aria-label={t('打字对老师说')}
        disabled={lesson.ending}
        onChange={(event) => setText(event.target.value)}
        onPaste={attachments.onPaste}
        onKeyDown={(event) => {
          // Not while a word is being put together from several keys.
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault()
            send()
          }
        }}
      />
      <button className="icon-btn small" onClick={() => send()} disabled={empty || lesson.ending} aria-label={t('发送')} title={t('发送')}>
        <Icon name="arrow-up" size={15} />
      </button>
    </div>
  )
}

/** One of the lessons given before. */
function PastLesson({ info, onOpen, onRemove }: { info: LessonInfo; onOpen: () => void; onRemove: () => void }) {
  const when = new Date(info.created)
  const two = (n: number): string => String(n).padStart(2, '0')
  return (
    <li className="lesson-item">
      <button className="lesson-open" onClick={onOpen}>
        <span className="lesson-when">
          {`${when.getFullYear()}-${two(when.getMonth() + 1)}-${two(when.getDate())} ${two(when.getHours())}:${two(when.getMinutes())}`}
          <span className="muted">
            {' · '}
            {duration(info.seconds)}
            {info.pages && ` · ${info.pages[0] === info.pages[1] ? t('第 {page} 页', { page: info.pages[0] }) : t('第 {from}–{to} 页', { from: info.pages[0], to: info.pages[1] })}`}
          </span>
        </span>
        {info.summary && <span className="lesson-summary">{info.summary}</span>}
      </button>
      <button className="icon-btn small" onClick={onRemove} aria-label={t('删除这一课')} title={t('删除这一课')}>
        <Icon name="x" size={14} />
      </button>
    </li>
  )
}

/**
 * The lesson tab. While a lesson goes on: the board, the transcript, and at the bottom what is going on. Else
 * the lessons given before, any of which is taken up by picking it, and the way to begin a new one. A lesson
 * that cannot be taken up just now (no voice set up, a context that is read-only) is shown to be read.
 */
export function LessonPanel({ lesson, page, canBegin, shown, quote, onQuote, onQuoteTaken }: { lesson: LessonView; page: number; canBegin: boolean; /** Its tab is the one open. */ shown: boolean; quote: LessonQuote | null; onQuoteTaken: () => void; onQuote: (item: QuoteItem, send: boolean) => void }) {
  const [open, setOpen] = useState<{ info: LessonInfo; entries: LessonEntry[] } | null>(null)
  // A lesson that is gone is no longer open to read.
  useEffect(() => {
    if (open && !lesson.lessons.some((info) => info.id === open.info.id)) setOpen(null)
  }, [lesson.lessons, open])

  if (lesson.active || lesson.ending) {
    const { main, hint } = statusOf(lesson, page)
    return (
      <div className="lesson">
        <BoardAndTranscript board={lesson.board} entries={lesson.entries} partial={lesson.partial} live shown={shown} pointing={{ on: lesson.laserOn, onPoint: lesson.pointBoard, teacher: lesson.boardPoint, fresh: lesson.boardFresh }} onQuote={lesson.ending ? undefined : onQuote} />
        <Typed lesson={lesson} quote={quote} onQuoteTaken={onQuoteTaken} />
        <div className="lesson-status" role="status">
          <Level level={lesson.muted ? null : lesson.level} />
          <span className="lesson-status-text">
            <strong>{main}</strong>
            {hint && <span className="muted">{hint}</span>}
          </span>
        </div>
      </div>
    )
  }

  if (open) {
    return (
      <div className="lesson">
        <div className="lesson-back">
          <button className="link" onClick={() => setOpen(null)}>
            <Icon name="chevron-left" size={14} /> {t('返回')}
          </button>
          <button
            className="secondary"
            disabled={!canBegin || lesson.starting}
            onClick={() => {
              const id = open.info.id
              setOpen(null)
              void lesson.begin(id)
            }}
          >
            <Icon name="waves" size={14} /> {t('接着上这一课')}
          </button>
        </div>
        <BoardAndTranscript board={boardOf(open.entries)} entries={open.entries} live={false} shown={shown} />
      </div>
    )
  }

  const start = (
    <button className="primary" disabled={!canBegin || lesson.starting} onClick={() => void lesson.begin()}>
      <Icon name={lesson.starting ? 'loader' : 'waves'} size={15} spin={lesson.starting} />
      {lesson.lessons.length ? t('开始新的一课') : t('开始上课')}
    </button>
  )
  if (lesson.lessons.length === 0) {
    return (
      <div className="lesson">
        <div className="placeholder lesson-start">
          <Icon name="waves" size={30} />
          <p>{t('让模型用语音给你讲这份课件。')}</p>
          <p className="muted">{t('它会自己翻页，在课件上指给你看，需要时写板书；你随时可以开口打断提问。')}</p>
          {start}
        </div>
      </div>
    )
  }
  return (
    <div className="lesson">
      <ul className="lesson-list">
        {lesson.lessons.map((info) => (
          <PastLesson
            key={info.id}
            info={info}
            onOpen={() => {
              // Taken up at once, paused: it shows what it held, and nothing is asked until the reader goes on.
              // Where a lesson cannot be given just now, it is there to read all the same.
              // A lesson is being begun already, by the click before this one: there is nothing more to do.
              if (lesson.starting) return
              void (canBegin ? lesson.begin(info.id, true) : Promise.resolve(false)).then((taken) => {
                if (taken) return
                void window.tutor.lessonEntries(info.id).then((result) => {
                  if (result.ok) setOpen({ info, entries: result.value })
                })
              })
            }}
            onRemove={() => void lesson.remove(info.id)}
          />
        ))}
      </ul>
      <div className="lesson-new">{start}</div>
    </div>
  )
}

/** The microphone, the sound, pause and leave: beside the tabs, so they are there whichever tab is open. */
export function LessonControls({ lesson }: { lesson: LessonView }) {
  return (
    <div className="lesson-controls">
      <button
        className={lesson.muted ? 'icon-btn small on' : 'icon-btn small'}
        onClick={() => lesson.setMuted(!lesson.muted)}
        aria-pressed={lesson.muted}
        aria-label={lesson.muted ? t('打开麦克风') : t('麦克风静音')}
        title={lesson.muted ? t('打开麦克风') : t('麦克风静音：不再听你说话')}
      >
        <Icon name={lesson.muted ? 'mic-off' : 'mic'} size={15} />
      </button>
      <button
        className={lesson.silent ? 'icon-btn small on' : 'icon-btn small'}
        onClick={() => lesson.setSilent(!lesson.silent)}
        aria-pressed={lesson.silent}
        aria-label={lesson.silent ? t('恢复朗读') : t('朗读静音')}
        title={lesson.silent ? t('恢复朗读') : t('朗读静音：只显示文字，不合成语音')}
      >
        <Icon name={lesson.silent ? 'volume-off' : 'volume'} size={15} />
      </button>
      <button
        className="icon-btn small"
        onClick={() => lesson.setPaused(!lesson.paused)}
        aria-label={lesson.paused ? t('继续') : t('暂停')}
        title={lesson.paused ? t('继续朗读') : t('暂停朗读')}
      >
        <Icon name={lesson.paused ? 'play' : 'pause'} size={15} />
      </button>
      <button className="gen-toggle" onClick={() => void lesson.end()} disabled={lesson.ending} title={t('结束这堂课')}>
        <Icon name="stop" size={12} />
        {t('下课')}
      </button>
    </div>
  )
}
