/** A node of the Markdown tree, as far as the app's own steps look at it. */
export interface MdNode {
  type: string
  value?: string
  url?: string
  /** Of a list: whether it is numbered, and from where. */
  ordered?: boolean | null
  start?: number | null
  data?: { hName?: string; hProperties?: Record<string, unknown> }
  children?: MdNode[]
}

/** Node types whose text must be left exactly as written. */
export const VERBATIM = new Set(['code', 'inlineCode', 'math', 'inlineMath'])

/** The tags that only change how a stretch of a line looks. They take effect in pairs. */
const INLINE = /^<(\/?)(sub|sup|kbd|mark|u)>$/i
const BREAK = /^<br\s*\/?>$/i
/** A part that folds away, and the line it is headed by. Each tag stands alone (see `spacedDetails`). */
const OPEN = /^<details(\s+open)?\s*>$/i
const CLOSE = /^<\/details\s*>$/i
const HEAD = /^<summary>$/i
const HEAD_END = /^<\/summary>$/i

const element = (name: string, children: MdNode[], properties?: Record<string, unknown>): MdNode => ({
  type: 'tag',
  data: { hName: name, ...(properties ? { hProperties: properties } : {}) },
  children,
})

const written = (node: MdNode): string => (node.type === 'html' ? (node.value ?? '').trim() : '')

/** Where the tag opened at `from` is closed among the nodes after it, or -1. `step` says what a node does to the depth. */
function closing(nodes: MdNode[], from: number, step: (node: MdNode) => number): number {
  let depth = 1
  for (let i = from + 1; i < nodes.length; i++) {
    depth += step(nodes[i])
    if (depth === 0) return i
  }
  return -1
}

function inLine(nodes: MdNode[]): MdNode[] {
  const out: MdNode[] = []
  for (let i = 0; i < nodes.length; i++) {
    const tag = written(nodes[i])
    if (BREAK.test(tag)) {
      out.push({ type: 'break' })
      continue
    }
    const open = INLINE.exec(tag)
    if (open && !open[1]) {
      const name = open[2].toLowerCase()
      const end = closing(nodes, i, (node) => {
        const other = INLINE.exec(written(node))
        return other && other[2].toLowerCase() === name ? (other[1] ? -1 : 1) : 0
      })
      if (end >= 0) {
        out.push(element(name, inLine(nodes.slice(i + 1, end))))
        i = end
        continue
      }
    }
    out.push(nodes[i])
  }
  return out
}

function folded(nodes: MdNode[], unfinished: boolean): MdNode[] {
  const out: MdNode[] = []
  for (let i = 0; i < nodes.length; i++) {
    const open = OPEN.exec(written(nodes[i]))
    if (!open) {
      out.push(nodes[i])
      continue
    }
    const end = closing(nodes, i, (node) => (OPEN.test(written(node)) ? 1 : CLOSE.test(written(node)) ? -1 : 0))
    if (end < 0 && !unfinished) {
      out.push(nodes[i])
      continue
    }
    const stop = end < 0 ? nodes.length : end
    let inside = nodes.slice(i + 1, stop)
    let summary: MdNode[] = []
    if (inside[0] && HEAD.test(written(inside[0]))) {
      const headEnd = inside.findIndex((node) => HEAD_END.test(written(node)))
      if (headEnd >= 0 || unfinished) {
        const title = inside.slice(1, headEnd < 0 ? inside.length : headEnd)
        inside = headEnd < 0 ? [] : inside.slice(headEnd + 1)
        // A heading of one paragraph stands on the line of the triangle.
        summary = [element('summary', title.length === 1 && title[0].type === 'paragraph' ? (title[0].children ?? []) : title)]
      }
    }
    out.push(element('details', [...summary, ...folded(inside, unfinished)], open[1] ? { open: true } : undefined))
    i = stop
  }
  return out
}

/**
 * Of the HTML a model writes, a few tags that do no harm are shown as what they mean: `<details>` with its
 * `<summary>` as a part that folds away, `<br>` as a line break, and `<sub>`, `<sup>`, `<kbd>`, `<mark>` and `<u>`
 * around a stretch of a line. All other HTML stays text, and so does one of these that is never closed, apart
 * from a `<details>` in a reply still being written (`unfinished`).
 */
export function remarkTags(unfinished: boolean) {
  const walk = (node: MdNode): void => {
    if (!node.children) return
    for (const child of node.children) if (!VERBATIM.has(child.type)) walk(child)
    node.children = folded(inLine(node.children), unfinished)
  }
  return () => (tree: MdNode): void => walk(tree)
}
