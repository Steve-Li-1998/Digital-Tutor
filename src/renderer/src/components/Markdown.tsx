import { isValidElement, memo, useContext, useEffect, useRef, useState, type ComponentProps } from 'react'
import { MermaidDiagram } from './Mermaid'
import { SvgFigure, svgIn } from './Svg'
import { HtmlDemo, htmlDocumentIn } from './HtmlDemo'
import { Icon } from './Icon'
import ReactMarkdown from 'react-markdown'
import rehypeKatex from 'rehype-katex'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import type { Source } from '../../../shared/types'
import { PageLinkContext, pageOfLink } from '../pageLink'
import { t } from '../i18n'
import { normalizeMath, siteName, splitCitations, splitLooseStrong, splitUnfinishedMath } from '../markdown'

// A formula KaTeX cannot parse is shown as its LaTeX source in red instead of failing the whole reply.
// Tables, strikethrough, task lists and bare links. A single "~" stays plain text: it is common in
// ordinary writing ("3~5 次") and must not strike things through.
const GFM_OPTIONS = { singleTilde: false }

const KATEX_OPTIONS = { throwOnError: false, errorColor: '#B42318' }

interface MdNode {
  type: string
  value?: string
  url?: string
  data?: { hProperties?: Record<string, unknown> }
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

/**
 * Turns the `[3]` a reply cites a web source with into a small link to it, labelled with the site's name.
 * Code and formulas are left alone, and so is any number that is not one of the reply's sources.
 */
function remarkCitations(sources: Source[]) {
  const byId = new Map(sources.map((source) => [source.id, source]))
  const known = new Set(byId.keys())
  const walk = (node: MdNode): void => {
    if (!node.children) return
    const next: MdNode[] = []
    for (const child of node.children) {
      if (child.type === 'text' && child.value?.includes('[')) {
        for (const part of splitCitations(child.value, known)) {
          if ('text' in part) {
            next.push({ type: 'text', value: part.text })
            continue
          }
          const source = byId.get(part.cite)!
          next.push({
            type: 'link',
            url: source.url,
            data: { hProperties: { className: ['cite'], target: '_blank', rel: 'noreferrer', title: source.title === source.url ? source.url : `${source.title}\n${source.url}` } },
            children: [{ type: 'text', value: siteName(source.url) }],
          })
        }
      } else {
        // A link's own text is not a place for citations.
        if (!VERBATIM.has(child.type) && child.type !== 'link') walk(child)
        next.push(child)
      }
    }
    node.children = next
  }
  return () => (tree: MdNode): void => walk(tree)
}

/**
 * A link in rendered Markdown. One to a page of the PDF (`#page=3`) shows that page; one to a web page
 * opens in the browser. Anything else goes nowhere: the app never navigates away from itself.
 */
function Link({ href, children, node: _node, ...rest }: ComponentProps<'a'> & { node?: unknown }) {
  const goto = useContext(PageLinkContext)
  const page = pageOfLink(href)
  if (page !== null) {
    return (
      <a
        {...rest}
        href={href}
        className="page-link"
        title={t('跳到第 {page} 页', { page })}
        onClick={(event) => {
          event.preventDefault()
          goto(page)
        }}
      >
        {children}
      </a>
    )
  }
  const external = /^https?:/i.test(href ?? '')
  return (
    <a {...rest} href={href} {...(external ? { target: '_blank', rel: 'noreferrer' } : { onClick: (event) => event.preventDefault() })}>
      {children}
    </a>
  )
}

/** The text of a code block's `<code>` child when the block is written in `language`, otherwise null. */
function codeIn(children: React.ReactNode, language: string): string | null {
  if (!isValidElement<{ className?: string; children?: unknown }>(children)) return null
  if (!String(children.props.className ?? '').split(' ').includes(`language-${language}`)) return null
  return String(children.props.children ?? '').replace(/\n$/, '')
}

/** The language a code block says it is written in (`matlab` for a block opened with ```matlab), or null when it names none. */
function languageOf(children: React.ReactNode): string | null {
  if (!isValidElement<{ className?: string }>(children)) return null
  const named = String(children.props.className ?? '').split(' ').find((c) => c.startsWith('language-'))
  return named ? named.slice('language-'.length) || null : null
}

/** A fenced block: a Mermaid diagram or an SVG drawing is drawn, a whole HTML page is run, anything else is shown as code. */
function Fence(props: ComponentProps<'pre'> & { node?: unknown }) {
  const code = <CodeBlock {...props} />
  const diagram = codeIn(props.children, 'mermaid')
  if (diagram !== null) return <MermaidDiagram code={diagram} fallback={code} />
  // Models label a drawing `svg`, or `xml` / `html` for the same text.
  const markup = codeIn(props.children, 'svg') ?? codeIn(props.children, 'xml') ?? codeIn(props.children, 'html')
  const svg = markup === null ? null : svgIn(markup)
  if (svg !== null) return <SvgFigure svg={svg} fallback={code} />
  const written = codeIn(props.children, 'html')
  const page = written === null ? null : htmlDocumentIn(written)
  return page === null ? code : <HtmlDemo html={page} fallback={code} />
}

/** A code block, headed by the language it names, with a button in its corner that copies the code. */
function CodeBlock({ children, node: _node, ...rest }: ComponentProps<'pre'> & { node?: unknown }) {
  const pre = useRef<HTMLPreElement>(null)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1500)
    return () => window.clearTimeout(timer)
  }, [copied])
  const label = copied ? t('已复制') : t('复制代码')
  const language = languageOf(children)
  return (
    <div className={language ? 'code-block named' : 'code-block'}>
      {language && <div className="code-lang">{language}</div>}
      <pre {...rest} ref={pre}>
        {children}
      </pre>
      <button
        className="code-copy"
        onClick={() => void window.tutor.copyText((pre.current?.textContent ?? '').replace(/\n$/, '')).then(() => setCopied(true))}
        aria-label={label}
        title={label}
      >
        <Icon name={copied ? 'check' : 'copy'} size={14} />
      </button>
    </div>
  )
}

const COMPONENTS = { a: Link, pre: Fence }

const NO_SOURCES: Source[] = []

export const Markdown = memo(function Markdown({
  text, streaming = false, sources = NO_SOURCES,
}: {
  text: string
  streaming?: boolean
  /** Web sources the text may cite as `[number]`. */
  sources?: Source[]
}) {
  const normalized = normalizeMath(text)
  const { ready, pending } = streaming ? splitUnfinishedMath(normalized) : { ready: normalized, pending: '' }
  return (
    <div className="markdown">
      <ReactMarkdown components={COMPONENTS} remarkPlugins={[[remarkGfm, GFM_OPTIONS], remarkMath, remarkLooseStrong, ...(sources.length ? [remarkCitations(sources)] : [])]} rehypePlugins={[[rehypeKatex, KATEX_OPTIONS]]}>
        {ready}
      </ReactMarkdown>
      {pending && <p className="pending-math">{pending}</p>}
    </div>
  )
})
