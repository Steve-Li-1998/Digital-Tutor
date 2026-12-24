import React, { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { ImageAttachment, NotesChange, PageView, QaView, Question as SentQuestion, ReplyUsage, ReplyView, ToolAction } from '../../../shared/types'
import { imageFiles, sameImages, toAttachment } from '../images'
import { ImageStrip } from './ImageStrip'
import { Icon } from './Icon'
import { composeQuestion, copyFormulasAsSource, inlineQuote, parseQuestion, type QuoteItem } from '../quote'
import { Markdown } from './Markdown'
import { NotesApproval } from './NotesApproval'
import { t } from '../i18n'
import { useModelName } from '../modelNames'
import { SelectionToolbar } from './SelectionToolbar'

export interface LiveReply extends ReplyView {
  page: number
  /** Set while the segment before this page is being summarised: the pages it covers, e.g. "第 1–30 页". */
  summarizing?: string
}

export interface LiveQuestion extends LiveReply {
  question: string
  questionImages: ImageAttachment[]
  /** What came before in the same run: the questions this one joined, each with what was answered by then. */
  earlier: LiveQuestion[]
  /** A change of the notes the answer waits for. */
  approval?: { change: NotesChange; decide: (approved: boolean) => void }
}

/** The questions waiting in the box, as far as the window has to do with them. */
export interface WaitingQuestions {
  /** Hands over what waits for a page, for the request about to be sent. */
  take: (page: number) => SentQuestion[]
}

interface Props {
  page: number
  numPages: number
  /** Stored explanation of the current page, if generated. */
  explanation: PageView | undefined
  /** Explanation being streamed right now (any page). */
  liveTrunk: LiveReply | null
  /** The last explained page. Pages the reader removed before it have no explanation. */
  generated: number
  explainedCount: number
  /** The page generation goes on with. */
  nextPage: number
  /** The pages generation leaves out. */
  skipped: ReadonlySet<number>
  /** Leaves the page out of generation, or takes that back. */
  onSkip: (skip: boolean) => void
  /** Whether pages can be removed and explained again now: nothing is being written. */
  canChangePages: boolean
  /** Removes the explanation of the page, or of it and all after it. */
  onRemove: (following: boolean) => void
  /** Explains a removed page again, in its place. */
  onExplainAgain: () => void
  generationDone: boolean
  /** Nothing is being generated because explanations already reach far enough past the current page. */
  generationIdle: boolean
  /** Generation stopped on an error (shown in the notice); nothing is running. */
  generationStopped: boolean
  onSwitchVersion: (messageId: string, direction: -1 | 1) => void
  /** Automatic generation was interrupted by the reader. */
  paused: boolean
  /** Pause was pressed while a page was being written: that page is finished first. */
  pausing: boolean
  /** Generation will pause at the end of the segment being written, once its summary is there. */
  stopAtSegment: boolean
  /** Long PDFs are cut into segments, so pausing at the end of one can be offered. */
  segments: boolean
  onPauseAfterSegment: () => void
  /** The pages being summarised before the next page can be written, or null. */
  summarizing: string | null
  onPause: () => void
  onResume: () => void
  /** Tries again after generation stopped on an error. */
  onRetry: () => void
  qa: QaView[]
  liveQuestion: LiveQuestion | null
  /** Whether a question about this page can be sent, now or once what it waits for is done. */
  canAsk: boolean
  /** Whether a question can be written at all. */
  canWrite: boolean
  /** Whether a question about a page can be asked right now. Until then it waits. */
  ready: (page: number) => boolean
  /** Which document is open. Questions waiting for another wait until that is open again. */
  docKey: string
  waitingRef: React.RefObject<WaitingQuestions | null>
  askHint: string
  onAsk: (page: number, questions: SentQuestion[]) => Promise<void>
  /** A question is being answered: the send button stops it. */
  answering: boolean
  onStop: () => void
  /** Whether the thread can be changed right now (not read-only, nothing being answered). */
  canEdit: boolean
  onRegenerate: (answerId: string) => void
  onEditQuestion: (questionId: string, text: string, images: ImageAttachment[]) => void
  onDeleteQuestion: (questionId: string) => void
  /** Deletes the version of an answer that is shown. */
  onDeleteAnswer: (messageId: string) => void
  /** Width of the column, in pixels. */
  width: number
  /** Put away by the reader: it keeps what it holds, and takes no room. */
  hidden: boolean
  /** The reader's notes, shown in place of the explanation while the notes tab is open. */
  notes: ReactNode
  /** The configuration / model switch shown under the question box. */
  picker: ReactNode
  /** The prompt-cache clock shown next to the send button. */
  cacheIndicator: ReactNode
  /** A line above the question box, once the cache has most likely gone. */
  cacheNote: ReactNode
  /** A passage (from this column or from the PDF) to add to the question box, with the remark on it. */
  quote: { n: number; item: QuoteItem; send: boolean } | null
  onQuote: (item: QuoteItem, send: boolean) => void
}

const MIN_TEXT_ZOOM = 0.6
const MAX_TEXT_ZOOM = 2.5

/**
 * Everything about the current page in one column: its explanation first,
 * then the questions asked about it and their answers.
 */
export function AiPanel(props: Props) {
  const { page, numPages, generated, generationDone, qa, liveQuestion } = props
  const scrollRef = useRef<HTMLDivElement>(null)
  const liveHere = liveQuestion && liveQuestion.page === page ? liveQuestion : null

  const onCopy = copyFormulasAsSource

  // Whether the view should keep following new text at the bottom.
  const follow = useRef(false)

  // A new page starts at the top, at its explanation.
  useEffect(() => {
    follow.current = false
    if (scrollRef.current) scrollRef.current.scrollTop = 0
  }, [page])

  // Sending a question jumps to it and follows the answer as it is written,
  // until the reader scrolls away from the bottom.
  const asking = liveHere !== null
  useEffect(() => {
    if (asking) follow.current = true
  }, [asking])
  useEffect(() => {
    const el = scrollRef.current
    if (el && follow.current) el.scrollTop = el.scrollHeight
  }, [asking, liveHere?.text, liveHere?.thinking, liveHere?.earlier.length, liveHere?.approval, qa.length])

  // The explanation and questions of the page, or the notes of the whole PDF.
  const [tab, setTab] = useState<'explain' | 'notes'>('explain')

  const onScroll = (): void => {
    const el = scrollRef.current
    if (el) follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
  }

  // How large the explanation and the questions are shown. Ctrl with the wheel changes it, Ctrl+0 puts it back.
  // Registered by hand because the handler must be able to cancel the event, which React's onWheel cannot.
  const [textZoom, setTextZoom] = useState(1)
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const onWheel = (event: WheelEvent): void => {
      if (!event.ctrlKey) return
      event.preventDefault()
      setTextZoom((z) => Math.min(MAX_TEXT_ZOOM, Math.max(MIN_TEXT_ZOOM, Number((z * Math.exp(-event.deltaY * 0.001)).toFixed(3)))))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || event.key !== '0') return
      // With the pointer over the page, the key is the page's: see the viewer.
      if (event.defaultPrevented) return
      event.preventDefault()
      setTextZoom(1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // A page (or the summary before it) is being written right now.
  const generationRunning = props.pausing || (!props.paused && !props.generationIdle && !props.generationStopped)

  return (
    <aside className={props.hidden ? 'ai away' : 'ai'} style={{ width: props.width }}>
      <header className="ai-head">
        <div className="tabs" role="tablist" aria-label={t('右侧显示的内容')}>
          <button role="tab" aria-selected={tab === 'explain'} className={tab === 'explain' ? 'tab on' : 'tab'} onClick={() => setTab('explain')}>
            {t('第 {page} 页', { page })}
          </button>
          <button role="tab" aria-selected={tab === 'notes'} className={tab === 'notes' ? 'tab on' : 'tab'} onClick={() => setTab('notes')}>
            {t('笔记')}
          </button>
        </div>
        {!generationDone && numPages > 0 && (
          <div className={(props.paused && !props.pausing) || props.generationStopped ? 'gen-status paused' : 'gen-status'} role="status">
            {generationRunning && <Icon name="loader" size={14} spin />}
            {/* What is going on, then how far it got. The count is of finished pages, and says so; it sits by
                the bar and is never cut short: in a narrow panel the words before it give way. */}
            <span className="gen-text" title={generationRunning ? t('正在讲第 {page} 页', { page: props.nextPage }) : undefined}>
              <span className="gen-state">
                {props.summarizing
                  ? t('生成概述中 · ')
                  : props.pausing
                    ? t('本页后暂停 · ')
                    : props.stopAtSegment
                      ? t('本段后暂停 · ')
                    : props.paused
                      ? generated === 0 ? t('未开始 · ') : t('已暂停 · ')
                      : props.generationStopped
                        ? t('已中断 · ')
                        : props.generationIdle
                          ? ''
                          : t('讲解生成中 · ')}
              </span>
              <span className="gen-count">
                {t('已完成 {n} / {total}', { n: props.explainedCount, total: numPages - props.skipped.size })}
              </span>
            </span>
            <span className="bar">
              <span style={{ width: `${(props.explainedCount / Math.max(1, numPages - props.skipped.size)) * 100}%` }} />
            </span>
            {props.paused || props.stopAtSegment ? (
              <button
                className="gen-toggle"
                onClick={props.onResume}
                aria-label={generated === 0 ? t('开始生成讲解') : t('继续生成讲解')}
                title={props.paused ? (generated === 0 ? t('开始生成讲解') : t('继续生成讲解')) : t('不在本段结束时暂停，继续生成')}
              >
                <Icon name="play" size={13} />
                {generated === 0 ? t('开始') : t('继续')}
              </button>
            ) : props.generationStopped ? (
              <button className="gen-toggle" onClick={props.onRetry} aria-label={t('继续生成讲解')} title={t('继续生成讲解')}>
                <Icon name="play" size={13} />
                {t('继续')}
              </button>
            ) : (
              <PauseButton generated={generated} numPages={numPages} segments={props.segments} skipped={props.skipped} onPause={props.onPause} onPauseAfterSegment={props.onPauseAfterSegment} />
            )}
          </div>
        )}
      </header>

      {tab === 'notes' && props.notes}
      <div className="ai-body" ref={scrollRef} onScroll={onScroll} onCopy={onCopy} hidden={tab === 'notes'} style={{ '--ai-zoom': textZoom } as React.CSSProperties}>
        <Explain {...props} />
        <Qa
          page={page}
          qa={qa}
          live={liveHere}
          canEdit={props.canEdit}
          onRegenerate={props.onRegenerate}
          onEditQuestion={props.onEditQuestion}
          onDeleteQuestion={props.onDeleteQuestion}
          onDeleteAnswer={props.onDeleteAnswer}
          onSwitchVersion={props.onSwitchVersion}
        />
      </div>

      <SelectionToolbar containerRef={scrollRef} scope=".markdown" canAsk={props.canAsk} onAsk={props.onQuote} />

      {liveQuestion?.approval && <NotesApproval page={liveQuestion.page} change={liveQuestion.approval.change} onDecide={liveQuestion.approval.decide} />}

      <Composer
        page={page}
        canAsk={props.canAsk}
        canWrite={props.canWrite}
        ready={props.ready}
        docKey={props.docKey}
        waitingRef={props.waitingRef}
        hint={props.askHint}
        onAsk={props.onAsk}
        answering={props.answering}
        onStop={props.onStop}
        picker={props.picker}
        cacheIndicator={props.cacheIndicator}
        cacheNote={props.cacheNote}
        quote={props.quote}
      />
    </aside>
  )
}

/**
 * Pauses generation after the page being written. Where long PDFs are cut into segments, an arrow beside it
 * offers the cheaper place to stop: the end of the segment, with its summary written.
 */
function PauseButton({ generated, numPages, segments, skipped, onPause, onPauseAfterSegment }: {
  generated: number
  numPages: number
  segments: boolean
  skipped: ReadonlySet<number>
  onPause: () => void
  onPauseAfterSegment: () => void
}) {
  // The page the segment being written ends at, once the menu is open; 0 while that is being asked.
  const [end, setEnd] = useState<number | null>(null)
  const box = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (end === null) return
    const close = (event: MouseEvent): void => {
      if (!box.current?.contains(event.target as Node)) setEnd(null)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [end])
  const toggle = (): void => {
    if (end !== null) return setEnd(null)
    setEnd(0)
    void window.tutor.segmentState().then((s) => {
      // A full segment ends where generation is now; otherwise at the page that fills it.
      const left = s.summarized ? s.every : Math.max(0, s.every - s.pages)
      // A skipped page fills nothing: the segment goes on to the next page that is explained.
      let last = generated + left
      while (left > 0 && last <= numPages && skipped.has(last)) last++
      setEnd((open) => (open === null ? null : last))
    })
  }
  return (
    <span className="gen-pause" ref={box}>
      <button className="gen-toggle" onClick={onPause} aria-label={t('暂停生成讲解')} title={t('讲完当前这一页后暂停')}>
        <Icon name="pause" size={13} />
        {t('暂停')}
      </button>
      {segments && (
        <button className="gen-toggle gen-more" onClick={toggle} aria-label={t('更多暂停方式')} aria-expanded={end !== null} title={t('更多暂停方式')}>
          <Icon name="chevron-down" size={13} />
        </button>
      )}
      {end !== null && end > 0 && (
        <div className="gen-menu" role="menu">
          {end > numPages ? (
            <p className="muted">{t('剩下的页不满一段，讲完就结束，不需要概述。')}</p>
          ) : (
            <button
              role="menuitem"
              onClick={() => {
                setEnd(null)
                onPauseAfterSegment()
              }}
            >
              <strong>{end > generated ? t('讲到第 {page} 页并生成概述后暂停', { page: end }) : t('生成本段概述后暂停')}</strong>
              <span className="muted">{t('本段结束时暂停。之后再继续不需要重新发送这一段，隔多久都不多花钱。')}</span>
            </button>
          )}
        </div>
      )}
    </span>
  )
}

function Explain({ page, explanation, liveTrunk, generated, paused, pausing, generationStopped, onResume, onRetry, canChangePages, onRemove, onExplainAgain, nextPage, skipped, onSkip }: Props) {
  // Keyed by page so one page's folded/unfolded thinking does not carry over to the next.
  if (explanation) return <Reply key={page} reply={explanation} actions={<CopyButton text={explanation.text} />} removal={<RemoveButton last={page === generated} disabled={!canChangePages} onRemove={onRemove} />} />
  if (liveTrunk && liveTrunk.page === page) return <Reply key={page} reply={liveTrunk} streaming waiting={liveTrunk.summarizing && t('正在为{pages}生成概述，这一页的讲解排在它之后…', { pages: liveTrunk.summarizing })} />
  // Removed from between others: generation goes on after the last page and does not come back here by itself.
  if (page < generated) {
    return (
      <div className="placeholder">
        <p>{skipped.has(page) ? t('这一页已跳过，没有讲解。') : t('这一页的讲解已移除。')}</p>
        <button className="secondary" onClick={onExplainAgain} disabled={!canChangePages}>
          <Icon name="play" size={13} />
          {skipped.has(page) ? t('讲解这一页') : t('重新讲解这一页')}
        </button>
      </div>
    )
  }
  if (skipped.has(page)) {
    return (
      <div className="placeholder">
        <p>{t('生成讲解时会跳过这一页。')}</p>
        <button className="secondary" onClick={() => onSkip(false)}>
          {t('取消跳过')}
        </button>
      </div>
    )
  }
  const skip = (
    <button className="link" onClick={() => onSkip(true)}>
      {t('跳过这一页')}
    </button>
  )
  if (paused) {
    return (
      <div className="placeholder">
        <p>{pausing ? t('正在讲完当前那一页，之后暂停。这一页还没有讲解。') : generated === 0 ? t('讲解还没有开始生成。') : t('讲解生成已暂停，这一页还没有讲解。')}</p>
        <button className="secondary" onClick={onResume}>
          <Icon name="play" size={13} />
          {generated === 0 ? t('开始生成') : t('继续生成')}
        </button>
        {skip}
      </div>
    )
  }
  // Stopped on an error: the reason is in the floating notice, and the way on is here and in the header.
  if (generationStopped) {
    return (
      <div className="placeholder">
        <p>{t('讲解生成已中断，这一页还没有讲解。')}</p>
        <button className="secondary" onClick={onRetry}>
          <Icon name="play" size={13} />
          {t('继续生成')}
        </button>
        {skip}
      </div>
    )
  }
  // Pages before this one that still have to be explained first.
  let ahead = 0
  for (let p = nextPage; p < page; p++) if (!skipped.has(p)) ahead++
  return (
    <div className="placeholder">
      <Icon name="loader" size={18} spin />
      <p>{t('这一页的讲解还没有生成。')}</p>
      <p className="muted">{ahead > 1 ? t('前面还有 {n} 页在排队，会按顺序自动生成。', { n: ahead }) : ahead === 1 ? t('前面还有 1 页在排队，会按顺序自动生成。') : t('马上开始。')}</p>
      {ahead > 0 && skip}
    </div>
  )
}

/** Removes a page's explanation. With pages after it there is a choice: only this one, or all from here on. */
function RemoveButton({ last, disabled, onRemove }: { last: boolean; disabled: boolean; onRemove: (following: boolean) => void }) {
  const [open, setOpen] = useState(false)
  const [below, setBelow] = useState(false)
  const box = useRef<HTMLSpanElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  // The menu opens upwards, or downwards when the panel has no room for it above the button.
  useLayoutEffect(() => {
    const panel = box.current?.closest('.ai-body')
    if (!open || !panel || !box.current || !menu.current) return
    const room = box.current.getBoundingClientRect().top - panel.getBoundingClientRect().top
    setBelow(room < menu.current.offsetHeight + 10)
  }, [open])
  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent): void => {
      if (!box.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])
  const choose = (following: boolean): void => {
    setOpen(false)
    onRemove(following)
  }
  return (
    <span className="remove-page" ref={box}>
      <IconButton icon="x" label={t('移除讲解')} disabled={disabled} onClick={() => (last ? onRemove(false) : setOpen(!open))} />
      {open && !disabled && (
        <div className={below ? 'gen-menu below' : 'gen-menu'} role="menu" ref={menu}>
          <button role="menuitem" onClick={() => choose(false)}>
            <strong>{t('移除这一页')}</strong>
            <span className="muted">{t('连同这一页的问答。之后可以在这一页重新讲解。')}</span>
          </button>
          <button role="menuitem" onClick={() => choose(true)}>
            <strong>{t('移除这一页及之后的所有页')}</strong>
            <span className="muted">{t('连同这些页的问答。继续生成时从这一页开始。')}</span>
          </button>
        </div>
      )}
    </span>
  )
}

interface QaProps {
  page: number
  qa: QaView[]
  live: LiveQuestion | null
  canEdit: boolean
  onRegenerate: (answerId: string) => void
  onEditQuestion: (questionId: string, text: string, images: ImageAttachment[]) => void
  onDeleteQuestion: (questionId: string) => void
  /** Deletes the version of an answer that is shown. */
  onDeleteAnswer: (messageId: string) => void
  onSwitchVersion: (messageId: string, direction: -1 | 1) => void
}

function Qa({ page, qa, live, canEdit, onRegenerate, onEditQuestion, onDeleteQuestion, onDeleteAnswer, onSwitchVersion }: QaProps) {
  if (qa.length === 0 && !live) return null
  return (
    <section className="qa" aria-label={t('这一页的问答')}>
      <h3 className="qa-title">{t('这一页的问答')}</h3>
      {qa.map((message) =>
        message.role === 'user' ? (
          <Question
            key={message.id}
            message={message}
            canEdit={canEdit}
            onEdit={(text, images) => onEditQuestion(message.id, text, images)}
            onDelete={() => onDeleteQuestion(message.id)}
            onSwitch={(direction) => onSwitchVersion(message.id, direction)}
          />
        ) : (
          <Reply
            key={message.id}
            reply={message}
            actions={
              <>
                <VersionSwitch message={message} disabled={!canEdit} onSwitch={(direction) => onSwitchVersion(message.id, direction)} />
                <IconButton icon="redo" label={t('重新生成这个回答')} disabled={!canEdit} onClick={() => onRegenerate(message.id)} />
                {message.text && <CopyButton text={message.text} />}
              </>
            }
            stopped={message.stopped && (message.failed ? t('回答已中断：{message}', { message: message.failed }) : t('回答已中断'))}
            removal={message.versions && <IconButton icon="x" label={t('删除这个版本的回答')} disabled={!canEdit} onClick={() => onDeleteAnswer(message.id)} />}
          />
        ),
      )}
      {live &&
        [...live.earlier, live].map((part, i) => (
          <React.Fragment key={`live-${page}-${i}`}>
            {(part.question || part.questionImages.length > 0) && (
              <div className="question">
                <QuestionBody text={part.question} images={part.questionImages} />
              </div>
            )}
            {/* Of several questions sent together only the last is followed by the answer. */}
            {(part === live || part.parts) && <Reply reply={part} streaming={part === live && !part.approval} unfinished />}
          </React.Fragment>
        ))}
    </section>
  )
}

/**
 * Images attached to a question being written or edited: paste or drop adds
 * them, and each can be removed again before sending.
 */
function useAttachments(initial: ImageAttachment[] = []) {
  const [images, setImages] = useState<ImageAttachment[]>(initial)
  const add = async (files: File[]): Promise<void> => {
    const added = await Promise.all(files.map(toAttachment))
    setImages((current) => [...current, ...added].slice(0, 10))
  }
  return {
    images,
    setImages,
    remove: (index: number): void => setImages((current) => current.filter((_, i) => i !== index)),
    onPaste: (event: React.ClipboardEvent): void => {
      const files = imageFiles(event.clipboardData)
      if (files.length === 0) return
      event.preventDefault()
      void add(files)
    },
    onDrop: (event: React.DragEvent): void => {
      const files = imageFiles(event.dataTransfer)
      if (files.length === 0) return
      event.preventDefault()
      void add(files)
    },
    onDragOver: (event: React.DragEvent): void => {
      if (Array.from(event.dataTransfer.types).includes('Files')) event.preventDefault()
    },
  }
}

/** A question the reader asked, with edit, copy and delete under it. */
function Question({
  message, canEdit, onEdit, onDelete, onSwitch,
}: {
  message: QaView
  canEdit: boolean
  onEdit: (text: string, images: ImageAttachment[]) => void
  onDelete: () => void
  onSwitch: (direction: -1 | 1) => void
}) {
  const original = message.images ?? []
  const parts = parseQuestion(message.text)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(parts.body)
  const [quoted, setQuoted] = useState(parts.items)
  const attachments = useAttachments(original)

  if (editing) {
    const text = composeQuestion(quoted, draft.trim())
    const empty = !text && attachments.images.length === 0
    const submit = (): void => {
      if (empty) return
      setEditing(false)
      if (text !== message.text || !sameImages(attachments.images, original)) onEdit(text, attachments.images)
    }
    return (
      <div className="question-edit" onDrop={attachments.onDrop} onDragOver={attachments.onDragOver}>
        <ImageStrip images={attachments.images} onRemove={attachments.remove} />
        <QuoteChips items={quoted} onRemove={(i) => setQuoted((all) => all.filter((_, at) => at !== i))} />
        <textarea
          value={draft}
          autoFocus
          onChange={(e) => setDraft(e.target.value)}
          onPaste={attachments.onPaste}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setEditing(false)
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              submit()
            }
          }}
          aria-label={t('修改问题')}
        />
        <div className="question-edit-actions">
          <button className="secondary" onClick={() => setEditing(false)}>
            {t('取消')}
          </button>
          <button className="primary small" onClick={submit} disabled={empty}>
            {t('重新提问')}
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="question-wrap">
      <div className="question">
        <QuestionBody text={message.text} images={original} />
      </div>
      <div className="msg-actions">
        <VersionSwitch message={message} disabled={!canEdit} onSwitch={onSwitch} />
        <IconButton
          icon="pencil"
          label={t('修改问题')}
          disabled={!canEdit}
          onClick={() => {
            setDraft(parts.body)
            setQuoted(parts.items)
            attachments.setImages(original)
            setEditing(true)
          }}
        />
        <CopyButton text={message.text} />
        <IconButton icon="x" label={t('删除这个问题')} disabled={!canEdit} onClick={onDelete} />
      </div>
    </div>
  )
}

