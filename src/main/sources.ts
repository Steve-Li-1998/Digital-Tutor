import type { Source, StoreLine } from '../shared/types'
import { isFetchTool, isSearchTool } from './config'
import { replyOf } from './replies'
import { roleOf } from './store'

// Everything the model gets from the web carries a number in square brackets.
// The model cites a source by writing that number, and the interface turns the
// number into a link. The numbers live only in the stored tool results: they
// are read back from there, so nothing extra has to be saved.

export interface SearchHit {
  title: string
  url: string
  snippet: string
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

const HOW_TO_CITE =
  '回答中用到某条结果的内容时，在相关句子后面写上它的编号，例如 [3]；一句话有多个来源时写 [3][4]。只引用上面列出的编号。'

/** Search results as the model reads them, numbered from `first`. Titles and snippets are kept on one line each. */
export function formatHits(hits: SearchHit[], first: number): string {
  const entries = hits.map((hit, i) => `[${first + i}] ${oneLine(hit.title) || hit.url}\nURL: ${hit.url}\n${oneLine(hit.snippet)}`)
  return `${entries.join('\n\n')}\n\n${HOW_TO_CITE}`
}

/** A web page as the model reads it: its number and address, then its text. */
export function formatPage(id: number, url: string, text: string): string {
  return `[${id}] ${url}\nURL: ${url}\n引用这个网页的内容时，在相关句子后面写上编号 [${id}]。\n\n${text}`
}

const ENTRY = /^\[(\d+)\] (.*)\nURL: (\S+)$/gm
const PAGE_HEAD = /^\[(\d+)\] (.*)\nURL: (\S+)\n/

/**
 * The numbered sources in a conversation, in order. Only what the app itself
 * wrote counts: every entry of a search result, and the heading of a page that
 * was read. The text of the page is somebody else's, and a line in it that
 * looks like an entry is not one.
 */
export function sourcesIn(chain: StoreLine[]): Source[] {
  const tools = new Map<string, string>()
  const sources: Source[] = []
  for (const line of chain) {
    if (roleOf(line) === 'assistant') {
      for (const call of replyOf(line).calls) tools.set(call.id, call.name)
      continue
    }
    const content = (line.raw as { content?: unknown } | null)?.content
    if (!Array.isArray(content)) continue
    for (const block of content as Array<{ type?: string; tool_use_id?: string; is_error?: boolean; content?: unknown }>) {
      if (block.type !== 'tool_result' || block.is_error || typeof block.content !== 'string') continue
      const tool = tools.get(block.tool_use_id ?? '')
      if (tool !== undefined && isSearchTool(tool)) {
        for (const match of block.content.matchAll(ENTRY)) sources.push({ id: Number(match[1]), title: match[2], url: match[3] })
      } else if (tool !== undefined && isFetchTool(tool)) {
        const match = PAGE_HEAD.exec(block.content)
        if (match) sources.push({ id: Number(match[1]), title: match[2], url: match[3] })
      }
    }
  }
  return sources
}

/** The number the next source in this conversation gets. */
export function nextSourceId(chain: StoreLine[]): number {
  return sourcesIn(chain).reduce((max, source) => Math.max(max, source.id), 0) + 1
}
