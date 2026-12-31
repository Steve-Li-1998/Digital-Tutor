import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { BoardPointMark, HighlightMark, LessonEntry, LessonEvent, LessonInfo, LessonSentence, LessonState, LinePart, Mark, PointMark, TimedPoint } from '../../shared/lesson'
import type { ImageAttachment } from '../../shared/types'
import { DOT_STAYS_MS, Laser } from './laser'
import { t } from './i18n'
import { LessonMic, LessonPlayer } from './lessonAudio'

/** What the reader does with their laser pointer on a page: places are from 0 to 1 of the page. */
export interface Pen {
  /** The pointer moves over the page with no button held. */
  move(page: number, x: number, y: number): void
  /** The button goes down: a point, or the start of a line. */
  down(page: number, x: number, y: number): void
  /** The pointer moves with the button held: a line is drawn. */
  drag(page: number, x: number, y: number): void
  up(page: number, x: number, y: number): void
  /** The pointer has left the page. */
  leave(): void
}

/** A point the reader made shortly before speaking still belongs to what they then say. */
const POINT_BEFORE_MS = 2500
/** For what is typed the time is longer: writing takes a while. */
const POINT_BEFORE_TYPING_MS = 30_000
/** How the teacher's dot gets to a point that stands by itself, and to one of a line whose time was not known ahead. */
const GLIDE_MS = 220
/** A stroke of the reader's shorter than this, as a share of the page, is a point. */
const STROKE_MIN = 0.02
/** How far apart, in time or in distance, the places are that a stroke of the reader's is kept by. */
const SAMPLE_MS = 220
const SAMPLE_FAR = 0.05
/** The most points a line of the reader's is written with. */
const STROKE_POINTS = 12

export interface LessonView {
  /** A lesson goes on in this window. */
  active: boolean
  /** One is being begun, or left. */
  starting: boolean
  ending: boolean
  id: string | null
  /** What the main process is doing, and what the window is: reading out, hearing the reader. */
  state: LessonState | null
  speaking: boolean
  hearing: boolean
  /** What was said and heard so far, the last entry growing as it is read out. */
  entries: LessonEntry[]
  board: string[]
  /** What the reader is understood to be saying just now. */
  partial: string
  /** The teacher's laser pointer and the reader's own. */
  teacherLaser: Laser
  ownLaser: Laser
  /** The reader's mouse is their laser pointer on the pages. */
  laserOn: boolean
  setLaserOn(on: boolean): void
  pen: Pen
  highlight: HighlightMark | null
  /** The page the teacher is on. */
  teacherPage: number | null
  /** Where on the board the teacher points: a passage, counted from 1 (0: told by the words alone), and words of the part meant. `key` tells one pointing from the next. */
  boardPoint: { passage: number; text?: string; key: number } | null
  /** The passages of the board written last, counted from 1: lit until something else is written or pointed at. */
  boardFresh: number[]
  /** The reader points at a part of a passage on the board, which reads `text`. */
  pointBoard(passage: number, text: string): void
  /** The page shown follows the teacher. */
  following: boolean
  follow(): void
  /** The microphone is off: the reader is not listened to. */
  muted: boolean
  setMuted(muted: boolean): void
  /** The lesson is not read out: its sentences are shown at the pace of reading, and none is sent to be spoken. */
  silent: boolean
  setSilent(silent: boolean): void
  paused: boolean
  setPaused(paused: boolean): void
  /** How loud the microphone is, from 0 to 1. Null without one. */
  level: number | null
  /** What a tool of the teacher's is doing just now. */
  action: { kind: string; detail: string } | null
  lessons: LessonInfo[]
  /** Begins a lesson, or takes one up, which then waits paused. Whether there is a lesson now. `quiet`: why not is not told. */
  begin(resume?: string, quiet?: boolean): Promise<boolean>
  end(): Promise<void>
  /** Says something to the teacher in writing. Whatever is being read out is broken off, as by speaking. */
  say(text: string, images?: ImageAttachment[]): Promise<void>
  /** Counts the times the teacher was broken off: what waited on the turn that ended with it is over. */
  broken: number
  remove(id: string): Promise<void>
}