/** A question as shown in its bubble: attached images, the quoted passages with the remark on each, then the question. */
function QuestionBody({ text, images }: { text: string; images: ImageAttachment[] }) {
  const { items, body } = parseQuestion(text)
  return (
    <>
      <ImageStrip images={images} />
      {items.map((item, i) => (
        <div className="quoted" key={i}>
          <QuoteChip text={item.quote} />
          {item.note && <p className="quoted-note">{item.note}</p>}
        </div>
      ))}
      {items.length ? body : text}
    </>
  )
}

/**
 * The passages gathered for a question, above the box it is written in: one small chip each, showing the
 * remark on the passage, or the passage itself when nothing was said about it.
 */
function QuoteChips({ items, onRemove }: { items: QuoteItem[]; onRemove: (index: number) => void }) {
  if (items.length === 0) return null
  return (
    <div className="ask-chips">
      {items.map((item, i) => (
        <span className="ask-chip" key={i} title={item.note ? `${item.note}\n\n${t('“{text}”', { text: inlineQuote(item.quote) })}` : item.quote}>
          <Icon name="message" size={13} />
          <span className="ask-chip-text">{item.note || t('“{text}”', { text: inlineQuote(item.quote) })}</span>
          <button onClick={() => onRemove(i)} aria-label={t('移除这段引用')} title={t('移除这段引用')}>
            <Icon name="x" size={12} />
          </button>
        </span>
      ))}
    </div>
  )
}

