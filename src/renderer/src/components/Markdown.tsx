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
import { siteName, urlKey } from '../../../shared/citations'
import { normalizeMath, splitLooseStrong, splitUnfinishedMath, withoutUnfinishedLink } from '../markdown'

// A formula KaTeX cannot parse is shown as its LaTeX source in red instead of failing the whole reply.
// Tables, strikethrough, task lists and bare links. A single "~" stays plain text: it is common in
// ordinary writing ("3~5 次") and must not strike things through.
const GFM_OPTIONS = { singleTilde: false }

const KATEX_OPTIONS = { throwOnError: false, errorColor: '#B42318' }

interface MdNode {
  type: string
  value?: string
  url?: string
  /** Of a list: whether it is numbered, and from where. */
  ordered?: boolean | null
  start?: number | null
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
 * Markdown takes any number with a full stop at the start of a line for a list. One as high as "404. Let me
 * try…" or "2026. …" that nothing follows is the beginning of a sentence, and is put back into it.
 */
function remarkNoLoneNumber() {
  const walk = (node: MdNode): void => {
    if (!node.children) return
    node.children = node.children.flatMap((child) => {
      walk(child)
      const first = child.children?.[0]?.children?.[0]
      if (child.type !== 'list' || !child.ordered || (child.start ?? 1) < 100 || child.children?.length !== 1 || first?.type !== 'paragraph') return [child]
      first.children = [{ type: 'text', value: `${child.start}. ` }, ...(first.children ?? [])]
      return child.children[0].children ?? []
    })
  }
  return (tree: MdNode): void => walk(tree)
}

/** The widest text a pill can have, in Latin letters. A source with a longer one goes by the name of its site. */
const MAX_PILL = 24

/** About how wide a text is, in Latin letters: a Chinese character takes the room of two. */
const widthOf = (text: string): number => [...text].reduce((sum, c) => sum + (c.charCodeAt(0) > 0x2e7f ? 2 : 1), 0)

const hoverText = (source: Source): string =>
  [...(source.title === source.url ? [] : [source.title]), source.url, ...(source.quotes ?? []).map((quote) => `“${quote}”`)].join('\n')

/** A source as a small link, shown as a pill. */
const pill = (source: Source, label: string): MdNode => ({
  type: 'link',
  url: source.url,
  data: { hProperties: { className: ['cite'], target: '_blank', rel: 'noreferrer', title: hoverText(source) } },
  children: [{ type: 'text', value: label }],
})

/** The source an address leads to, if it is one. */
type SourceOf = (url: string) => Source | undefined

/** A link to a source as a pill. Null for anything else. */
function asPill(node: MdNode | undefined, sourceOf: SourceOf): MdNode | null {
  const source = node?.type === 'link' ? sourceOf(node.url ?? '') : undefined
  if (!node || !source || node.children?.length !== 1 || node.children[0].type !== 'text') return null
  const written = (node.children[0].value ?? '').trim()
  // An address says no more than the name of its site does.
  const isAddress = /^(https?:\/\/|www\.)/.test(written) || /^[\w-]+(\.[\w-]+)+$/.test(written)
  return pill(source, !written || isAddress || widthOf(written) > MAX_PILL ? siteName(source.url) : written)
}

/**
 * A link that stands alone in brackets, `([site](address))`, is how a source is cited: OpenAI writes it so, the
 * app does for Anthropic, and other models are asked to. It becomes a pill, and the brackets go. Several can
 * share the brackets. A link without them is part of what the sentence says, and stays a link.
 */
function citedInBrackets(nodes: MdNode[], sourceOf: SourceOf): MdNode[] {
  const out = [...nodes]
  for (let i = 0; i < out.length; i++) {
    const before = out[i]
    if (before.type !== 'text' || !/[（(]\s*$/.test(before.value ?? '')) continue
    const pills: MdNode[] = []
    let end = i + 1
    for (;;) {
      const next = asPill(out[end], sourceOf)
      if (next) pills.push(next)
      else if (!(pills.length && out[end]?.type === 'text' && /^\s*[、,，;；]?\s*$/.test(out[end].value ?? '') && asPill(out[end + 1], sourceOf))) break
      end++
    }
    const after = out[end]
    if (pills.length === 0 || after?.type !== 'text' || !/^\s*[）)]/.test(after.value ?? '')) continue
    out.splice(i, end - i + 1, { ...before, value: before.value!.replace(/\s*[（(]\s*$/, '') }, ...pills, { ...after, value: after.value!.replace(/^\s*[）)]/, '') })
    // The text after may open the next pair of brackets.
    i += pills.length
  }
  return out
}

/**
 * Shows what a reply cites from the web as pills named after the site: links in brackets to pages a search
 * came across. Code and formulas are left alone, and so is a link that is not one of the reply's sources.
 * While the reply is written its sources are not known yet, and every link in brackets is taken for one.
 */
function remarkCitations(sources: Source[] | 'unknown') {
  const byUrl = new Map((sources === 'unknown' ? [] : sources).map((source) => [urlKey(source.url), source]))
  const sourceOf: SourceOf = (url) => (sources === 'unknown' ? (/^https?:\/\//.test(url) ? { title: url, url } : undefined) : byUrl.get(urlKey(url)))
  const walk = (node: MdNode): void => {
    if (!node.children) return
    for (const child of node.children) if (!VERBATIM.has(child.type) && child.type !== 'link') walk(child)
    node.children = citedInBrackets(node.children, sourceOf)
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
  /** Web sources the text may cite by links in brackets; `unknown` while the reply is being written. */
  sources?: Source[] | 'unknown'
}) {
  const normalized = normalizeMath(streaming ? withoutUnfinishedLink(text) : text)
  const { ready, pending } = streaming ? splitUnfinishedMath(normalized) : { ready: normalized, pending: '' }
  return (
    <div className="markdown">
      <ReactMarkdown components={COMPONENTS} remarkPlugins={[[remarkGfm, GFM_OPTIONS], remarkMath, remarkNoLoneNumber, remarkLooseStrong, ...(sources.length ? [remarkCitations(sources)] : [])]} rehypePlugins={[[rehypeKatex, KATEX_OPTIONS]]}>
        {ready}
      </ReactMarkdown>
      {pending && <p className="pending-math">{pending}</p>}
    </div>
  )
})
