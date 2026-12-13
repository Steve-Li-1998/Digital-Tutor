import { memo } from 'react'
import ReactMarkdown from 'react-markdown'
import rehypeKatex from 'rehype-katex'
import remarkMath from 'remark-math'
import { normalizeMath, splitUnfinishedMath } from '../markdown'

// A formula KaTeX cannot parse is shown as its LaTeX source in red instead of failing the whole reply.
const KATEX_OPTIONS = { throwOnError: false, errorColor: '#B42318' }

export const Markdown = memo(function Markdown({ text, streaming = false }: { text: string; streaming?: boolean }) {
  const normalized = normalizeMath(text)
  const { ready, pending } = streaming ? splitUnfinishedMath(normalized) : { ready: normalized, pending: '' }
  return (
    <div className="markdown">
      <ReactMarkdown remarkPlugins={[remarkMath]} rehypePlugins={[[rehypeKatex, KATEX_OPTIONS]]}>
        {ready}
      </ReactMarkdown>
      {pending && <p className="pending-math">{pending}</p>}
    </div>
  )
})
