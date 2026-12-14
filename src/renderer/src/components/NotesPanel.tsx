import { useRef, useState } from 'react'
import { insertLink } from '../pageLink'
import { Icon } from './Icon'
import { Markdown } from './Markdown'
import { t } from '../i18n'

interface Props {
  /** The notes as Markdown. */
  text: string
  onChange: (text: string) => void
  /** The page being read, for the button that links to it. */
  page: number
  /** Name of the notes file, shown so the reader knows where the notes are. */
  fileName: string
  /** Set while the model is answering: it may be changing the notes, so typing waits. */
  locked: boolean
  /** A message about the last save, when there is something to say. */
  notice: string | null
}

/** The reader's notes for the open PDF: shown as rendered Markdown, edited as plain Markdown. */
export function NotesPanel({ text, onChange, page, fileName, locked, notice }: Props) {
  const [editing, setEditing] = useState(false)
  const editor = useRef<HTMLTextAreaElement>(null)

  // Puts a link where the caret is and leaves the caret ready to go on typing.
  const insert = (link: { page: number } | 'web'): void => {
    const area = editor.current
    if (!area) return
    const made = insertLink(text, area.selectionStart, area.selectionEnd, link)
    onChange(made.text)
    requestAnimationFrame(() => {
      area.focus()
      area.setSelectionRange(made.select[0], made.select[1])
    })
  }
  const empty = text.trim() === ''
  return (
    <div className="notes">
      <div className="notes-bar">
        <span className="muted notes-file" title={fileName}>
          {fileName}
        </span>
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
          <button className="secondary" disabled={locked} onClick={() => insert({ page })} title={t('插入一个跳到当前页的链接')}>
            <Icon name="book" size={13} />
            {t('链接到第 {page} 页', { page })}
          </button>
          <button className="secondary" disabled={locked} onClick={() => insert('web')} title={t('插入一个网页链接；选中文字后点击会把它变成链接')}>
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
          readOnly={locked}
          onChange={(e) => onChange(e.target.value)}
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
      {editing && locked && <p className="notes-notice">{t('AI 正在回答，可能会修改笔记，回答结束后才能继续编辑。')}</p>}
    </div>
  )
}