/**
 * A quoted passage inside a sent question: a reply arrow and the text in full, with formulas rendered.
 */
function QuoteChip({ text }: { text: string }) {
  return (
    <div className="quote-chip">
      <Icon name="reply" size={15} />
      <Markdown text={text} />
    </div>
  )
}

/** "< 2 / 3 >" under a message that has several versions: a regenerated answer or an edited question. */
function VersionSwitch({ message, disabled, onSwitch }: { message: QaView; disabled: boolean; onSwitch: (direction: -1 | 1) => void }) {
  const versions = message.versions
  if (!versions) return null
  return (
    <span className="version-switch">
      <button className="msg-btn" onClick={() => onSwitch(-1)} disabled={disabled || versions.index <= 1} aria-label={t('上一个版本')} title={t('上一个版本')}>
        <Icon name="chevron-left" size={15} />
      </button>
      <span aria-label={t('第 {index} 个版本，共 {count} 个', { index: versions.index, count: versions.count })}>
        {versions.index} / {versions.count}
      </span>
      <button className="msg-btn" onClick={() => onSwitch(1)} disabled={disabled || versions.index >= versions.count} aria-label={t('下一个版本')} title={t('下一个版本')}>
        <Icon name="chevron-right" size={15} />
      </button>
    </span>
  )
}