/** Adds what was heard of a sentence to the entry of the message it belongs to. */
function grown(entries: LessonEntry[], line: string, text: string, marks: LessonEntry['marks']): LessonEntry[] {
  const at = entries.findIndex((entry) => entry.id === line)
  if (at < 0) return [...entries, { id: line, by: 'teacher', text, marks }]
  const next = [...entries]
  next[at] = { ...next[at]!, text, marks }
  return next
}

/**
 * The spoken lesson of the PDF in this window. `page`: the page shown; `turn`: shows another. `docKey` changes
 * with the PDF; `onProblem` is told what went wrong.
 */
export function useLesson({ docKey, page, numPages, turn, onProblem }: { docKey: string | null; page: number; numPages: number; turn: (page: number) => void; onProblem: (message: string) => void }): LessonView {
  const [id, setId] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const [ending, setEnding] = useState(false)
  const [state, setState] = useState<LessonState | null>(null)
  const [speaking, setSpeaking] = useState(false)
  const [hearing, setHearing] = useState(false)
  const [entries, setEntries] = useState<LessonEntry[]>([])
  const [board, setBoard] = useState<string[]>([])
  const [partial, setPartial] = useState('')
  const [laserOn, setLaserOnState] = useState(false)
  const teacherLaser = useRef(new Laser(false, DOT_STAYS_MS)).current
  // The reader's dot is small while it only follows the mouse, which is for their eyes alone.
  const ownLaser = useRef(new Laser(true)).current
  /** The message the line the teacher is drawing belongs to: it ends with that message. */
  const drawnIn = useRef<string | null>(null)
  /** Whether the teacher's turn is over, and whether nothing is being read or waits to be: known as they are told. */
  const turnOver = useRef(true)
  const quiet = useRef(true)
  /** The stroke the reader is making: where it has been, with the computer's clock. */
  const stroke = useRef<Array<{ at: number; page: number; x: number; y: number }> | null>(null)
  const [highlight, setHighlight] = useState<HighlightMark | null>(null)
  const [teacherPage, setTeacherPage] = useState<number | null>(null)
  const [following, setFollowing] = useState(true)
  // Whether the reader is listened to and whether the lesson is read out are the window's, not a lesson's:
  // they stay as set for as long as the app is open, through the end of a lesson, the next one, and another
  // PDF. Nothing resets them (see `reset`), and each lesson that begins is told both.
  const [muted, setMutedState] = useState(false)
  const [silent, setSilentState] = useState(false)
  /** The pause turned the microphone off, and the reader has not touched it since: it comes back on with the reading. */
  const pauseMuted = useRef(false)
  /** A lesson was taken up and has not been gone on with: see `begin`. */
  const waiting = useRef(false)
  const [paused, setPausedState] = useState(false)
  const [level, setLevel] = useState<number | null>(null)
  const [action, setAction] = useState<{ kind: string; detail: string } | null>(null)
  const [lessons, setLessons] = useState<LessonInfo[]>([])
  const [broken, setBroken] = useState(0)
  const [boardPoint, setBoardPoint] = useState<{ passage: number; text?: string; key: number } | null>(null)
  const [boardFresh, setBoardFresh] = useState<number[]>([])
  /** How many passages the board holds, and where in what was heard the last of them was written. */
  const boardCount = useRef(0)
  const boardAt = useRef<{ line: string; text: string } | null>(null)
  /** What has been heard of the message being read. */
  const heardNow = useRef<{ line: string; text: string } | null>(null)

  const player = useRef<LessonPlayer | null>(null)
  const mic = useRef<LessonMic | null>(null)
  /** What each message has been heard to say so far, by the sentences done and the one being read. */
  const heard = useRef(new Map<string, { done: string; marks: LessonEntry['marks'] }>())
  /** The page this hook turned to itself: any other change of page is the reader's. */
  const turned = useRef<number | null>(null)
  const latest = useRef({ page, numPages, following, paused, muted, silent, id })
  latest.current = { page, numPages, following, paused, muted, silent, id }
  /** What the reader pointed at lately, with the time on the computer's clock. */
  const points = useRef<Array<{ at: number; mark: PointMark | BoardPointMark }>>([])
  const speechBegan = useRef(0)
  /** For each sentence that is read: what makes it part of what its message has said. */
  const sentences = useRef(new Map<number, () => void>())

  const onProblemRef = useRef(onProblem)
  onProblemRef.current = onProblem
  const turnRef = useRef(turn)
  turnRef.current = turn

  /** The page the teacher is on, known the moment it changes: the state of the same name is for what is shown. */
  const teacherIs = useRef<number | null>(null)
  const teacherAt = useCallback((next: number): void => {
    if (next < 1 || (latest.current.numPages > 0 && next > latest.current.numPages)) return
    // Told at once, ahead of anything that is then drawn: what the window shows of it may follow a moment later.
    if (teacherIs.current !== next) {
      teacherIs.current = next
      // What was pointed at belongs to the page it was on, and a line that was being drawn there is over.
      teacherLaser.lift(performance.now())
      setHighlight((h) => (h && h.page !== next ? null : h))
    }
    setTeacherPage(next)
    if (latest.current.following && latest.current.page !== next) {
      turned.current = next
      turnRef.current(next)
    }
  }, [])

  const stopSound = useCallback((): void => {
    player.current?.close()
    player.current = null
    mic.current?.close()
    mic.current = null
    setLevel(null)
    setSpeaking(false)
    setHearing(false)
  }, [])

  const reset = useCallback((): void => {
    stopSound()
    heard.current.clear()
    points.current = []
    stroke.current = null
    drawnIn.current = null
    turnOver.current = true
    quiet.current = true
    setBoardPoint(null)
    setBoardFresh([])
    boardCount.current = 0
    boardAt.current = null
    heardNow.current = null
    teacherLaser.clear()
    ownLaser.clear()
    setLaserOnState(false)
    setId(null)
    setState(null)
    setEntries([])
    setBoard([])
    setPartial('')
    setHighlight(null)
    teacherIs.current = null
    setTeacherPage(null)
    setAction(null)
    setFollowing(true)
    setPausedState(false)
    setEnding(false)
    setStarting(false)
    // `muted` and `silent` are left as they are: they belong to the window. Only what a pause did to the
    // microphone is undone with it.
    if (pauseMuted.current) setMutedState(false)
    pauseMuted.current = false
    waiting.current = false
  }, [stopSound])

  // The lessons of the PDF that is open. One that goes on belongs to the PDF it was begun on.
  useEffect(() => {
    reset()
    setLessons([])
    if (docKey === null) return
    let stale = false
    void window.tutor.lessons().then((list) => {
      if (!stale) setLessons(list)
    })
    return () => {
      stale = true
    }
  }, [docKey, reset])

  // A page the reader turns to themselves is theirs: the page shown no longer follows the teacher.
  useEffect(() => {
    if (id === null) return
    if (turned.current === page) {
      turned.current = null
      return
    }
    setFollowing(page === teacherPage)
    // Only the page: where the teacher is changes what follows, not whether it does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page])

  const makePlayer = useCallback((): LessonPlayer => {
    return new LessonPlayer({
      onHeard: (sentence: LessonSentence, characters: number) => {
        const so = heard.current.get(sentence.line) ?? { done: '', marks: [] }
        heard.current.set(sentence.line, so)
        // Worked out now, not when the entries are set: by then the sentence may be counted as done already.
        const text = so.done + sentence.text.slice(0, characters)
        const marks = so.marks
        heardNow.current = { line: sentence.line, text }
        setEntries((current) => grown(current, sentence.line, text, marks))
      },
      onMark: (sentence: LessonSentence, mark: Mark, next) => {
        const so = heard.current.get(sentence.line) ?? { done: '', marks: [] }
        heard.current.set(sentence.line, so)
        // A citation or a link is shown where it stood in the sentence; every other mark is kept by the sentence it came with.
        const written = mark.kind === 'cite' || mark.kind === 'link'
        const within = written ? (sentence.marks.find((placed) => placed.mark === mark)?.at ?? 0) : 0
        so.marks = [...so.marks, { at: so.done.length + within, mark }]
        if (mark.kind === 'cite' || mark.kind === 'link') return
        if (mark.kind === 'board') {
          setBoard((current) => [...current, mark.markdown])
          const passage = ++boardCount.current
          // Written right after the one before, with nothing said between: they are lit together.
          const now = heardNow.current?.line === sentence.line ? heardNow.current.text : so.done
          const before = boardAt.current
          const together = before !== null && before.line === sentence.line && now.startsWith(before.text) && !now.slice(before.text.length).trim()
          boardAt.current = { line: sentence.line, text: now }
          setBoardFresh((current) => (together ? [...current, passage] : [passage]))
          setBoardPoint(null)
          return
        }
        if (mark.kind === 'clear') {
          setHighlight(null)
          setBoardPoint(null)
          setBoardFresh([])
          return
        }
        if (mark.kind === 'wait') return
        if (mark.kind === 'board-point') {
          setBoardPoint({ passage: mark.passage, ...(mark.text ? { text: mark.text } : {}), key: performance.now() })
          // Within what was just written both show; pointing elsewhere leaves it.
          setBoardFresh((current) => (current.includes(mark.passage) ? current : []))
          return
        }
        teacherAt(mark.page)
        if (mark.kind === 'page') return
        if (mark.kind === 'highlight') {
          setHighlight(mark)
          return
        }
        const now = performance.now()
        // A line left open in another message is over with that message.
        if (drawnIn.current !== null && drawnIn.current !== sentence.line) teacherLaser.lift(now)
        const there = teacherLaser.target
        const reached = teacherLaser.onPage === mark.page && there !== null && Math.abs(there.x - mark.x) < 1e-6 && Math.abs(there.y - mark.y) < 1e-6
        if (mark.line === 'to' || mark.line === 'end') {
          // Already on its way here, drawn while the words before this were spoken; else it is drawn now.
          if (!reached) teacherLaser.to(mark.page, mark.x, mark.y, now, { over: GLIDE_MS, draw: true })
          drawnIn.current = sentence.line
          if (mark.line === 'end') {
            teacherLaser.lift(now + (reached ? 0 : GLIDE_MS))
            drawnIn.current = null
          }
        } else {
          teacherLaser.lift(now)
          teacherLaser.to(mark.page, mark.x, mark.y, now, { over: GLIDE_MS })
          drawnIn.current = null
          if (mark.line === 'start') {
            // The dot gets there first; the line begins from there.
            teacherLaser.to(mark.page, mark.x, mark.y, now)
            teacherLaser.down()
            drawnIn.current = sentence.line
          }
        }
        // The next point of the line is drawn towards while the words up to it are spoken.
        if (next && next.mark.page === mark.page && mark.line !== 'end') {
          teacherLaser.to(next.mark.page, next.mark.x, next.mark.y, now, { over: next.in, draw: true })
          drawnIn.current = sentence.line
        }
      },
      onAhead: (sentence: LessonSentence, next) => {
        // A line the sentence before left open goes on towards its next point while the words up to it are spoken.
        if (drawnIn.current !== sentence.line || teacherLaser.onPage !== next.mark.page) return
        teacherLaser.to(next.mark.page, next.mark.x, next.mark.y, performance.now(), { over: next.in, draw: true })
      },
      onProgress: (report) => {
        if (report.at === 'done') {
          sentences.current.get(report.sentence)?.()
          sentences.current.delete(report.sentence)
        }
        void window.tutor.lessonProgress(report)
      },
      onBusy: (busy) => {
        setSpeaking(busy)
        quiet.current = !busy
        // Nothing more to read, and nothing more to come: a line that was never ended is over with what was
        // said. While the turn goes on, the next sentence may only be late, and the line waits for it.
        if (!busy && turnOver.current) {
          teacherLaser.lift(performance.now())
          drawnIn.current = null
        }
      },
    }, latest.current.silent)
  }, [teacherAt])

  // What the main process tells of the lesson.
  useEffect(() => {
    return window.tutor.onLesson((event: LessonEvent) => {
      if (event.type === 'ended') {
        setLessons(event.lessons)
        reset()
        return
      }
      if (event.type === 'problem') {
        onProblemRef.current(event.message)
        return
      }
      if (latest.current.id === null && !player.current) return
      if (event.type === 'state') {
        setState(event.state)
        turnOver.current = event.state !== 'thinking' && event.state !== 'compacting'
        // The turn is over with nothing left to read: a line that was never ended is over as well.
        if (turnOver.current && quiet.current) {
          teacherLaser.lift(performance.now())
          drawnIn.current = null
        }
        if (event.state !== 'thinking') setAction(null)
      } else if (event.type === 'sentence') {
        const sentence = { ...event.sentence, pcm: new Uint8Array(event.sentence.pcm) }
        const whole = player.current
        if (!whole) return
        // Once a sentence is heard to its end it is part of what its message has said.
        const done = (): void => {
          const so = heard.current.get(sentence.line)
          if (so) so.done += sentence.text
        }
        sentences.current.set(sentence.id, done)
        whole.add(sentence)
      } else if (event.type === 'flush') {
        player.current?.flush()
        // Giving up what was read lets the reading go; a pause that still holds, holds what comes next.
        if (latest.current.paused) player.current?.hold()
        sentences.current.clear()
        setBroken((n) => n + 1)
        // Broken off: what was being drawn ends here and fades.
        teacherLaser.lift(performance.now())
        drawnIn.current = null
        setPartial('')
      } else if (event.type === 'said') {
        if (event.final) {
          setPartial('')
          if (event.entry) setEntries((current) => [...current.filter((entry) => entry.id !== event.entry!.id), event.entry!])
        } else setPartial(event.text)
      } else if (event.type === 'action') {
        // A page the teacher looks at is not turned to: which page is shown is said by the marks alone.
        setAction({ kind: event.kind, detail: event.detail })
      }
    })
  }, [reset])

  /** The reading goes on, and the microphone is as it was before the pause, unless the reader set it meanwhile. */
  const unpause = useCallback((): void => {
    if (!latest.current.paused) return
    setPausedState(false)
    latest.current.paused = false
    player.current?.release()
    if (pauseMuted.current) {
      pauseMuted.current = false
      setMutedState(false)
      mic.current?.mute(false)
    }
    // A lesson that was taken up goes on only now. Where a question ended the pause, it goes on with that already.
    if (waiting.current) {
      waiting.current = false
      void window.tutor.lessonGo(latest.current.page)
    }
  }, [])

  const begin = useCallback(async (resume?: string, quiet = false): Promise<boolean> => {
    if (latest.current.id !== null || starting) return false
    setStarting(true)
    // The player is there before the first sentence can come; the microphone may be refused, and the lesson goes on without.
    player.current = makePlayer()
    const result = await window.tutor.lessonBegin({ page: latest.current.page, total: latest.current.numPages, silent: latest.current.silent, ...(resume ? { resume } : {}) })
    if (!result.ok) {
      stopSound()
      setStarting(false)
      if (!quiet) onProblemRef.current(result.message)
      return false
    }
    setId(result.value.id)
    setEntries(result.value.entries)
    const held = result.value.entries.flatMap((entry) => (entry.by === 'teacher' ? entry.marks.flatMap((placed) => (placed.mark.kind === 'board' ? [placed.mark.markdown] : [])) : []))
    setBoard(held)
    boardCount.current = held.length
    for (const entry of result.value.entries) if (entry.by === 'teacher') heard.current.set(entry.id, { done: entry.text, marks: entry.marks })
    setFollowing(true)
    setStarting(false)
    if (resume) {
      // A lesson that is taken up is paused: the reader may only want to look, or to ask something first.
      // Nothing is asked of the model until they have it go on.
      waiting.current = true
      setPausedState(true)
      latest.current.paused = true
      player.current?.hold()
      if (!latest.current.muted) {
        pauseMuted.current = true
        setMutedState(true)
        latest.current.muted = true
      }
    }
    const ear = new LessonMic({
      onBegin: (sound) => {
        // Whatever is being read stops where it is; whether it goes on is decided by what was said.
        player.current?.cut()
        player.current?.hold()
        speechBegan.current = Date.now() - sound.length * 64
        setHearing(true)
        for (const piece of sound) void window.tutor.lessonHear(piece)
      },
      onSound: (sound) => void window.tutor.lessonHear(sound),
      onEnd: (duration) => {
        ear.busy = true
        const began = speechBegan.current
        const said: TimedPoint[] = points.current
          .filter((point) => point.at >= began - POINT_BEFORE_MS)
          .map((point) => ({ time: Math.min(Math.max(point.at - began, 0), duration), mark: point.mark }))
        points.current = []
        void window.tutor.lessonHeard({ page: latest.current.page, duration, points: said }).then((heardNow) => {
          setHearing(false)
          setPartial('')
          ear.busy = false
          if (!heardNow.ok) onProblemRef.current(heardNow.message)
          // Something was asked: the answer is to be heard, and the pause is over.
          if (heardNow.ok && heardNow.value) unpause()
          // No speech after all: the reading goes on where it stopped.
          if ((!heardNow.ok || !heardNow.value) && !latest.current.paused) player.current?.release()
        })
      },
      onDrop: () => {
        // Muted while the reader was heard: nothing is made of what came so far, and the reading goes on.
        points.current = []
        void window.tutor.lessonHeard(null)
        setHearing(false)
        setPartial('')
        if (!latest.current.paused) player.current?.release()
      },
      onLevel: setLevel,
    })
    try {
      await ear.open()
      ear.mute(latest.current.muted)
      mic.current = ear
    } catch (error) {
      ear.close()
      onProblemRef.current(error instanceof Error && error.name === 'NotAllowedError' ? t('没有麦克风的使用权限，这堂课只能听，不能说话。') : t('没能打开麦克风：{detail}', { detail: error instanceof Error ? error.message : String(error) }))
    }
    return true
  }, [makePlayer, starting, stopSound, unpause])

  const end = useCallback(async (): Promise<void> => {
    if (latest.current.id === null) return
    setEnding(true)
    // What the teacher was drawing ends with the lesson, and fades while the lesson is put away.
    teacherLaser.hide(performance.now())
    ownLaser.clear()
    setLaserOnState(false)
    player.current?.cut()
    stopSound()
    await window.tutor.lessonHeard(null)
    await window.tutor.lessonEnd()
  }, [stopSound])

  const say = useCallback(async (text: string, images: ImageAttachment[] = []): Promise<void> => {
    if (latest.current.id === null || (!text.trim() && !images.length)) return
    // How far the reading had come is told first: the teacher is told how far they were heard.
    player.current?.cut()
    // Where they pointed or drew shortly before writing belongs to what they write.
    const since = Date.now() - POINT_BEFORE_TYPING_MS
    const made = points.current.filter((point) => point.at >= since).map((point) => point.mark)
    points.current = []
    const result = await window.tutor.lessonSay({ text, page: latest.current.page, points: made, images })
    if (!result.ok) onProblemRef.current(result.message)
    // Something was asked: the answer is to be heard, and the pause is over. Only now, when what was being
    // read has been given up: nothing more is heard of it.
    else unpause()
  }, [unpause])

  const follow = useCallback((): void => {
    setFollowing(true)
    setTeacherPage((current) => {
      if (current !== null && current !== latest.current.page) {
        turned.current = current
        turnRef.current(current)
      }
      return current
    })
  }, [])

  const setMuted = useCallback((next: boolean): void => {
    // Set by the reader: it is theirs from here, whatever a pause did.
    pauseMuted.current = false
    setMutedState(next)
    mic.current?.mute(next)
  }, [])

  const setSilent = useCallback((next: boolean): void => {
    setSilentState(next)
    // What has its sound already is no longer heard; what comes after is not sent to be spoken.
    player.current?.setSilent(next)
    if (latest.current.id !== null) void window.tutor.lessonSilent(next)
  }, [])

  const setPaused = useCallback((next: boolean): void => {
    if (!next) return unpause()
    setPausedState(true)
    latest.current.paused = true
    player.current?.hold()
    // Paused, the reader is not listened to either, until the reading goes on.
    if (!latest.current.muted) {
      pauseMuted.current = true
      setMutedState(true)
      mic.current?.mute(true)
    }
  }, [unpause])

  const setLaserOn = useCallback((on: boolean): void => {
    setLaserOnState(on)
    stroke.current = null
    if (!on) ownLaser.clear()
  }, [ownLaser])

  /** Keeps what the reader pointed at or drew, for the words they say with it. */
  const keep = useCallback((made: Array<{ at: number; mark: PointMark | BoardPointMark }>): void => {
    const now = Date.now()
    points.current = [...points.current.filter((p) => now - p.at < 60_000), ...made]
  }, [])

  const pointBoard = useCallback((passage: number, text: string): void => {
    if (latest.current.id === null) return
    keep([{ at: Date.now(), mark: { kind: 'board-point', passage, ...(text ? { text } : {}) } }])
  }, [keep])

  const pen = useMemo((): Pen => ({
    move: (onPage, x, y) => ownLaser.to(onPage, x, y, performance.now()),
    down: (onPage, x, y) => {
      ownLaser.to(onPage, x, y, performance.now())
      // What is pressed is what counts: the dot shows it.
      ownLaser.pulse(performance.now())
      ownLaser.down()
      stroke.current = [{ at: Date.now(), page: onPage, x, y }]
    },
    drag: (onPage, x, y) => {
      const so = stroke.current
      if (!so || so[0]!.page !== onPage) return
      ownLaser.to(onPage, x, y, performance.now(), { draw: true })
      const last = so.at(-1)!
      const now = Date.now()
      if (now - last.at >= SAMPLE_MS || Math.hypot(x - last.x, y - last.y) >= SAMPLE_FAR) so.push({ at: now, page: onPage, x, y })
    },
    up: (onPage, x, y) => {
      const so = stroke.current
      stroke.current = null
      ownLaser.lift(performance.now())
      if (!so || latest.current.id === null) return
      const first = so[0]!
      if (first.page === onPage) so.push({ at: Date.now(), page: onPage, x, y })
      let length = 0
      for (let i = 1; i < so.length; i++) length += Math.hypot(so[i]!.x - so[i - 1]!.x, so[i]!.y - so[i - 1]!.y)
      // Hardly moved: it was a point.
      const point = (place: { page: number; x: number; y: number }, line?: LinePart): PointMark => ({ kind: 'point', page: place.page, x: place.x, y: place.y, ...(line ? { line } : {}) })
      if (length < STROKE_MIN) return keep([{ at: first.at, mark: point(first) }])
      // No more places than a line is written with: evenly from those there are, the first and the last among them.
      const count = Math.min(so.length, STROKE_POINTS)
      const chosen = Array.from({ length: count }, (_, i) => so[Math.round((i * (so.length - 1)) / (count - 1))]!)
      keep(chosen.map((place, i) => ({ at: place.at, mark: point(place, i === 0 ? 'start' : i === count - 1 ? 'end' : 'to') })))
    },
    leave: () => {
      stroke.current = null
      ownLaser.hide(performance.now())
    },
  }), [keep, ownLaser])

  const remove = useCallback(async (which: string): Promise<void> => {
    setLessons(await window.tutor.lessonDelete(which))
  }, [])

  // The lesson does not outlive the window's view of it.
  useEffect(() => () => {
    player.current?.close()
    mic.current?.close()
  }, [])

  return {
    active: id !== null, starting, ending, id, state, speaking, hearing, entries, board, partial, highlight, teacherPage, teacherLaser, ownLaser, laserOn, setLaserOn, pen,
    following, follow, muted, setMuted, silent, setSilent, paused, setPaused, level, action, lessons, begin, end, say, broken, boardPoint, boardFresh, pointBoard, remove,
  }
}
