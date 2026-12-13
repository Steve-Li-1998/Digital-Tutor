import React, { useEffect, useRef, useState, type ReactNode } from 'react'
import type { ImageAttachment, PageView, QaView, ReplyView } from '../../../shared/types'
import { imageFiles, sameImages, toAttachment } from '../images'
import { ImageStrip } from './ImageStrip'
import { Icon } from './Icon'
import { inlineQuote, selectionToText, splitQuote, withQuote } from '../quote'
import { Markdown } from './Markdown'
import { SelectionToolbar } from './SelectionToolbar'

export interface LiveReply extends ReplyView {
  page: number
}

export interface LiveQuestion extends LiveReply {
  question: string
  questionImages: ImageAttachment[]
}

interface Props {
  page: number
  numPages: number
  /** Stored explanation of the current page, if generated. */
  explanation: PageView | undefined
  /** Explanation being streamed right now (any page). */
  liveTrunk: LiveReply | null
  generated: number
  generationDone: boolean
  qa: QaView[]
  liveQuestion: LiveQuestion | null
  askError: string | null
  canAsk: boolean
  askHint: string
  onAsk: (text: string, images: ImageAttachment[]) => Promise<boolean>
  /** Whether the thread can be changed right now (not read-only, nothing being answered). */
  canEdit: boolean
  onRegenerate: (answerId: string) => void
  onEditQuestion: (questionId: string, text: string, images: ImageAttachment[]) => void
  onDeleteQuestion: (questionId: string) => void
  /** Banner shown above the content (errors, read-only notice). */
  notice: ReactNode
  /** The configuration / model switch shown under the question box. */
  picker: ReactNode
  /** The prompt-cache clock shown next to the send button. */
  cacheIndicator: ReactNode
  /** A selection (from this column or from the PDF) to put into the question box as a quote. */
  quote: { n: number; text: string } | null
  onQuote: (text: string) => void
}

/**
 * Everything about the current page in one column: its explanation first,
 * then the questions asked about it and their answers.
 */
export function AiPanel(props: Props) {
  const { page, numPages, generated, generationDone, qa, liveQuestion } = props
  const scrollRef = useRef<HTMLDivElement>(null)
  const liveHere = liveQuestion && liveQuestion.page === page ? liveQuestion : null

  // Ctrl+C on a selection with formulas copies their LaTeX source, like the toolbar does.
  const onCopy = (event: React.ClipboardEvent): void => {
    const selection = window.getSelection()
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) return
    const range = selection.getRangeAt(0)
    if (!range.cloneContents().querySelector('.katex') && !(range.commonAncestorContainer.parentElement?.closest('.katex'))) return
    event.preventDefault()
    event.clipboardData.setData('text/plain', selectionToText(range))
  }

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
  }, [asking, liveHere?.text, liveHere?.thinking, qa.length])

  const onScroll = (): void => {
    const el = scrollRef.current
    if (el) follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
  }

  return (
    <aside className="ai">
      <header className="ai-head">
        <span className="pill">第 {page} 页</span>
        {!generationDone && numPages > 0 && (
          <div className="gen-status" role="status">
            <Icon name="loader" size={14} spin />
            <span>
              讲解生成中 {generated} / {numPages}
            </span>
            <span className="bar">
              <span style={{ width: `${(generated / numPages) * 100}%` }} />
            </span>
          </div>
        )}
      </header>

      <div className="ai-body" ref={scrollRef} onScroll={onScroll} onCopy={onCopy}>
        {props.notice}
        <Explain {...props} />
        <Qa
          page={page}
          qa={qa}
          live={liveHere}
          error={props.askError}
          canEdit={props.canEdit}
          onRegenerate={props.onRegenerate}
          onEditQuestion={props.onEditQuestion}
          onDeleteQuestion={props.onDeleteQuestion}
        />
      </div>

      <SelectionToolbar containerRef={scrollRef} scope=".markdown" canAsk={props.canAsk} onAsk={props.onQuote} />

      <Composer
        page={page}
        canAsk={props.canAsk}
        hint={props.askHint}
        onAsk={props.onAsk}
        picker={props.picker}
        cacheIndicator={props.cacheIndicator}
        quote={props.quote}
      />
    </aside>
  )
}

