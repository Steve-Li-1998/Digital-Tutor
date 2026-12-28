import { LESSON_PAGE, type NotesChange } from '../../../shared/types'
import { Icon } from './Icon'
import { t } from '../i18n'

/**
 * A change the model wants to make to the notes, for the reader to allow or not. It stands above the box for
 * questions, whatever page or tab is shown: the answer does not go on before it is decided.
 */
export function NotesApproval({ page, change, onDecide }: { page: number; change: NotesChange; onDecide: (approved: boolean) => void }) {
  return (
    <section className="approval" aria-label={t('批准笔记的修改')}>
      <p className="approval-title with-icon">
        <Icon name="pencil" size={14} />
        {change.action === 'append' ? t('AI 想在笔记末尾添加内容') : t('AI 想修改笔记')}
        <span className="muted">{page === LESSON_PAGE ? t('课堂上') : t('第 {page} 页的回答', { page })}</span>
      </p>
      <div className="diff" tabIndex={0}>
        {change.hunks.map((hunk, i) => (
          <div className="diff-hunk" key={i}>
            {hunk.heading && <p className="diff-heading">{hunk.heading}</p>}
            {hunk.lines.map((line, at) => (
              <div key={at} className={line.op === '+' ? 'diff-line added' : line.op === '-' ? 'diff-line removed' : 'diff-line'}>
                <span className="diff-op">{line.op === '-' ? '−' : line.op}</span>
                <span className="diff-text">{line.text}</span>
              </div>
            ))}
          </div>
        ))}
      </div>
      <div className="approval-foot">
        <span className="muted">{page === LESSON_PAGE ? t('想说明怎么改，直接说出来或者打字。') : t('想说明怎么改，先在下面发送，再点拒绝。')}</span>
        <button className="secondary" onClick={() => onDecide(false)}>
          {t('拒绝')}
        </button>
        <button className="primary small" onClick={() => onDecide(true)}>
          {t('批准')}
        </button>
      </div>
    </section>
  )
}
