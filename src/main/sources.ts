import type { Source, StoreLine } from '../shared/types'
import { siteName } from '../shared/citations'
import { CITATIONS, isFetchTool, isSearchTool } from './config'
import { replyOf } from './replies'
import { roleOf } from './store'

// What the app finds on the web for the model. The model cites it by its address (see shared/citations). Which
// addresses were really found is read back from the stored tool results, so nothing extra has to be saved.

export interface SearchHit {
  title: string
  url: string
  snippet: string
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** Search results as the model reads them. Titles and snippets are kept on one line each. */
export function formatHits(hits: SearchHit[]): string {
  const entries = hits.map((hit) => `${oneLine(hit.title) || hit.url}\nURL: ${hit.url}\n${oneLine(hit.snippet)}`)
  return `${entries.join('\n\n')}\n\n${CITATIONS}`
}

/** A web page as the model reads it: its address, then its text. */
export function formatPage(url: string, text: string): string {
  return `URL: ${url}\nWhen you quote from this page, write ([${siteName(url)}](${url})) after the sentence it backs.\n\n${text}`
}

const ENTRY = /^(.+)\nURL: (\S+)$/gm
const PAGE_HEAD = /^URL: (\S+)\n/

/**
 * The pages the app found in a conversation, in order. Only what the app itself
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
        for (const match of block.content.matchAll(ENTRY)) sources.push({ title: match[1], url: match[2] })
      } else if (tool !== undefined && isFetchTool(tool)) {
        const match = PAGE_HEAD.exec(block.content)
        if (match) sources.push({ title: match[1], url: match[1] })
      }
    }
  }
  return sources
}
