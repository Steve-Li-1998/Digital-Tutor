import React, { useRef, useState } from 'react'
import { changeEnd } from '../notesHistory'
import { insertLink } from '../pageLink'
import { Icon } from './Icon'
import { Markdown } from './Markdown'
import { t } from '../i18n'

interface Props {
  /** The notes as Markdown. */
  text: string
  /** `typed`: letter by letter, not by a button. */
  onChange: (text: string, typed: boolean) => void
  /** Take the last change back, or make it again; the notes as they are then. Null when there is none. */
  onUndo: (() => string) | null
  onRedo: (() => string) | null
  /** The page being read, for the button that links to it. */
  page: number
  /** Name of the notes file, shown so the reader knows where the notes are. */
  fileName: string
  /** A message about the last save, when there is something to say. */
  notice: string | null
}

/** The reader's notes for the open PDF: shown as rendered Markdown, edited as plain Markdown. */
export function NotesPanel({ text, onChange, onUndo, onRedo, page, fileName, notice }: Props) {
  const [editing, setEditing] = useState(false)
  const editor = useRef<HTMLTextAreaElement>(null)

  // Puts a link where the caret is and leaves the caret ready to go on typing.
  const insert = (link: { page: number } | 'web'): void => {
    const area = editor.current
    if (!area) return
    const made = insertLink(text, area.selectionStart, area.selectionEnd, link)
    onChange(made.text, false)
    requestAnimationFrame(() => {
      area.focus()
      area.setSelectionRange(made.select[0], made.select[1])
    })
  }
  const step = (run: (() => string) | null): void => {
    if (!run) return
    const caret = changeEnd(text, run())
    requestAnimationFrame(() => {
      const area = editor.current
      if (!area) return
      area.setSelectionRange(caret, caret)
      // Taking the focus anew scrolls to the caret.
      area.blur()
      area.focus()
    })
  }
  // The box's own undo knows nothing of the links put in by a button, nor of the model's changes.
  const onKeyDown = (event: React.KeyboardEvent): void => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.nativeEvent.isComposing) return
    const key = event.key.toLowerCase()
    if (key !== 'z' && key !== 'y') return
    event.preventDefault()
    step(key === 'y' || event.shiftKey ? onRedo : onUndo)
  }
  const empty = text.trim() === ''
  return (
    <div className="notes">
      <div className="notes-bar">
        <span className="muted notes-file" title={fileName}>
          {fileName}
        </span>
        <div className="notes-steps">
          <button className="icon-btn small" disabled={!onUndo} onClick={() => step(onUndo)} aria-label={t('撤销')} title={t('撤销')}>
            <Icon name="undo-step" size={15} />
          </button>
          <button className="icon-btn small" disabled={!onRedo} onClick={() => step(onRedo)} aria-label={t('重做')} title={t('重做')}>
            <Icon name="redo-step" size={15} />
          </button>
        </div>
        <div className="tabs" role="tablist" aria-label={t('笔记的显示方式')}>
          <button role="tab" aria-selected={!editing} className={editing ? 'tab' : 'tab on'} onClick={() => setEditing(false)}>
            {t('预览')}
          </button>
          <button role="tab" aria-selected={editing} className={editing ? 'tab on' : 'tab'} onClick={() => setEditing(true)}>
            <Icon name="pencil" size={13} />
            {t('编辑')}
          </button>
        </div>
      </div>
      {editing && (
        <div className="notes-tools">
          <button className="secondary" onClick={() => insert({ page })} title={t('插入一个跳到当前页的链接')}>
            <Icon name="book" size={13} />
            {t('链接到第 {page} 页', { page })}
          </button>
          <button className="secondary" onClick={() => insert('web')} title={t('插入一个网页链接；选中文字后点击会把它变成链接')}>
            <Icon name="globe" size={13} />
            {t('网页链接')}
          </button>
        </div>
      )}
      {notice && <p className="notes-notice">{notice}</p>}
      {editing ? (
        <textarea
          className="notes-editor"
          ref={editor}
          value={text}
          onChange={(e) => onChange(e.target.value, true)}
          onKeyDown={onKeyDown}
          placeholder={t('用 Markdown 写笔记，公式用 $...$ 和 $$...$$，[第 3 页](#page=3) 是跳到课件第 3 页的链接。也可以在提问框里让 AI 把内容记到笔记里。')}
          spellCheck={false}
          aria-label={t('笔记内容')}
        />
      ) : empty ? (
        <div className="notes-empty muted">
          <p>{t('还没有笔记。')}</p>
          <p>{t('点“编辑”自己写，或者在下面的提问框里让 AI 帮你记，例如“把这一页的要点记到笔记里”。')}</p>
        </div>
      ) : (
        <div className="notes-view">
          <Markdown text={text} />
        </div>
      )}
    </div>
  )
}