function Explain({ page, explanation, liveTrunk, generated }: Props) {
  // Keyed by page so one page's folded/unfolded thinking does not carry over to the next.
  if (explanation) return <Reply key={page} reply={explanation} actions={<CopyButton text={explanation.text} />} />
  if (liveTrunk && liveTrunk.page === page) return <Reply key={page} reply={liveTrunk} streaming />
  // Pages before this one that still have to be explained first.
  const ahead = page - generated - 1
  return (
    <div className="placeholder">
      <Icon name="loader" size={18} spin />
      <p>这一页的讲解还没有生成。</p>
      <p className="muted">{ahead > 0 ? `前面还有 ${ahead} 页在排队，会按顺序自动生成。` : '马上开始。'}</p>
    </div>
  )
}

interface QaProps {
  page: number
  qa: QaView[]
  live: LiveQuestion | null
  error: string | null
  canEdit: boolean
  onRegenerate: (answerId: string) => void
  onEditQuestion: (questionId: string, text: string, images: ImageAttachment[]) => void
  onDeleteQuestion: (questionId: string) => void
}

function Qa({ page, qa, live, error, canEdit, onRegenerate, onEditQuestion, onDeleteQuestion }: QaProps) {
  if (qa.length === 0 && !live) return error ? <p className="error-text">{error}</p> : null
  return (
    <section className="qa" aria-label="这一页的问答">
      <h3 className="qa-title">这一页的问答</h3>
      {qa.map((message) =>
        message.role === 'user' ? (
          <Question
            key={message.id}
            message={message}
            canEdit={canEdit}
            onEdit={(text, images) => onEditQuestion(message.id, text, images)}
            onDelete={() => onDeleteQuestion(message.id)}
          />
        ) : (
          <Reply
            key={message.id}
            reply={message}
            actions={
              <>
                <IconButton icon="redo" label="重新生成这个回答" disabled={!canEdit} onClick={() => onRegenerate(message.id)} />
                <CopyButton text={message.text} />
              </>
            }
          />
        ),
      )}
      {live && (
        <>
          {(live.question || live.questionImages.length > 0) && (
            <div className="question">
              <QuestionBody text={live.question} images={live.questionImages} />
            </div>
          )}
          <Reply key={`live-${page}`} reply={live} streaming />
        </>
      )}
      {error && <p className="error-text">{error}</p>}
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
  message, canEdit, onEdit, onDelete,
}: {
  message: QaView
  canEdit: boolean
  onEdit: (text: string, images: ImageAttachment[]) => void
  onDelete: () => void
}) {
  const original = message.images ?? []
  const parts = splitQuote(message.text)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(parts.body)
  const [quoted, setQuoted] = useState(parts.quote)
  const attachments = useAttachments(original)

  if (editing) {
    const text = withQuote(quoted, draft.trim())
    const empty = !text && attachments.images.length === 0
    const submit = (): void => {
      if (empty) return
      setEditing(false)
      if (text !== message.text || !sameImages(attachments.images, original)) onEdit(text, attachments.images)
    }
    return (
      <div className="question-edit" onDrop={attachments.onDrop} onDragOver={attachments.onDragOver}>
        <ImageStrip images={attachments.images} onRemove={attachments.remove} />
        {quoted && <QuoteChip text={quoted} onRemove={() => setQuoted('')} />}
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
          aria-label="修改问题"
        />
        <div className="question-edit-actions">
          <button className="secondary" onClick={() => setEditing(false)}>
            取消
          </button>
          <button className="primary small" onClick={submit} disabled={empty}>
            重新提问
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
        <IconButton
          icon="pencil"
          label="修改问题"
          disabled={!canEdit}
          onClick={() => {
            setDraft(parts.body)
            setQuoted(parts.quote)
            attachments.setImages(original)
            setEditing(true)
          }}
        />
        <CopyButton text={message.text} />
        <IconButton icon="x" label="删除这个问题" disabled={!canEdit} onClick={onDelete} />
      </div>
    </div>
  )
}

/** A question as shown in its bubble: attached images, the quoted passage (if it opens with one), then the question. */
function QuestionBody({ text, images }: { text: string; images: ImageAttachment[] }) {
  const { quote, body } = splitQuote(text)
  return (
    <>
      <ImageStrip images={images} />
      {quote && <QuoteChip text={quote} />}
      {quote ? body : text}
    </>
  )
}

/**
 * A quoted passage: a reply arrow and the text, with formulas rendered. Above
 * the question box it is one line with an "x"; inside a sent question it is shown in full.
 */
function QuoteChip({ text, onRemove }: { text: string; onRemove?: () => void }) {
  const oneLine = onRemove !== undefined
  return (
    <div className={oneLine ? 'quote-chip one-line' : 'quote-chip'}>
      <Icon name="reply" size={15} />
      <Markdown text={oneLine ? `“${inlineQuote(text)}”` : text} />
      {onRemove && (
        <button className="quote-remove" onClick={onRemove} aria-label="移除引用" title="移除引用">
          <Icon name="x" size={13} />
        </button>
      )}
    </div>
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
  const label = copied ? '已复制' : '复制'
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

function Reply({ reply, streaming = false, actions }: { reply: ReplyView; streaming?: boolean; actions?: ReactNode }) {
  const thinkingOnly = streaming && !reply.text
  // The thinking summary is shown while the model is still thinking and folds
  // away by itself once the answer starts. After that the reader decides.
  const [showThinking, setShowThinking] = useState(thinkingOnly)
  useEffect(() => setShowThinking(thinkingOnly), [thinkingOnly])
  return (
    <article className="reply">
      {reply.thinking && (
        <details className="thinking" open={showThinking} onToggle={(e) => setShowThinking(e.currentTarget.open)}>
          <summary>
            {thinkingOnly && <Icon name="loader" size={13} spin />}
            {thinkingOnly ? '正在思考…' : '思考过程'}
          </summary>
          <Markdown text={reply.thinking} streaming={streaming} />
        </details>
      )}
      {!reply.thinking && thinkingOnly && (
        <p className="muted with-icon">
          <Icon name="loader" size={13} spin /> 正在思考…
        </p>
      )}
      {reply.text && <Markdown text={reply.text} streaming={streaming} />}
      {!streaming && (reply.model || actions) && (
        <div className="reply-foot">
          {actions && <div className="msg-actions">{actions}</div>}
          {reply.model && <span className="reply-model">由 {reply.model} 生成</span>}
        </div>
      )}
    </article>
  )
}

function Composer({
  page, canAsk, hint, onAsk, picker, cacheIndicator, quote,
}: {
  page: number
  canAsk: boolean
  hint: string
  onAsk: Props['onAsk']
  picker: ReactNode
  cacheIndicator: ReactNode
  /** A quote to put into the box; `n` changes each time, so the same text can be quoted twice. */
  quote: { n: number; text: string } | null
}) {
  const [text, setText] = useState('')
  const [quoted, setQuoted] = useState('')
  const attachments = useAttachments()
  const boxRef = useRef<HTMLTextAreaElement>(null)

  // A selection chosen with "提问" becomes the quote above the box; the cursor goes to the box.
  useEffect(() => {
    if (!quote) return
    setQuoted(quote.text)
    boxRef.current?.focus()
  }, [quote])

  const empty = !text.trim() && !quoted && attachments.images.length === 0
  const send = async (): Promise<void> => {
    const question = text.trim()
    const images = attachments.images
    const quotedNow = quoted
    if (empty || !canAsk) return
    setText('')
    setQuoted('')
    attachments.setImages([])
    const ok = await onAsk(withQuote(quotedNow, question), images)
    // Give the question back if it could not be sent.
    if (!ok) {
      setText((current) => current || question)
      setQuoted((current) => current || quotedNow)
      attachments.setImages((current) => (current.length ? current : images))
    }
  }
  return (
    <footer className="composer">
      <div className="input-box" onDrop={canAsk ? attachments.onDrop : undefined} onDragOver={canAsk ? attachments.onDragOver : undefined}>
        <div className="input-main">
          {quoted && <QuoteChip text={quoted} onRemove={() => setQuoted('')} />}
          <ImageStrip images={attachments.images} onRemove={attachments.remove} />
          <textarea
            ref={boxRef}
            rows={1}
            value={text}
            placeholder={canAsk ? `就第 ${page} 页提问，可以粘贴图片…` : hint}
            disabled={!canAsk}
            onChange={(e) => setText(e.target.value)}
            onPaste={attachments.onPaste}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void send()
              }
            }}
            aria-label="提问"
          />
        </div>
        {cacheIndicator}
        <button className="send" onClick={() => void send()} disabled={!canAsk || empty} aria-label="发送">
          <Icon name="arrow-up" size={16} />
        </button>
      </div>
      {picker}
    </footer>
  )
}
