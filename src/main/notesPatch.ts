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

const FORMAT = 'Every change in a patch starts with a line @@ (the heading it is under may follow), and every other line starts with a space (a line that stays), - (a line that is deleted) or + (a line that is added).'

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
  if (!patch.trim()) throw new Error(`No patch was given. ${FORMAT}`)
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
    else throw new Error(`Line ${i + 1} of the patch does not start with a space, - or +: “${line.slice(0, 40)}”. ${FORMAT}`)
  })
  for (const [i, { lines }] of hunks.entries()) {
    // Empty lines at the end only separate it from what follows.
    while (lines.length && lines[lines.length - 1].op === ' ' && !lines[lines.length - 1].text) lines.pop()
    if (!lines.some((line) => line.op !== ' ')) throw new Error(`Change ${i + 1} has no - or + line. ${FORMAT}`)
    if (!lines.some((line) => line.op !== '+' && line.text.trim())) {
      throw new Error(`Change ${i + 1} has none of the lines that are in the notes, so there is no telling where it goes. Include the lines next to it; to add at the end, use append.`)
    }
  }
  return hunks
}

/** The lines `[from, to)` of the section a patch names. */
function sectionOf(lines: string[], wanted: string, nr: number): [number, number] {
  const headings = headingsIn(lines)
  const exact = headingOf(wanted)
  const matches = headings.filter((h) => (exact ? h.level === exact.level && h.text === exact.text : h.text === wanted))
  if (matches.length === 0) throw new Error(`Change ${nr}: the notes have no heading “${wanted}”. After @@ only a heading that is in the notes can stand; it can also be left out.`)
  if (matches.length > 1) throw new Error(`Change ${nr}: the heading “${wanted}” occurs ${matches.length} times in the notes. Leave the heading out and give more lines of context instead.`)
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
      ? `Change ${nr}: these lines are not in the notes. Read the notes with read first and copy the text character for character.`
      : `Change ${nr}: these lines occur ${found.length} times in the notes. Give more lines of context, or write the heading they are under after @@.`,
  )
}

/** The notes with a patch applied: all of it, or an error that says which change does not fit. */
export function applyPatch(current: string, patch: string): Worked {
  const hunks = parsePatch(patch)
  if (!current.trim()) throw new Error('The notes are still empty: there is nothing to change. Write to them with append.')
  const lines = linesOf(current)
  const eol = current.includes('\r\n') ? '\r\n' : '\n'
  // Every place is looked for in the notes as they are, so one change does not move another.
  const placed = hunks.map((hunk, i) => ({ hunk, nr: i + 1, at: locate(lines, hunk, i + 1) })).sort((a, b) => a.at - b.at)

  const deletedBy = new Map<number, number>()
  const keptBy = new Map<number, number>()
  const inserted = new Map<number, { nr: number; texts: string[] }>()
  const clash = (a: number, b: number): Error => new Error(`Changes ${Math.min(a, b)} and ${Math.max(a, b)} overlap. Make them one change.`)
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
  if (text === current) throw new Error('This patch changes nothing.')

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
  if (!added) throw new Error('There is nothing to append: the text is empty.')
  const before = current.trimEnd()
  const last = before ? before.split(/\r?\n/).slice(-AROUND) : []
  const lines: Op[] = [
    ...last.map((text): Op => ({ op: ' ', text })),
    ...(before ? [{ op: ' ' as const, text: '' }] : []),
    ...added.split(/\r?\n/).map((text): Op => ({ op: '+', text })),
  ]
  return { text: `${before}${before ? '\n\n' : ''}${added}\n`, change: { action: 'append', hunks: [{ heading: null, lines }] } }
}
