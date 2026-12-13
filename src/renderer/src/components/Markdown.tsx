import { memo } from 'react'
import ReactMarkdown from 'react-markdown'
import rehypeKatex from 'rehype-katex'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import { normalizeMath, splitLooseStrong, splitUnfinishedMath } from '../markdown'

// A formula KaTeX cannot parse is shown as its LaTeX source in red instead of failing the whole reply.
// Tables, strikethrough, task lists and bare links. A single "~" stays plain text: it is common in
// ordinary writing ("3~5 次") and must not strike things through.
const GFM_OPTIONS = { singleTilde: false }

const KATEX_OPTIONS = { throwOnError: false, errorColor: '#B42318' }

interface MdNode {
  type: string
  value?: string
  children?: MdNode[]
}

/** Node types whose text must be left exactly as written. */
const VERBATIM = new Set(['code', 'inlineCode', 'math', 'inlineMath'])

/** Turns `**bold**` that the parser left as plain text (see splitLooseStrong) into real bold. */
function remarkLooseStrong() {
  const walk = (node: MdNode): void => {
    if (!node.children) return
    const next: MdNode[] = []
    for (const child of node.children) {
      if (child.type === 'text' && child.value?.includes('**')) {
        for (const part of splitLooseStrong(child.value)) {
          const text: MdNode = { type: 'text', value: part.text }
          next.push(part.strong ? { type: 'strong', children: [text] } : text)
        }
      } else {
        if (!VERBATIM.has(child.type)) walk(child)
        next.push(child)
      }
    }
    node.children = next
  }
  return (tree: MdNode): void => walk(tree)
}

export const Markdown = memo(function Markdown({ text, streaming = false }: { text: string; streaming?: boolean }) {
  const normalized = normalizeMath(text)
  const { ready, pending } = streaming ? splitUnfinishedMath(normalized) : { ready: normalized, pending: '' }
  return (
    <div className="markdown">
      <ReactMarkdown remarkPlugins={[[remarkGfm, GFM_OPTIONS], remarkMath, remarkLooseStrong]} rehypePlugins={[[rehypeKatex, KATEX_OPTIONS]]}>
        {ready}
      </ReactMarkdown>
      {pending && <p className="pending-math">{pending}</p>}
    </div>
  )
})