function IconButton({ icon, label, disabled, onClick }: { icon: string; label: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button className="msg-btn" onClick={onClick} disabled={disabled} aria-label={label} title={label}>
      <Icon name={icon} size={15} />
    </button>
  )
}

/** Copies text to the clipboard and shows a tick for a moment. */
function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1500)
    return () => window.clearTimeout(timer)
  }, [copied])
  const label = copied ? t('已复制') : t('复制')
  return (
    <button
      className="msg-btn"
      onClick={() => void window.tutor.copyText(text).then(() => setCopied(true))}
      aria-label={label}
      title={label}
    >
      <Icon name={copied ? 'check' : 'copy'} size={15} />
    </button>
  )
}

/** The small "i" under a reply: hovering (or focusing) it shows what the reply used, and what it cost where the endpoint said. */
function UsageInfo({ usage }: { usage: ReplyUsage }) {
  const write = usage.cacheWrite5m + usage.cacheWrite1h
  const input = usage.input + usage.cacheRead + write
  // What the endpoint said it charged. Most say nothing, and then no cost is shown: a guess from list prices
  // would be wrong for every gateway and every other provider.
  const reported = usage.reportedCost
  const n = (value: number): string => value.toLocaleString('en-US')
  return (
    <span className="usage-info">
      <button className="icon-btn small" aria-label={t('这条回复的用量')} aria-describedby={undefined}>
        <Icon name="info" size={15} />
      </button>
      <span className="usage-pop" role="tooltip">
        <span className="usage-row"><span>{t('输入')}</span><b>{n(input)}</b></span>
        <span className="usage-row sub"><span>{t('其中缓存读取')}</span><b>{n(usage.cacheRead)}</b></span>
        <span className="usage-row sub"><span>{t('其中缓存写入')}</span><b>{n(write)}</b></span>
        <span className="usage-row"><span>{t('输出')}</span><b>{n(usage.output)}</b></span>
        {usage.requests > 1 && <span className="usage-row"><span>{t('请求次数')}</span><b>{usage.requests}</b></span>}
        {reported !== undefined && (
          <>
            <span className="usage-row total">
              <span>{t('费用')}</span>
              <b>{String(Number(reported.toFixed(6)))}</b>
            </span>
            <span className="usage-note">{t('接口返回的实际费用，单位以接口为准（OpenRouter 用的是它的 credits）。')}</span>
          </>
        )}
      </span>
    </span>
  )
}

