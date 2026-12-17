import type { NotesChange, NotesHunk } from '../shared/types'

// Changes the model makes to the reader's notes, worked out before anything is written: the new text, and
// what the reader is shown to decide on. An edit comes as a patch. Its places are found by the lines around
// them, never by line numbers, and each must be found exactly once: a change in the wrong place would hardly
// be noticed, while a patch that is refused is simply written again.

type Op = NotesHunk['lines'][number]

interface PatchHunk {
  /** The heading after `@@`: the place is looked for in that section only. Empty: anywhere. */
  heading: string
  lines: Op[]
}

export interface Worked {
  text: string
  change: NotesChange
  /** The places an edit changed as they read now, with the lines around them, for the model to check. */
  places?: string
}

/** How many unchanged lines are shown around a change. */
const AROUND = 2

const FORMAT = 'patch 的每处改动以一行 @@ 开头（后面可以写所在的标题），其余每行以空格（不变的行）、-（删除的行）或 +（新增的行）开头。'

/** The lines of a text, each with the line break it ends with. */
function linesOf(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? []
}

/** What two lines are compared by: the spaces and the line break at the end do not count. */
const bare = (line: string): string => line.trimEnd()

/** Level and text of a Markdown heading. */
function headingOf(line: string): { level: number; text: string } | null {
  const match = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(bare(line))
  return match ? { level: match[1].length, text: match[2] } : null
}

/** The headings among the lines. A `#` inside a code block is not one. */
function headingsIn(lines: string[]): Array<{ at: number; level: number; text: string }> {
  const found: Array<{ at: number; level: number; text: string }> = []
  let fence = ''
  lines.forEach((line, at) => {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (fence) {
      if (mark && mark[0] === fence[0] && mark.length >= fence.length && bare(line).trim() === mark) fence = ''
      return
    }
    if (mark) fence = mark
    else {
      const heading = headingOf(line)
      if (heading) found.push({ at, ...heading })
    }
  })
  return found
}

export function parsePatch(patch: string): PatchHunk[] {
  if (!patch.trim()) throw new Error(`没有给出 patch。${FORMAT}`)
  const hunks: PatchHunk[] = []
  patch.split(/\r?\n/).forEach((line, i) => {
    // The frame some models put around a patch. There is only one file here.
    if (/^\*\*\* (Begin Patch|End Patch|Update File|End of File)/.test(line)) return
    if (hunks.length === 0 && /^(--- |\+\+\+ )\S*\.md\s*$/.test(line)) return
    if (line.startsWith('@@')) {
      const heading = line.slice(2).replace(/^ -\d+(,\d+)? \+\d+(,\d+)? @@/, '').replace(/@@\s*$/, '').trim()
      hunks.push({ heading, lines: [] })
      return
    }
    if (hunks.length === 0) {
      if (!line) return
      hunks.push({ heading: '', lines: [] })
    }
    const { lines } = hunks[hunks.length - 1]
    // An empty line that does not change, written without its space.
    if (line === '') lines.push({ op: ' ', text: '' })
    else if (line[0] === ' ' || line[0] === '-' || line[0] === '+') lines.push({ op: line[0], text: line.slice(1) })
    else throw new Error(`patch 的第 ${i + 1} 行不是以空格、- 或 + 开头：“${line.slice(0, 40)}”。${FORMAT}`)
  })
  for (const [i, { lines }] of hunks.entries()) {
    // Empty lines at the end only separate it from what follows.
    while (lines.length && lines[lines.length - 1].op === ' ' && !lines[lines.length - 1].text) lines.pop()
    if (!lines.some((line) => line.op !== ' ')) throw new Error(`第 ${i + 1} 处改动里没有 - 或 + 行。${FORMAT}`)
    if (!lines.some((line) => line.op !== '+' && line.text.trim())) {
      throw new Error(`第 ${i + 1} 处改动没有带上笔记里原有的行，不知道要放在哪里。请带上相邻的行；要加到末尾用 append。`)
    }
  }
  return hunks
}

/** The lines `[from, to)` of the section a patch names. */
function sectionOf(lines: string[], wanted: string, nr: number): [number, number] {
  const headings = headingsIn(lines)
  const exact = headingOf(wanted)
  const matches = headings.filter((h) => (exact ? h.level === exact.level && h.text === exact.text : h.text === wanted))
  if (matches.length === 0) throw new Error(`第 ${nr} 处改动：笔记里没有标题“${wanted}”。@@ 后面只能写笔记里已有的标题，也可以不写。`)
  if (matches.length > 1) throw new Error(`第 ${nr} 处改动：标题“${wanted}”在笔记里出现了 ${matches.length} 次。请不写标题，改为多带几行上下文。`)
  const [{ at, level }] = matches
  return [at, headings.find((h) => h.at > at && h.level <= level)?.at ?? lines.length]
}

