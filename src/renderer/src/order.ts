/** `list` with the item `id` at place `index`, the others keeping their order. The same list if nothing moves. */
export function moved<T extends { id: string }>(list: T[], id: string, index: number): T[] {
  const from = list.findIndex((item) => item.id === id)
  const to = Math.min(list.length - 1, Math.max(0, index))
  if (from < 0 || from === to) return list
  const rest = list.filter((item) => item.id !== id)
  return [...rest.slice(0, to), list[from], ...rest.slice(to)]
}

/**
 * Follows a row that is dragged up or down its list, from the press on it. The row takes its new place at
 * once, as soon as the pointer is past the middle of a neighbour: `place` is told where it belongs now, counted
 * among the rows (`.profile-item`, each with its id in `data-id`) of the list. Followed on the window, as the
 * pointer may leave the list. `start` comes with the first real move: a click with a slightly unsteady hand is
 * still a click.
 */
export function followDrag(event: { button: number; clientY: number }, id: string, list: () => HTMLElement | null, on: { start(): void; place(index: number): void; stop(): void }): void {
  if (event.button !== 0) return
  const startY = event.clientY
  let dragging = false
  const move = (e: PointerEvent): void => {
    if (!dragging && Math.abs(e.clientY - startY) < 5) return
    if (!dragging) {
      dragging = true
      on.start()
    }
    const others = [...(list()?.querySelectorAll<HTMLElement>('.profile-item') ?? [])].filter((row) => row.dataset.id !== id)
    const above = others.filter((row) => {
      const { top, height } = row.getBoundingClientRect()
      return top + height / 2 < e.clientY
    })
    on.place(above.length)
  }
  const stop = (): void => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', stop)
    window.removeEventListener('pointercancel', stop)
    window.removeEventListener('blur', stop)
    on.stop()
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', stop)
  window.addEventListener('pointercancel', stop)
  window.addEventListener('blur', stop)
}