/** What the model did with its tools, one line each; the pages it looked at share a line. */
function actionNotes(actions: ToolAction[]): Array<{ icon: string; text: string; title?: string }> {
  const notes: Array<{ icon: string; text: string; title?: string }> = []
  const pages = actions.filter((a) => a.kind === 'page').map((a) => a.detail)
  if (pages.length === 1) notes.push({ icon: 'book', text: t('查看了第 {page} 页', { page: pages[0] }) })
  else if (pages.length) notes.push({ icon: 'book', text: t('查看了第 {pages} 页', { pages: pages.join(t('、')) }) })
  for (const action of actions) {
    if (action.kind === 'time') notes.push({ icon: 'clock', text: t('查询了当前时间') })
    if (action.kind === 'asked-read') notes.push({ icon: 'book', text: t('查看了第 {page} 页的问答', { page: action.detail }) })
    if (action.kind === 'asked-search') notes.push({ icon: 'search', text: t('在问答里查找了“{query}”', { query: action.detail }) })
    if (action.kind === 'notes-read') notes.push({ icon: 'pencil', text: t('读取了笔记') })
    if (action.kind === 'notes-write') notes.push({ icon: 'pencil', text: t('修改了笔记') })
    if (action.kind === 'notes-kept') notes.push({ icon: 'pencil', text: t('笔记没有修改') })
    if (action.kind === 'search') notes.push({ icon: 'search', text: t('搜索了“{query}”', { query: action.detail }) })
    if (action.kind === 'fetch') {
      let host = action.detail
      try {
        host = new URL(action.detail).hostname
      } catch {
        // Shown as the model wrote it.
      }
      notes.push({ icon: 'globe', text: t('读取了 {host}', { host }), title: action.detail })
    }
  }
  return notes
}

