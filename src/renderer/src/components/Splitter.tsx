import { t } from '../i18n'

interface Props {
  /** What is being resized, for screen readers and the tooltip. */
  label: string
  /** Called while dragging with the pointer's horizontal position in the window. */
  onDrag: (clientX: number) => void
  /** Double-click puts the width back to its default. */
  onReset: () => void
}

/** The thin line between two columns that can be dragged sideways to change their widths. */
export function Splitter({ label, onDrag, onReset }: Props) {
  // The drag is followed on the window, not on the line itself: the line moves as the columns change, and
  // the pointer is over the PDF or the text most of the time.
  const start = (event: React.PointerEvent): void => {
    if (event.button !== 0) return
    // No text selection and no native drag while the columns are being resized.
    event.preventDefault()
    document.body.classList.add('resizing')
    const move = (e: PointerEvent): void => onDrag(e.clientX)
    const stop = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
      window.removeEventListener('blur', stop)
      document.body.classList.remove('resizing')
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
    window.addEventListener('blur', stop)
  }
  return (
    <div
      className="splitter"
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      title={t('{label}（拖动调整，双击恢复默认）', { label })}
      onPointerDown={start}
      onMouseDown={(event) => event.preventDefault()}
      onDoubleClick={onReset}
    />
  )
}
