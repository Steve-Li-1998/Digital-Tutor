/** `list` with the item `id` at place `index`, the others keeping their order. The same list if nothing moves. */
export function moved<T extends { id: string }>(list: T[], id: string, index: number): T[] {
  const from = list.findIndex((item) => item.id === id)
  const to = Math.min(list.length - 1, Math.max(0, index))
  if (from < 0 || from === to) return list
  const rest = list.filter((item) => item.id !== id)
  return [...rest.slice(0, to), list[from], ...rest.slice(to)]
}