function ActionNotes({ actions }: { actions: ToolAction[] }) {
  return (
    <>
      {actionNotes(actions).map((note) => (
        <p className="viewed-note muted with-icon" key={note.text} title={note.title}>
          <Icon name={note.icon} size={13} /> {note.text}
        </p>
      ))}
    </>
  )
}

/** Local date and time to the minute, e.g. 2026-12-13 12:07. Empty when the time cannot be read. */
function formatTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const two = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`
}

type Working = Array<{ thinking: string } | { actions: ToolAction[] }>

/**
 * A reply as the stretches it is shown in, in the order they happened: what the model did before it
 * spoke (thinking and tool uses together), then what it said, and so on.
 */
function stretches(reply: ReplyView): Array<{ working: Working } | { text: string }> {
  const parts = reply.parts ?? [...(reply.thinking ? [{ thinking: reply.thinking }] : []), ...(reply.text ? [{ text: reply.text }] : [])]
  const out: Array<{ working: Working } | { text: string }> = []
  for (const part of parts) {
    const last = out.at(-1)
    if ('text' in part) out.push({ text: part.text })
    // Tools used before the thinking that follows them stand before it, on their own.
    else if (last && 'working' in last && !('thinking' in part && last.working.every((p) => 'actions' in p))) last.working.push(part)
    else out.push({ working: [part] })
  }
  return out
}

/**
 * One stretch of thinking, with the tool uses that came with it where they happened. It is open while the
 * model is still in it and folds away by itself once the model goes on. After that the reader decides.
 */
function Thinking({ working, live }: { working: Working; live: boolean }) {
  const [open, setOpen] = useState(live)
  useEffect(() => setOpen(live), [live])
  const used = working.flatMap((part) => ('actions' in part ? part.actions : []))
  // Tools used without any thinking recorded: just the note of what was done.
  if (!working.some((part) => 'thinking' in part)) return <ActionNotes actions={used} />
  return (
    <>
      <details className="thinking" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary data-show={t('展开')} data-hide={t('收起')}>
          {live && <Icon name="loader" size={13} spin />}
          {live ? t('正在思考…') : t('思考过程')}
        </summary>
        {working.map((part, i) =>
          'thinking' in part ? <Markdown key={i} text={part.thinking} streaming={live && i === working.length - 1} /> : <ActionNotes key={i} actions={part.actions} />,
        )}
      </details>
      {/* Folded away, the thinking would hide what was done: then it is listed below. */}
      {!open && <ActionNotes actions={used} />}
    </>
  )
}

/**
 * `removal` is the button that removes the reply; it stands last, after the usage. `unfinished`: the reply is
 * part of what is still being written, whose sources are not known yet. `stopped`: it was broken off; says so.
 */
function Reply({ reply, streaming = false, unfinished = streaming, stopped, actions, removal, waiting }: { reply: ReplyView; streaming?: boolean; unfinished?: boolean; stopped?: string | false; actions?: ReactNode; removal?: ReactNode; waiting?: string }) {
  const shown = stretches(reply)
  const named = useModelName(reply.profile, reply.model)
  return (
    <article className="reply">
      {shown.map((stretch, i) => {
        const last = streaming && i === shown.length - 1
        return 'text' in stretch ? (
          <Markdown key={i} text={stretch.text} streaming={last} sources={unfinished ? 'unknown' : reply.sources} />
        ) : (
          <Thinking key={i} working={stretch.working} live={last} />
        )
      })}
      {/* Nothing is being written: before the first word, and while a tool is at work. */}
      {streaming && shown.slice(-1).every((stretch) => 'working' in stretch && !stretch.working.some((part) => 'thinking' in part)) && (
        <p className="muted with-icon">
          <Icon name="loader" size={13} spin /> {waiting || t('正在思考…')}
        </p>
      )}
      {reply.cutOff && <p className="muted">{t('已达到长度上限，内容不完整')}</p>}
      {stopped && <p className="muted">{stopped}</p>}
      {!streaming && (reply.model || reply.at || actions || reply.usage) && (
        <div className="reply-foot">
          {(actions || reply.usage) && (
            <div className="msg-actions">
              {actions}
              {reply.usage && <UsageInfo usage={reply.usage} />}
              {removal}
            </div>
          )}
          {(reply.model || reply.at) && (
            // The model by the name its API gives it, where that is known; the id it was asked for by is then the tooltip.
            <span className="reply-model" title={named ? reply.model : undefined}>
              {[
                reply.model &&
                  t('由 {model} 生成', { model: [reply.profile, named ?? reply.model, reply.effort].filter(Boolean).join(' · ') }),
                reply.at && formatTime(reply.at),
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          )}
        </div>
      )}
    </article>
  )
}

/** The most images one message can carry (see `questionContent`). */
const MAX_IMAGES = 10

/** A question that waits for the answer before it, or for the explanation of its page. */
interface Waiting {
  id: number
  page: number
  docKey: string
  question: string
  quoted: QuoteItem[]
  images: ImageAttachment[]
}

function Composer({
  page, canAsk, canWrite, ready, docKey, waitingRef, hint, onAsk, answering, onStop, picker, cacheIndicator, cacheNote, quote,
}: {
  answering: boolean
  onStop: () => void
  page: number
  canAsk: boolean
  canWrite: boolean
  ready: Props['ready']
  docKey: string
  waitingRef: Props['waitingRef']
  hint: string
  onAsk: Props['onAsk']
  picker: ReactNode
  cacheIndicator: ReactNode
  cacheNote: ReactNode
  /** A passage to add to the box; `n` changes each time, so the same text can be quoted twice. */
  quote: { n: number; item: QuoteItem; send: boolean } | null
}) {
  const [text, setText] = useState('')
  const [quoted, setQuoted] = useState<QuoteItem[]>([])
  const attachments = useAttachments()
  const boxRef = useRef<HTMLTextAreaElement>(null)
  const [waiting, setWaiting] = useState<Waiting[]>([])
  const lastId = useRef(0)
  // From sending a question until its answer is done.
  const [sending, setSending] = useState(false)

  /** Puts waiting questions back in the box when the reader wants to change them, before whatever was written meanwhile. */
  const giveBack = (items: Waiting[]): void => {
    if (items.length === 0) return
    setText((current) => [...items.map((item) => item.question), current].filter((part) => part.trim()).join('\n\n'))
    setQuoted((current) => [...items.flatMap((item) => item.quoted), ...current])
    attachments.setImages((current) => [...items.flatMap((item) => item.images), ...current])
    setWaiting((all) => all.filter((each) => !items.some((item) => item.id === each.id)))
  }

  /** Takes what waits for a page off the list. */
  const takeFor = (on: number): Waiting[] => {
    const items = waiting.filter((item) => item.page === on && item.docKey === docKey)
    if (items.length) setWaiting((all) => all.filter((each) => !items.some((item) => item.id === each.id)))
    return items
  }
  const asSent = (item: Waiting): SentQuestion => ({ text: composeQuestion(item.quoted, item.question), images: item.images })

  waitingRef.current = { take: (on) => takeFor(on).map(asSent) }

  /** Asks questions of one page together, each as a message of its own. Whatever becomes of them, they stay in the thread. */
  const deliver = async (items: Waiting[]): Promise<void> => {
    setSending(true)
    try {
      await onAsk(items[0].page, items.map(asSent))
    } finally {
      setSending(false)
    }
  }

  const send = (more: QuoteItem[] = []): void => {
    const item: Waiting = { id: ++lastId.current, page, docKey, question: text.trim(), quoted: [...quoted, ...more], images: attachments.images }
    if ((!item.question && item.quoted.length === 0 && item.images.length === 0) || !canAsk) return
    setText('')
    setQuoted([])
    attachments.setImages([])
    // More images than one message can carry go on in further ones.
    const items = [{ ...item, images: item.images.slice(0, MAX_IMAGES) }]
    for (let at = MAX_IMAGES; at < item.images.length; at += MAX_IMAGES) {
      items.push({ ...item, id: ++lastId.current, question: '', quoted: [], images: item.images.slice(at, at + MAX_IMAGES) })
    }
    if (!sending && !waiting.some((each) => each.docKey === docKey) && ready(page)) void deliver(items)
    else setWaiting((all) => [...all, ...items])
  }

  // What no request of the answer took along goes out when the answer is done: all that waits for a page
  // together.
  useEffect(() => {
    if (sending) return
    const first = waiting.find((item) => item.docKey === docKey && ready(item.page))
    if (!first) return
    void deliver(takeFor(first.page))
  })
  const sendRef = useRef(send)
  sendRef.current = send

  // A passage chosen with "提问" joins the ones gathered above the box, and the cursor goes to the box;
  // or the question is asked at once, with everything gathered so far.
  useEffect(() => {
    if (!quote) return
    if (quote.send) sendRef.current([quote.item])
    else {
      setQuoted((all) => [...all, quote.item])
      boxRef.current?.focus()
    }
  }, [quote])

  // Questions belong to a page: passages gathered on one page are not carried to the next. What was typed stays.
  useEffect(() => setQuoted([]), [page])

  const empty = !text.trim() && quoted.length === 0 && attachments.images.length === 0
  // A waiting question is shown on its own page only.
  const here = waiting.filter((item) => item.page === page && item.docKey === docKey)
  return (
    <footer className="composer">
      {canWrite && cacheNote}
      {here.map((item) => (
        <div className="ask-waiting" key={item.id}>
          <Icon name="clock" size={14} />
          <span className="ask-waiting-text" title={item.question}>
            {item.question || item.quoted.map((q) => q.note || t('“{text}”', { text: inlineQuote(q.quote) })).join(' ') || t('图片')}
          </span>
          <IconButton icon="pencil" label={t('放回输入框修改')} onClick={() => giveBack([item])} />
          <IconButton icon="x" label={t('取消这个问题')} onClick={() => setWaiting((all) => all.filter((each) => each.id !== item.id))} />
        </div>
      ))}
      <div className="input-box" onDrop={canWrite ? attachments.onDrop : undefined} onDragOver={canWrite ? attachments.onDragOver : undefined}>
        <div className="input-main">
          <QuoteChips items={quoted} onRemove={(i) => setQuoted((all) => all.filter((_, at) => at !== i))} />
          <ImageStrip images={attachments.images} onRemove={attachments.remove} />
          <textarea
            ref={boxRef}
            rows={1}
            value={text}
            placeholder={hint}
            disabled={!canWrite}
            onChange={(e) => setText(e.target.value)}
            onPaste={attachments.onPaste}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                send()
              }
            }}
            aria-label={t('提问')}
          />
        </div>
        {/* Below the text, which has the full width: the model in use on the left, sending on the right. */}
        <div className="input-bar">
          {picker}
          <span className="input-tools">
            {cacheIndicator}
            {answering && (
              <button
                className="send stop"
                onClick={onStop}
                aria-label={t('停止回答')}
                title={t('停止回答（已输出的内容会保留）')}
              >
                <Icon name="stop" size={14} />
              </button>
            )}
            {/* Beside the stop button only when there is something to send after the answer. */}
            {(!answering || (canAsk && !empty)) && (
              <button className="send" onClick={() => send()} disabled={!canAsk || empty} aria-label={t('发送')} title={!canAsk ? hint : ready(page) ? undefined : t('排队，轮到时自动发送')}>
                <Icon name="arrow-up" size={16} />
              </button>
            )}
          </span>
        </div>
      </div>
    </footer>
  )
}