/** Where a change goes: the one place in its section that reads like its unchanged and deleted lines. */
function locate(lines: string[], hunk: PatchHunk, nr: number): number {
  const [from, to] = hunk.heading ? sectionOf(lines, hunk.heading, nr) : [0, lines.length]
  const old = hunk.lines.filter((line) => line.op !== '+').map((line) => bare(line.text))
  const found: number[] = []
  for (let at = from; at + old.length <= to; at++) if (old.every((text, i) => bare(lines[at + i]) === text)) found.push(at)
  if (found.length === 1) return found[0]
  throw new Error(
    found.length === 0
      ? `第 ${nr} 处改动：笔记里找不到这几行。请先用 read 读取笔记，逐字照抄原文。`
      : `第 ${nr} 处改动：这几行在笔记里出现了 ${found.length} 次。请多带几行上下文，或在 @@ 后面写上所在的标题。`,
  )
}

/** The notes with a patch applied: all of it, or an error that says which change does not fit. */
export function applyPatch(current: string, patch: string): Worked {
  const hunks = parsePatch(patch)
  if (!current.trim()) throw new Error('笔记还是空的，没有可以修改的内容。用 append 写入。')
  const lines = linesOf(current)
  const eol = current.includes('\r\n') ? '\r\n' : '\n'
  // Every place is looked for in the notes as they are, so one change does not move another.
  const placed = hunks.map((hunk, i) => ({ hunk, nr: i + 1, at: locate(lines, hunk, i + 1) })).sort((a, b) => a.at - b.at)

  const deletedBy = new Map<number, number>()
  const keptBy = new Map<number, number>()
  const inserted = new Map<number, { nr: number; texts: string[] }>()
  const clash = (a: number, b: number): Error => new Error(`第 ${Math.min(a, b)} 处和第 ${Math.max(a, b)} 处改动重叠了。请合并成一处。`)
  for (const { hunk, nr, at } of placed) {
    let here = at
    for (const { op, text } of hunk.lines) {
      if (op === '+') {
        const there = inserted.get(here)
        if (there && there.nr !== nr) throw clash(there.nr, nr)
        if (there) there.texts.push(text)
        else inserted.set(here, { nr, texts: [text] })
        continue
      }
      const other = deletedBy.get(here) ?? (op === '-' ? keptBy.get(here) : undefined)
      if (other !== undefined) throw clash(other, nr)
      ;(op === '-' ? deletedBy : keptBy).set(here, nr)
      here++
    }
  }

  const out: string[] = []
  // Where each line of the notes as they were has come to stand, without and with what was put in before it.
  const before: number[] = []
  const after: number[] = []
  for (let i = 0; i <= lines.length; i++) {
    before.push(out.length)
    for (const text of inserted.get(i)?.texts ?? []) {
      // The last line of a file need not end with a line break; something follows it now.
      if (out.length && !out[out.length - 1].endsWith('\n')) out[out.length - 1] += eol
      out.push(text + eol)
    }
    after.push(out.length)
    if (i < lines.length && !deletedBy.has(i)) out.push(lines[i])
  }
  const text = out.join('')
  if (text === current) throw new Error('这个 patch 没有改变任何内容。')

  const headings = headingsIn(lines)
  const shown = placed.map(({ hunk, at }): NotesHunk => {
    const end = at + hunk.lines.filter((line) => line.op !== '+').length
    const unchanged = (from: number, to: number): Op[] => lines.slice(Math.max(0, from), to).map((line) => ({ op: ' ', text: bare(line) }))
    const first = Math.max(0, at - AROUND)
    return {
      // Not needed where the heading itself is among the lines shown.
      heading: headings.some((h) => h.at >= first && h.at <= at) ? null : (headings.filter((h) => h.at < first).at(-1)?.text ?? null),
      lines: [...unchanged(first, at), ...hunk.lines, ...unchanged(end, end + AROUND)],
    }
  })
  const places: Array<[number, number]> = []
  for (const { hunk, at } of placed) {
    const end = at + hunk.lines.filter((line) => line.op !== '+').length
    const from = Math.max(0, before[at] - AROUND)
    const to = Math.min(out.length, after[end] + AROUND)
    const last = places.at(-1)
    if (last && from <= last[1]) last[1] = Math.max(last[1], to)
    else places.push([from, to])
  }
  return { text, change: { action: 'edit', hunks: shown }, places: places.map(([from, to]) => out.slice(from, to).join('').trimEnd()).join('\n……\n') }
}

/** The notes with `addition` put at the end as a block of its own. */
export function appendTo(current: string, addition: string): Worked {
  const added = addition.trim()
  if (!added) throw new Error('要追加的内容是空的。')
  const before = current.trimEnd()
  const last = before ? before.split(/\r?\n/).slice(-AROUND) : []
  const lines: Op[] = [
    ...last.map((text): Op => ({ op: ' ', text })),
    ...(before ? [{ op: ' ' as const, text: '' }] : []),
    ...added.split(/\r?\n/).map((text): Op => ({ op: '+', text })),
  ]
  return { text: `${before}${before ? '\n\n' : ''}${added}\n`, change: { action: 'append', hunks: [{ heading: null, lines }] } }
}
