import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type {
  Delta, Effort,
  ApiResult, DocState, ImageAttachment, LayoutProgress, NotesChange, PageView, QaView, Question, SegmentState, SettingsView, SummaryState, TranslationState,
} from '../../shared/types'
import { LESSON_PAGE, fitConcurrency } from '../../shared/types'
import { AiPanel, type LiveQuestion, type LiveReply, type WaitingQuestions } from './components/AiPanel'

/** A page nothing was read of: the same list every time, so that nothing is taken to have changed. */
const NO_FORMULAS: Array<{ box: [number, number, number, number]; text: string }> = []

/** Questions just sent, as they are shown: only the last one is being answered. */
function sent(page: number, questions: Question[], earlier: LiveQuestion[] = []): LiveQuestion {
  const all = questions.map((q): LiveQuestion => ({ page, question: q.text, questionImages: q.images, thinking: '', text: '', earlier: [] }))
  const last = all.pop() ?? { page, question: '', questionImages: [], thinking: '', text: '', earlier: [] }
  return { ...last, earlier: [...earlier, ...all] }
}

/**
 * A reply being written, with more of its thinking or its text, or a tool it uses. The parts keep the order
 * things arrive in: thinking that comes after text is a new stretch of thinking, shown after that text.
 */
function grown<T extends LiveReply>(reply: T, more: Delta): T {
  const parts = [...(reply.parts ?? [])]
  const last = parts.at(-1)
  if (more.kind === 'action') {
    if (last && 'actions' in last) parts[parts.length - 1] = { actions: [...last.actions, more.action] }
    else parts.push({ actions: [more.action] })
    return { ...reply, parts }
  }
  const { kind, delta } = more
  if (kind === 'thinking') {
    if (last && 'thinking' in last) parts[parts.length - 1] = { thinking: last.thinking + delta }
    else parts.push({ thinking: delta })
  } else if (last && 'text' in last) parts[parts.length - 1] = { text: last.text + delta }
  else parts.push({ text: delta })
  return { ...reply, [kind]: reply[kind] + delta, parts }
}
import { cacheActivityAt, cacheStatus } from './cacheStatus'
import { CacheIndicator, CacheNote } from './components/CacheIndicator'
import { generationTarget, pageAfter } from './generation'
import { Icon } from './components/Icon'
import { ModelPicker } from './components/ModelPicker'
import { SettingsPage } from './components/SettingsPage'
import { Thumbnails } from './components/Thumbnails'
import { Viewer } from './components/Viewer'
import { GenStatus } from './components/GenStatus'
import { LessonControls, LessonPanel } from './components/LessonPanel'
import { useLesson } from './useLesson'
import type { Toast } from './components/Toasts'
import { NotesPanel } from './components/NotesPanel'
import { changed, redone, startHistory, undone, type NotesHistory } from './notesHistory'
import { Splitter } from './components/Splitter'
import { DEFAULT_LAYOUT, THUMBS_RANGE, fitLayout, type Layout } from './layout'
import { PageLinkContext } from './pageLink'
import type { QuoteItem } from './quote'
import { setLocale, t } from './i18n'
import { knowProfiles, useModelName } from './modelNames'
import { loadPdf, pageToJpegBase64, type Pdf } from './pdf'

export function App() {
  const [doc, setDoc] = useState<DocState | null>(null)
  const [pdf, setPdf] = useState<Pdf | null>(null)
  const [aspect, setAspect] = useState(0.5625)
  const [page, setPage] = useState(1)
  const [trunk, setTrunk] = useState<PageView[]>([])
  // Generation goes on after the last explained page. Pages the reader removed before it stay empty until asked for.
  const reach = trunk.at(-1)?.page ?? 0
  const explained = useMemo(() => new Set(trunk.map((p) => p.page)), [trunk])
  // For what arrives from the main process, which must not wait for the next drawing.
  const explainedNow = useRef(explained)
  explainedNow.current = explained
  const [skipped, setSkipped] = useState<ReadonlySet<number>>(new Set())
  const nextPage = pageAfter(reach, skipped)
  const [branches, setBranches] = useState<Record<number, QaView[]>>({})
  const [liveTrunk, setLiveTrunk] = useState<LiveReply | null>(null)
  const [liveQuestion, setLiveQuestion] = useState<LiveQuestion | null>(null)
  const [genError, setGenError] = useState<string | null>(null)
  const [askError, setAskError] = useState<string | null>(null)
  // Which explained pages have no summary, and whether summaries are being written: told by the main process.
  const [summaries, setSummaries] = useState<SummaryState>({ lacking: [], filling: false })
  // What kept the summaries from being written, when the reader or a question asked for them.
  const [summaryError, setSummaryError] = useState<string | null>(null)
  // The API refused thinking written under another system prompt or other tools, in generation or in a question; the reader decides in the notice.
  const [staleThinking, setStaleThinking] = useState<'generation' | 'question' | null>(null)
  // The answer the API refused for its thinking: written again once the reader agreed to go on without it.
  const staleAnswer = useRef<{ page: number; answerId: string } | null>(null)
  // The notices the reader put away. One comes back when what it tells happens again.
  const [closed, setClosed] = useState<readonly string[]>([])
  const [needKey, setNeedKey] = useState(false)
  const [run, setRun] = useState(0)
  // The reader interrupted automatic generation. The main process remembers this per PDF.
  const [paused, setPaused] = useState(false)
  const [opening, setOpening] = useState(false)
  const [openError, setOpenError] = useState<string | null>(null)
  const [showSettings, setShowSettings] = useState(false)
  const [settings, setSettings] = useState<SettingsView | null>(null)
  // The names of the models replies were written by are looked up with the profiles there are.
  useEffect(() => {
    if (settings) knowProfiles(settings.profiles)
  }, [settings])
  // Text selected in the PDF or in the AI column that the reader wants to ask about.
  // It goes to the question box, or to the line of the lesson while a lesson is on and its tab is the one open.
  // Held only from being picked until the box it is for has taken it.
  const [quote, setQuote] = useState<{ item: QuoteItem; send: boolean; to: 'ask' | 'lesson' } | null>(null)
  const quoteTaken = useCallback((): void => setQuote(null), [])
  const [lessonTab, setLessonTab] = useState(false)
  const quoteTo = useRef<'ask' | 'lesson'>('ask')
  const quoteSelection = useCallback(
    (item: QuoteItem, send: boolean): void => {
      // What was picked goes to the question box, so that has to be in view.
      setLayout((current) => (current.ai ? current : { ...current, ai: true }))
      setQuote({ item, send, to: quoteTo.current })
    },
    [],
  )
  // How the reader arranged the columns, for as long as the app stays open.
  const [layout, setLayout] = useState<Layout>(DEFAULT_LAYOUT)
  // The translation of the PDF: where its text sits, and the pages translated so far.
  const [translation, setTranslation] = useState<TranslationState>({ layout: null, pages: {} })
  const [translating, setTranslating] = useState<ReadonlySet<number>>(new Set())
  const [translateError, setTranslateError] = useState<string | null>(null)
  // All pages being translated one after the other: how far that is. Null: it is not under way.
  const [translatingAll, setTranslatingAll] = useState<{ done: number; total: number } | null>(null)
  const stopTranslatingAll = useRef(false)
  // How far MinerU's analysis of this PDF is. Null: none is under way.
  const [analysis, setAnalysis] = useState<LayoutProgress | null>(null)
  useEffect(() => window.tutor.onLayoutProgress((progress) => setAnalysis((current) => current && progress)), [])
  const [windowWidth, setWindowWidth] = useState(window.innerWidth)
  useEffect(() => {
    const onResize = (): void => setWindowWidth(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  const columns = fitLayout(layout, windowWidth)
  const changeLayout = (change: Partial<Layout>): void => setLayout((current) => ({ ...current, ...change }))
  const clampTo = (value: number, [low, high]: readonly [number, number]): number => Math.min(high, Math.max(low, Math.round(value)))

  // The notes are saved by one request after the other: each says what it took the file to hold (`base`).
  const [notes, setNotes] = useState(() => startHistory(''))
  const [notesNotice, setNotesNotice] = useState<string | null>(null)
  const notesState = useRef({ base: '', history: notes, timer: undefined as number | undefined, saving: Promise.resolve() })

  const loadNotes = (text: string): void => {
    window.clearTimeout(notesState.current.timer)
    notesState.current = { base: text, history: startHistory(text), timer: undefined, saving: Promise.resolve() }
    setNotes(notesState.current.history)
  }

  const showNotes = (history: NotesHistory): void => {
    notesState.current.history = history
    setNotes(history)
  }

  /** Writes to the file what is not in it yet. If it was changed there meanwhile, see saveNotes in the main process. */
  const saveNotes = (): Promise<void> => {
    const state = notesState.current
    window.clearTimeout(state.timer)
    state.timer = undefined
    state.saving = state.saving.then(async () => {
      const text = state.history.now
      if (text === state.base) return
      const result = await window.tutor.saveNotes({ text, base: state.base })
      // Another document is shown by now.
      if (state !== notesState.current) return
      if (!result.ok) return setNotesNotice(t('笔记没有保存：{message}', { message: result.message }))
      state.base = result.value.text
      // Typed more since: the next save carries it. Otherwise show what is on disk now.
      if (state.history.now !== text) return
      if (!result.value.kept) setNotesNotice(t('笔记在别处被修改过，已载入文件里的最新内容。你刚才的改动没有保存，点撤销可以找回。'))
      showNotes(changed(state.history, result.value.text, false, Date.now()))
    }).catch((error: unknown) => setNotesNotice(t('笔记没有保存：{message}', { message: error instanceof Error ? error.message : String(error) })))
    return state.saving
  }

  // Typing is saved shortly after it stops.
  const editNotes = (text: string, typed: boolean): void => {
    const state = notesState.current
    showNotes(changed(state.history, text, typed, Date.now()))
    setNotesNotice(null)
    window.clearTimeout(state.timer)
    state.timer = window.setTimeout(() => void saveNotes(), 300)
  }

  const stepNotes = (step: (history: NotesHistory) => NotesHistory): string => {
    showNotes(step(notesState.current.history))
    setNotesNotice(null)
    void saveNotes()
    return notesState.current.history.now
  }

  // The model changed the notes. Unsaved typing is kept: its save combines the two.
  useEffect(
    () =>
      window.tutor.onNotesChanged((text) => {
        const state = notesState.current
        if (state.history.now !== state.base) return
        state.base = text
        showNotes(changed(state.history, text, false, Date.now()))
      }),
    [],
  )

  // The model wants to change the notes: the answer waits until the reader has decided.
  useEffect(
    () =>
      window.tutor.onApproveNotes(
        (on, change) =>
          new Promise((resolve) => {
            const decide = (approved: boolean): void => {
              setLiveQuestion((prev) => prev && { ...prev, approval: undefined })
              setLessonApproval(null)
              // What the reader has just typed is in the file before the change is made to it.
              if (approved) void saveNotes().finally(() => resolve(true))
              else resolve(false)
            }
            // Asked for in a lesson, it is shown as the lesson's; else as that of the question being answered.
            if (on === LESSON_PAGE) setLessonApproval({ change, decide })
            else setLiveQuestion((prev) => (prev && prev.page === on ? { ...prev, approval: { change, decide } } : prev))
          }),
      ),
    [],
  )

  // Number of generated pages, readable by the generation loop without re-running it.
  const trunkReach = useRef(0)

  const readonly = doc !== null && doc.status !== 'new' && doc.status !== 'ok'
  const numPages = pdf?.numPages ?? 0
  // The spoken lesson on this PDF, while one goes on. What goes wrong in it is told like everything else.
  const [lessonError, setLessonError] = useState<string | null>(null)
  const [lessonApproval, setLessonApproval] = useState<{ change: NotesChange; decide: (approved: boolean) => void } | null>(null)
  const lesson = useLesson({ docKey: doc?.pdfPath ?? null, page, numPages, turn: setPage, onProblem: setLessonError })
  // A change of the notes the teacher asked for is over with the turn it was asked in: when the teacher is
  // broken off, and when the lesson ends.
  const lessonBroken = lesson.broken
  useEffect(() => {
    setLessonApproval((pending) => {
      pending?.decide(false)
      return null
    })
  }, [lessonBroken, lesson.active])
  const lessonOn = lesson.active
  quoteTo.current = lessonTab && lesson.active && !lesson.ending ? 'lesson' : 'ask'
  // What was picked for a lesson and not taken by its end is put away with the lesson.
  useEffect(() => {
    if (!lessonOn) setQuote((q) => (q?.to === 'lesson' ? null : q))
  }, [lessonOn])
  // What kept a lesson from beginning is no longer told once one has begun, nor for another PDF.
  const lessonDoc = doc?.pdfPath ?? null
  useEffect(() => {
    setLessonError(null)
  }, [lessonOn, lessonDoc])
  // Caching goes with the profile in use: each API has its own lifetimes.
  const activeProfile = settings?.profiles.find((p) => p.id === settings.activeProfileId)
  // The model in use as the app names it elsewhere: by the name its API gives it, where that is known.
  const activeModelName = useModelName(activeProfile?.name, activeProfile?.model) ?? activeProfile?.model ?? ''
  const activeCache = activeProfile?.cache
  // What a request from the page being read would find cached: it differs from page to page and from model to model.
  // The segment being filled, by which a page without an explanation is told to be in it or in a later one.
  // Asked again whenever a page was written or the segment settings changed, and when another model is chosen:
  // each model has segments of its own.
  const [segment, setSegment] = useState<SegmentState | null>(null)
  useEffect(() => {
    let current = true
    void window.tutor.segmentState().then((state) => {
      if (current) setSegment(state)
    })
    return () => {
      current = false
    }
  }, [trunk, settings?.summary.enabled, settings?.summary.every, activeProfile?.id, activeProfile?.model])
  const lastCache = useMemo(
    () => cacheActivityAt(page, trunk, branches, activeProfile ? { profile: activeProfile.name, model: activeProfile.model } : null, segment, skipped),
    [page, trunk, branches, activeProfile?.name, activeProfile?.model, segment, skipped],
  )
  // Whether nothing is cached for the page: not yet, or no more. It comes to that by itself when the time runs out.
  const [cacheGone, setCacheGone] = useState(false)
  useEffect(() => {
    const status = activeCache?.enabled ? cacheStatus(lastCache, activeCache.ttl, Date.now()) : null
    setCacheGone(status !== null && status.state !== 'warm')
    if (status?.state !== 'warm') return
    const timer = window.setTimeout(() => setCacheGone(true), status.remainingMs + 100)
    return () => window.clearTimeout(timer)
  }, [lastCache, activeCache?.enabled, activeCache?.ttl])
  // What the next request from the page then has to write, as the API counts it. Asked for where the PDF is cut
  // into segments (without them the last request tells), once the page has been stayed on for a moment, and
  // again when what would be sent changes. Null where there is no telling: no size is named then.
  const [rewriteTokens, setRewriteTokens] = useState<number | null>(null)
  const asked = branches[page]
  useEffect(() => {
    setRewriteTokens(null)
    if (!cacheGone || !segment?.enabled || readonly) return
    let current = true
    const timer = window.setTimeout(() => {
      void window.tutor.rewriteTokens(page).then((tokens) => {
        if (current) setRewriteTokens(tokens)
      })
    }, 600)
    return () => {
      current = false
      window.clearTimeout(timer)
    }
  }, [cacheGone, page, trunk, asked, segment, activeProfile?.id, activeProfile?.model, readonly])

  // What the generation loop reads, which must not wait for the next drawing.
  const skippedNow = useRef<ReadonlySet<number>>(new Set())
  const changeSkipped = (pages: Iterable<number>): void => {
    skippedNow.current = new Set(pages)
    setSkipped(skippedNow.current)
  }

  // Counts the states shown, to tell whether an answer still belongs to the one it was asked in.
  const docSeq = useRef(0)

  const applyState = (state: DocState): void => {
    docSeq.current += 1
    gen.current.token += 1
    gen.current.failed = false
    trunkReach.current = state.trunk.at(-1)?.page ?? 0
    setDoc(state)
    setTrunk(state.trunk)
    changeSkipped(state.skipped)
    setBranches(state.branches)
    setLiveTrunk(null)
    setLiveQuestion(null)
    setGenError(null)
    setAskError(null)
    setSummaries(state.summaries)
    setSummaryError(null)
    setStaleThinking(null)
  }

  const openPath = async (path: string): Promise<void> => {
    setOpening(true)
    setOpenError(null)
    // From here the main process has another session than the one this window shows, until the new state is
    // applied. A page asked for in between would be written there and never shown here: the loop for the old
    // state stops, and none starts before the new one is in.
    gen.current.token += 1
    gen.current.opening = true
    try {
      await saveNotes()
      const result = await window.tutor.openDocument(path)
      if (!result.ok) {
        setOpenError(result.message)
        return
      }
      const loaded = await loadPdf(result.value.pdfData)
      const first = (await loaded.getPage(1)).getViewport({ scale: 1 })
      setAspect(first.height / first.width)
      applyState(result.value.state)
      setTranslation({ layout: null, pages: {} })
      setTranslateError(null)
      stopTranslatingAll.current = true
      setTranslatingAll(null)
      // An analysis under way was for the PDF before.
      void window.tutor.cancelLayout()
      setAnalysis(null)
      const seq = docSeq.current
      void window.tutor.translation().then((found) => {
        if (found.ok && seq === docSeq.current) setTranslation(found.value)
      })
      setPaused(result.value.paused)
      loadNotes(result.value.notes)
      setNotesNotice(null)
      setPage(1)
      setPdf(loaded)
    } catch (error) {
      setOpenError(error instanceof Error ? error.message : String(error))
    } finally {
      gen.current.opening = false
      setOpening(false)
      // Looked at again once the new document's state is drawn: not here, where what is known of the pause and
      // of the PDF is still what the document before had.
      setRun((r) => r + 1)
    }
  }

  const open = async (): Promise<void> => {
    const path = await window.tutor.pickPdf()
    if (path) await openPath(path)
  }

  // Open a PDF handed to the app on launch.
  useEffect(() => {
    void window.tutor.getSettings().then(setSettings)
    void window.tutor.initialPdf().then((path) => {
      if (path) void openPath(path)
    })
  }, [])

  // The window is named after the open file, so several windows can be told apart in the taskbar.
  useEffect(() => {
    document.title = doc?.name ? `${doc.name} - Digital Tutor` : 'Digital Tutor'
  }, [doc?.name])

  // Streamed text from the main process.
  useEffect(
    () =>
      window.tutor.onStream((event) => {
        if (event.lane === 'trunk') {
          setLiveTrunk((prev) => {
            const base: LiveReply = prev && prev.page === event.page ? prev : { page: event.page, thinking: '', text: '' }
            // The summary of a page that has its explanation is done: nothing more is coming for that page.
            // On a page that waits for the summaries of others, its own explanation follows.
            if (event.kind === 'summary' && !event.delta && explainedNow.current.has(event.page)) return prev?.page === event.page ? null : prev
            if (event.kind === 'summary') return { ...base, summarizing: event.delta || undefined }
            return { ...grown(base, event), summarizing: undefined }
          })
        } else {
          setLiveQuestion((prev) =>
            prev && prev.page === event.page && event.kind !== 'summary' ? grown(prev, event) : prev,
          )
        }
      }),
    [],
  )

  useEffect(
    () =>
      window.tutor.onSummaries((state) => {
        setSummaries(state)
        // Tried again: what went wrong the last time is no longer what there is to say.
        if (state.filling) setSummaryError(null)
        // Written for a question, or at the reader's wish: no page follows that would take the place of what was shown meanwhile.
        else if (!gen.current.running) setLiveTrunk((live) => (live && !live.text && !live.thinking ? null : live))
      }),
    [],
  )

  // The model can ask to look at any page; draw it from the open PDF.
  const pdfRef = useRef(pdf)
  pdfRef.current = pdf
  useEffect(
    () =>
      window.tutor.onRenderPage(async (wanted) => {
        const open = pdfRef.current
        return open && wanted >= 1 && wanted <= open.numPages ? pageToJpegBase64(open, wanted) : null
      }),
    [],
  )

  // How far explanations should reach right now: the whole PDF, or a few pages past the one being read.
  // During a lesson the teacher turns the pages: where explanations follow the reading, no new one is begun
  // for that, and they go on by themselves once the lesson is over.
  const target = settings ? (lesson.active && settings.generation.mode === 'ahead' ? 0 : generationTarget(settings.generation, page, numPages)) : 0
  const behind = nextPage <= target

  // What the generation loop looks at. It reads these through a ref, so it always sees the current
  // values without being restarted: turning pages moves the target but never interrupts a request.
  const live = useRef({ pdf, paused, readonly, target })
  live.current = { pdf, paused, readonly, target }
  // `token` changes whenever a document is (re)opened; a loop that started for an older one stops.
  // `opening`: a document is being (re)opened, and what the window shows is not yet what the main process holds.
  const gen = useRef({ running: false, failed: false, token: 0, opening: false })
  const kickRef = useRef<() => void>(() => {})

  // The trunk generates itself: one page after another, up to the target. There is only ever one
  // loop and one request; a page that finishes is always recorded, whatever the reader did meanwhile.
  kickRef.current = () => {
    const g = gen.current
    const wanted = (): boolean => {
      const now = live.current
      return !g.opening && !!now.pdf && !now.paused && !now.readonly && !g.failed && pageAfter(trunkReach.current, skippedNow.current) <= now.target
    }
    if (g.running || !wanted()) return
    g.running = true
    const token = g.token
    const fail = (message: string): void => {
      g.failed = true
      setGenError(message)
    }
    // A request failed: generation stops, and the notice says why and what can be done.
    const stop = (result: { code: string; message: string }): void => {
      if (result.code === 'stale-thinking') setStaleThinking('generation')
      if (result.code === 'auth') setNeedKey(true)
      fail(result.message)
    }
    void (async () => {
      try {
        while (token === g.token && wanted()) {
          const doc = live.current.pdf!
          const p = pageAfter(trunkReach.current, skippedNow.current)
          if (p > doc.numPages) return
          let imageBase64: string
          try {
            imageBase64 = await pageToJpegBase64(doc, p)
          } catch (error) {
            if (token === g.token) fail(t('第 {p} 页渲染失败：{msg}', { p, msg: error instanceof Error ? error.message : String(error) }))
            return
          }
          if (token !== g.token || !wanted()) return
          // Marked to be left out while it was being drawn.
          if (skippedNow.current.has(p)) continue
          setLiveTrunk({ page: p, thinking: '', text: '' })
          const result = await window.tutor.generatePage({ page: p, total: doc.numPages, imageBase64 })
          // Another document was opened meanwhile: its state came fresh from the file, nothing to add here.
          if (token !== g.token) return
          setLiveTrunk(null)
          if (!result.ok) {
            stop(result)
            return
          }
          trunkReach.current = p
          setTrunk((pages) => [...pages, result.value])
          // Its summary is written at once, while what was sent for it is still in the cache: also when
          // generation is to pause here. A page is done once it has both.
          const summarized = await window.tutor.summarizePages()
          if (token !== g.token) return
          setLiveTrunk(null)
          if (!summarized.ok) {
            stop(summarized)
            return
          }
        }
      } finally {
        g.running = false
        // Something may have changed in the last moment (a new document, a higher target): look again.
        kickRef.current()
      }
    })()
  }

  useEffect(() => {
    kickRef.current()
  }, [pdf, readonly, run, paused, behind])

  /**
   * The reader's yes in the notice after the API refused thinking written under another system prompt or other tools: it is recorded,
   * and what was refused is asked for again: generation goes on, and the answer is written anew.
   */
  const dropStaleThinking = async (): Promise<void> => {
    const from = staleThinking
    if (!(await window.tutor.dropStaleThinking()).ok) return
    setStaleThinking(null)
    if (from === 'generation') return retry()
    const refused = staleAnswer.current
    staleAnswer.current = null
    if (!refused) return
    const asked = branches[refused.page] ?? []
    const index = asked.findIndex((m) => m.id === refused.answerId)
    if (index >= 0) void runThread(asked.slice(0, index), [], (target) => window.tutor.regenerateAnswer({ page: target, answerId: refused.answerId }), refused.page)
  }

  const pause = (): void => {
    if (!doc) return
    // The page being written is finished and kept, with its summary; the loop then asks for no further one.
    setPaused(true)
    setGenError(null)
    setStaleThinking((s) => (s === 'generation' ? null : s))
  }

  const resume = (): void => {
    if (!doc) return
    gen.current.failed = false
    // A page that failed while generation was paused left its notice: going on takes it away, as it does after any stop.
    setGenError(null)
    setStaleThinking((s) => (s === 'generation' ? null : s))
    setPaused(false)
  }

  // The questions written while an answer is being worked on. What the model's next request takes along is shown
  // where it joined: after what there was of the answer by then.
  const waiting = useRef<WaitingQuestions | null>(null)
  useEffect(
    () =>
      window.tutor.onTakeWaiting((on) => {
        const taken = waiting.current?.take(on) ?? []
        if (taken.length) {
          setLiveQuestion((prev) => (prev && prev.page === on ? sent(on, taken, [...prev.earlier, { ...prev, earlier: [] }]) : prev))
        }
        return taken
      }),
    [],
  )

  /**
   * Runs one change to the question thread of a page, the current one unless another is named. While the model
   * answers, the thread shows `shown` plus the streaming reply. Afterwards it is what the main process kept;
   * when that is nothing, because another answer to a question came to nothing, it goes back to what it was.
   */
  const runThread = async (
    shown: QaView[],
    questions: Question[],
    call: (target: number) => Promise<ApiResult<QaView[]>>,
    target = page,
  ): Promise<void> => {
    const before = branches[target] ?? []
    const opened = docSeq.current
    setAskError(null)
    setStaleThinking((s) => (s === 'question' ? null : s))
    setBranches((b) => ({ ...b, [target]: shown }))
    setLiveQuestion(sent(target, questions))
    const result = await call(target)
    // Another document is shown by now. What was kept is in the file of this one.
    if (opened !== docSeq.current) return
    setLiveQuestion(null)
    const kept = result.ok ? result.value : result.thread
    if (!result.ok) {
      if (result.code === 'auth') setNeedKey(true)
      // Stopped by the reader: not an error to report.
      if (result.code === 'stale-thinking') {
        const last = kept?.at(-1)
        staleAnswer.current = last?.stopped && last.role === 'assistant' ? { page: target, answerId: last.id } : null
        setStaleThinking('question')
      }
      // The summaries it waited for were not written: told as that, once, whoever else waited for them.
      else if (result.code === 'summaries') setSummaryError(result.message)
      // Told as the request reported it, whatever is kept of the answer: what the answer says of itself is for later.
      else if (result.code !== 'aborted') setAskError(result.message)
    }
    // Not even taken in by the main process: what was asked stays in view all the same.
    const asked = questions.map((q, i): QaView => ({ id: `unsent-${i}`, role: 'user', thinking: '', text: q.text, images: q.images }))
    setBranches((b) => ({ ...b, [target]: kept ?? (asked.length ? [...shown, ...asked] : before) }))
  }

  const thread = branches[page] ?? []

  // A question that had to wait is asked on the page it was written for, which need not be the one shown.
  const ask = (on: number, questions: Question[]): Promise<void> =>
    runThread(branches[on] ?? [], questions, (target) => window.tutor.ask({ page: target, questions }), on)

  // A question on a page is sent with the summaries of the pages before it. While some of those are missing and
  // nobody is writing them, none can be asked there: the reader has them written first.
  const summariesOn = settings?.summary.enabled ?? false
  const lackingBefore = (on: number): number => (summariesOn ? summaries.lacking.filter((p) => p < on).length : 0)
  const summariesDue = (on: number): boolean => !summaries.filling && lackingBefore(on) > 0
  const dueHere = !readonly && explained.has(page) && summariesDue(page)

  // Whether a question can be written for this page: it is sent at once, or as soon as what it waits for is done.
  const canAsk = !readonly && !dueHere && (explained.has(page) || liveTrunk?.page === page)

  /** Has every page summarised that lacks it, at the reader's wish. Joins the summaries being written, if any are. */
  const fillSummaries = async (): Promise<void> => {
    const opened = docSeq.current
    setSummaryError(null)
    const result = await window.tutor.summarizePages()
    if (opened !== docSeq.current || result.ok) return
    if (result.code === 'auth') setNeedKey(true)
    setSummaryError(result.message)
  }

  const regenerate = (answerId: string): void => {
    const index = thread.findIndex((m) => m.id === answerId)
    if (index < 0) return
    void runThread(thread.slice(0, index), [], (target) => window.tutor.regenerateAnswer({ page: target, answerId }))
  }

  const editQuestion = (questionId: string, text: string, images: ImageAttachment[]): void => {
    const index = thread.findIndex((m) => m.id === questionId)
    if (index < 0) return
    void runThread(thread.slice(0, index), [{ text, images }], (target) =>
      window.tutor.editQuestion({ page: target, questionId, text, images }),
    )
  }

  const deleteQuestion = async (questionId: string): Promise<void> => {
    const target = page
    const result = await window.tutor.deleteQuestion({ page: target, questionId })
    if (result.ok) setBranches((b) => ({ ...b, [target]: result.value }))
    else setAskError(result.message)
  }

  const deleteAnswer = async (messageId: string): Promise<void> => {
    const target = page
    const result = await window.tutor.deleteAnswer({ page: target, messageId })
    if (result.ok) setBranches((b) => ({ ...b, [target]: result.value }))
    else setAskError(result.message)
  }

  const skipPages = async (pages: number[], skip: boolean): Promise<void> => {
    for (const each of pages) {
      const result = await window.tutor.skipPage({ page: each, skip, total: numPages })
      if (result.ok) changeSkipped(result.value)
      else {
        setAskError(result.message)
        return
      }
    }
  }

  // Generation waits afterwards: it would write the pages again at once, before anything could be changed.
  const removeExplanation = async (following: boolean): Promise<void> => {
    const result = await window.tutor.removeExplanation({ page, following })
    if (!result.ok) {
      setGenError(result.message)
      return
    }
    applyState(result.value)
    setPaused(true)
  }

  /** Has the explained pages summarised that lack it. Answers with what went wrong, if something did. */
  const summarizeNow = async (token: number): Promise<{ code: string; message: string } | null> => {
    const summarized = await window.tutor.summarizePages()
    if (token === gen.current.token) setLiveTrunk(null)
    return summarized.ok ? null : summarized
  }

  /** Explains a page again that was removed from between others. It takes the place of the generation loop meanwhile. */
  const explainAgain = async (p: number): Promise<void> => {
    const g = gen.current
    if (!pdf || g.running || g.opening) return
    g.running = true
    const token = g.token
    setGenError(null)
    setStaleThinking(null)
    setLiveTrunk({ page: p, thinking: '', text: '' })
    try {
      const imageBase64 = await pageToJpegBase64(pdf, p)
      const result = await window.tutor.generatePage({ page: p, total: pdf.numPages, imageBase64 })
      if (token !== g.token) return
      if (result.ok) {
        setTrunk((pages) => [...pages, result.value].sort((a, b) => a.page - b.page))
        changeSkipped([...skippedNow.current].filter((other) => other !== p))
      }
      // Like every page, it has its summary written right after it.
      const failed = !result.ok ? result : await summarizeNow(token)
      if (failed && token === g.token) {
        if (failed.code === 'stale-thinking') setStaleThinking('generation')
        if (failed.code === 'auth') setNeedKey(true)
        setGenError(failed.message)
      }
    } catch (error) {
      if (token === g.token) setGenError(t('第 {p} 页渲染失败：{msg}', { p, msg: error instanceof Error ? error.message : String(error) }))
    } finally {
      if (token === g.token) setLiveTrunk(null)
      g.running = false
      kickRef.current()
    }
  }

  const goto = useCallback(
    (next: number): void => setPage(Math.min(Math.max(1, next), Math.max(1, numPages))),
    [numPages],
  )

  // A profile for which no model was chosen yet takes the first one its endpoint lists. Asked once for each
  // state of the settings: without a key, say, there is nothing to list until one is saved.
  const askedModel = useRef('')
  useEffect(() => {
    const active = settings?.profiles.find((p) => p.id === settings.activeProfileId)
    if (!settings || !active || active.model) return
    const state = `${active.id}:${settings.revision}`
    if (askedModel.current === state) return
    askedModel.current = state
    void window.tutor.chooseModel().then((result) => {
      if (result.ok) setSettings(result.value)
    })
  }, [settings])

  // Settings saved in another window: show them here too. Requests read them fresh, so nothing is reloaded.
  useEffect(
    () =>
      window.tutor.onSettingsChanged((view) => {
        setSettings(view)
        setNeedKey(false)
      }),
    [],
  )

  // Whether the document's vectors can still be used changes with the settings and with its sets of vectors.
  useEffect(
    () =>
      window.tutor.onVectorNotices(({ lostEmbedder, otherEmbedder }) =>
        setDoc((doc) => {
          if (!doc) return doc
          const { lostEmbedder: _lost, otherEmbedder: _other, ...rest } = doc
          return { ...rest, ...(lostEmbedder ? { lostEmbedder } : {}), ...(otherEmbedder ? { otherEmbedder } : {}) }
        }),
      ),
    [],
  )

  // Ctrl+N (Cmd+N) opens another window.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'n') {
        event.preventDefault()
        void window.tutor.newWindow()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Arrow keys flip pages unless the user is typing.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const tag = (event.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || showSettings) return
      if (event.key === 'ArrowRight' || event.key === 'PageDown') setPage((p) => Math.min(p + 1, Math.max(1, numPages)))
      if (event.key === 'ArrowLeft' || event.key === 'PageUp') setPage((p) => Math.max(1, p - 1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [numPages, showSettings])

  // MinerU analyses the whole PDF once, which uploads it to the service.
  const analyseLayout = async (): Promise<void> => {
    if (!pdf || analysis) return
    const seq = docSeq.current
    setTranslateError(null)
    setAnalysis({ stage: 'uploading' })
    const result = await window.tutor.analyseLayout({ numPages: pdf.numPages })
    if (seq !== docSeq.current) return
    setAnalysis(null)
    if (result.ok) setTranslation(result.value)
    else if (result.code !== 'aborted') setTranslateError(result.message)
  }

  // One page is translated by a request of its own. Several pages can be under way at once.
  // Answers with what went wrong, or null.
  const translateOne = async (target: number): Promise<string | null> => {
    if (!pdf || translating.has(target)) return null
    const seq = docSeq.current
    const done = (): void =>
      setTranslating((current) => {
        const next = new Set(current)
        next.delete(target)
        return next
      })
    setTranslating((current) => new Set(current).add(target))
    try {
      const imageBase64 = await pageToJpegBase64(pdf, target)
      const result = await window.tutor.translatePage({ page: target, imageBase64 })
      // Another document was opened meanwhile.
      if (seq !== docSeq.current) return null
      if (result.ok) setTranslation((current) => ({ ...current, pages: { ...current.pages, [target]: result.value } }))
      return result.ok ? null : t('翻译没有完成：{error}', { error: result.message })
    } catch (error) {
      return seq === docSeq.current ? t('翻译没有完成：{error}', { error: error instanceof Error ? error.message : String(error) }) : null
    } finally {
      done()
    }
  }
  const translatePage = async (): Promise<void> => {
    setTranslateError(null)
    const error = await translateOne(page)
    if (error) setTranslateError(error)
  }

  // The pages that have text to translate and no translation yet.
  const untranslated = useMemo(
    () => (translation.layout ?? []).flatMap((each, index) => (each.blocks.length > 0 && !translation.pages[index + 1] ? [index + 1] : [])),
    [translation],
  )
  // Every page still to translate, from the first on, as many at the same time as the profile that translates
  // is set to send. No further page is begun once one has failed or the work is called off: the pages in work
  // are then still finished.
  const translateAll = async (): Promise<void> => {
    if (!pdf || translatingAll || untranslated.length === 0) return
    const seq = docSeq.current
    const targets = untranslated
    stopTranslatingAll.current = false
    setTranslateError(null)
    setTranslatingAll({ done: 0, total: targets.length })
    // The profile chosen for translating, or else the one the explanations are written with.
    const translator = settings?.profiles.find((p) => p.id === settings.translation.profileId) ?? settings?.profiles.find((p) => p.id === settings.activeProfileId)
    let next = 0
    let done = 0
    let failed = false
    const work = async (): Promise<void> => {
      while (!failed && !stopTranslatingAll.current && seq === docSeq.current && next < targets.length) {
        const target = targets[next++]
        const error = await translateOne(target)
        if (seq !== docSeq.current) return
        if (error) {
          // Only the first failure is reported: the others under way mostly fail for the same reason.
          if (!failed) setTranslateError(t('第 {page} 页：{error}', { page: target, error }))
          failed = true
          return
        }
        setTranslatingAll({ done: ++done, total: targets.length })
      }
    }
    await Promise.all(Array.from({ length: Math.min(fitConcurrency(translator?.concurrency), targets.length) }, work))
    if (seq !== docSeq.current) return
    setTranslatingAll(null)
  }

  /** Converts a context of an earlier format. `summarize`: the pages that have no summary get theirs right away. */
  const convert = async (summarize: boolean): Promise<void> => {
    const result = await window.tutor.convertDocument()
    if (!result.ok) {
      setGenError(t('转换没有成功，文件没有改动：{message}', { message: result.message }))
      return
    }
    applyState(result.value)
    // Left for later: a question on a page with pages before it that lack theirs asks for them, and so does the next page.
    if (!summarize) return
    // Each in a request of its own.
    const g = gen.current
    if (g.running) return
    g.running = true
    const token = g.token
    try {
      const failed = await summarizeNow(token)
      if (failed && token === g.token) {
        if (failed.code === 'auth') setNeedKey(true)
        g.failed = true
        setGenError(failed.message)
      }
    } finally {
      g.running = false
      kickRef.current()
    }
  }

  // The notices these answer go away by themselves: the window is told what there is to say of the vectors now.
  // The state that comes back is not taken over, so that pages being explained meanwhile are left alone.
  const renewVectors = async (): Promise<void> => {
    const result = await window.tutor.renewVectors()
    if (!result.ok) setGenError(result.message)
  }

  const keepVectors = async (): Promise<void> => {
    const result = await window.tutor.keepVectors()
    if (!result.ok) setGenError(result.message)
  }

  const regenerateAll = async (): Promise<void> => {
    if (!window.confirm(t('将为整份课件重新生成讲解。原有的讲解和问答会改名保留为备份文件。继续吗？'))) return
    const result = await window.tutor.resetDocument()
    if (!result.ok) {
      setGenError(result.message)
      return
    }
    applyState(result.value)
    resume()
    setRun((r) => r + 1)
  }

  const retry = (): void => {
    gen.current.failed = false
    setGenError(null)
    setAskError(null)
    setStaleThinking(null)
    setRun((r) => r + 1)
  }

  // New settings count from the next request on, which reads them fresh. Nothing is reloaded: a page being
  // written is finished as it was begun.
  const settingsLayer = showSettings && (
    <SettingsPage
      onClose={() => {
        setShowSettings(false)
        // Signing a saved profile in or out holds at once, whether or not the page is saved afterwards.
        void window.tutor.getSettings().then(setSettings)
      }}
      onSaved={(view) => {
        setSettings(view)
        setShowSettings(false)
        setNeedKey(false)
        // Generation that had stopped on an error stays stopped: the reader goes on with it when they choose to.
      }}
    />
  )

  // The model is read fresh for every request: a page being written is finished by the model that began it,
  // and the next one is asked of the new model. Nothing is reloaded.
  const selectModel = async (profileId: string, model: string): Promise<void> => {
    const result = await window.tutor.selectModel({ profileId, model })
    if (!result.ok) {
      setGenError(result.message)
      return
    }
    setSettings(result.value)
    setNeedKey(false)
    // Generation that had stopped on an error stays stopped: the reader goes on with it when they choose to.
  }

  // Effort is read fresh for every request as well.
  const selectEffort = async (effort: Effort, effortEnabled: boolean): Promise<void> => {
    const active = settings?.profiles.find((p) => p.id === settings.activeProfileId)
    if (!active) return
    const result = await window.tutor.selectModel({ profileId: active.id, model: active.model, effort, effortEnabled })
    if (result.ok) setSettings(result.value)
    else setGenError(result.message)
  }

  const switchVersion = async (messageId: string, direction: -1 | 1): Promise<void> => {
    const target = page
    const result = await window.tutor.switchVersion({ page: target, messageId, direction })
    if (result.ok) setBranches((b) => ({ ...b, [target]: result.value }))
    else setAskError(result.message)
  }

  // The language is set before anything below is drawn. The `key` makes everything draw itself anew
  // when it changes, so no text of the language before is left standing.
  const language = setLocale(settings?.locale)

  // The pages translated so far are kept by language: with another language of the explanations, others count.
  const openPdf = doc?.pdfPath
  useEffect(() => {
    if (!openPdf) return
    const seq = docSeq.current
    void window.tutor.translation().then((found) => {
      if (found.ok && seq === docSeq.current) setTranslation(found.value)
    })
  }, [language, settings?.explainLanguage, openPdf])

  // Everything that went wrong is told in a floating notice over the PDF, whatever is showing in the columns.
  const STALE = t('接口拒绝了这次请求：对话里已有的思考内容是在不同的系统提示词、工具设置或前文下生成的。继续的话，模型将读不到这些思考；讲解和回答的正文不受影响，这个选择会记在课件的记录里。')
  const errors: Toast[] = [
    ...(staleThinking ? [{ id: `stale:${staleThinking}`, kind: 'error' as const, text: STALE, actions: [{ label: t('不带之前的思考继续'), run: () => void dropStaleThinking() }] }] : []),
    ...(needKey
      ? [{ id: 'key', kind: 'error' as const, text: genError ?? askError ?? summaryError ?? t('当前这组 API 配置没有可用的密钥，或密钥无效。'), actions: [{ label: t('打开设置'), run: () => setShowSettings(true) }] }]
      : []),
    ...(genError && !needKey && staleThinking !== 'generation' ? [{ id: `generation:${genError}`, kind: 'error' as const, text: t('讲解生成已暂停：{error}', { error: genError }) }] : []),
    ...(askError && !needKey && staleThinking !== 'question' ? [{ id: `answer:${askError}`, kind: 'error' as const, text: t('回答没有完成：{error}', { error: askError }) }] : []),
    // Generation that stopped for the same summaries has said so already.
    ...(summaryError && !needKey && summaryError !== genError ? [{ id: `summaries:${summaryError}`, kind: 'error' as const, text: t('概述没有补齐：{error}', { error: summaryError }) }] : []),
    ...(lessonError ? [{ id: `lesson:${lessonError}`, kind: 'error' as const, text: t('课堂：{error}', { error: lessonError }) }] : []),
  ]
  // What state the record of the PDF is in, where the reader should know of it or can do something about it. Told the
  // same way; put away, it is told again when the PDF is opened anew.
  const record = doc?.pdfPath ?? ''
  const states: Toast[] = [
    ...(doc?.status === 'newer' ? [{ id: `newer:${record}`, kind: 'state' as const, text: t('这份讲解由更新版本的 Digital Tutor 写成。为避免损坏，目前为只读；更新应用后可以继续。') }] : []),
    ...(doc?.status === 'older'
      ? [
          doc.convertible
            ? {
                id: `older:${record}`,
                kind: 'state' as const,
                // What the file would hold once converted is what is shown: the pages that would lack a summary are known.
                text: t('这份讲解是旧版本的格式，目前为只读。转换成新格式后可以继续；转换前的文件会保留在课件记录目录的 old 文件夹里，旧版本的 Digital Tutor 不能再打开转换后的文件。') + (summariesOn && doc.summaries.lacking.length > 0 ? t('有 {count} 页还没有概述，可以在转换时一起补上，也可以之后再补（每页一次请求）。补概述用的模型可以在下方更换。', { count: doc.summaries.lacking.length }) : ''),
                actions: [
                  { label: t('转换'), run: () => void convert(false) },
                  ...(summariesOn && doc.summaries.lacking.length > 0 && activeModelName
                    ? [{ label: t('转换并用 {model} 补齐概述', { model: activeModelName }), run: () => void convert(true) }]
                    : []),
                ],
              }
            : { id: `older:${record}`, kind: 'state' as const, text: t('这份讲解的格式太旧，无法转换，只能查看。') },
        ]
      : []),
    ...(doc?.lostEmbedder
      ? [
          {
            id: `lost-embedder:${record}`,
            kind: 'state' as const,
            text: t('这份课件的问答是用配置“{profile}”的嵌入模型 {model} 建立索引的，这组配置现在不能用了。在它恢复之前，问答只能按关键词查找。', doc.lostEmbedder),
            actions: [{ label: t('用现在的嵌入模型再建一套索引'), run: () => void renewVectors() }],
          },
        ]
      : []),
    ...(doc?.otherEmbedder
      ? [
          {
            id: `other-embedder:${record}`,
            kind: 'state' as const,
            text: t('这份课件的问答是用配置“{profile}”的嵌入模型 {model} 建立索引的，设置里现在选的是“{chosenProfile}”的 {chosenModel}。要用现在选的模型再建一套吗？建好之前和不建的话，都继续用原来的那一套。', {
              profile: doc.otherEmbedder.has.profile,
              model: doc.otherEmbedder.has.model,
              chosenProfile: doc.otherEmbedder.chosen.profile,
              chosenModel: doc.otherEmbedder.chosen.model,
            }),
            actions: [
              { label: t('再建一套'), run: () => void renewVectors() },
              { label: t('继续用原来的'), run: () => void keepVectors() },
            ],
          },
        ]
      : []),
    ...(doc?.status === 'pdf-changed'
      ? [
          {
            id: `pdf-changed:${record}`,
            kind: 'state' as const,
            text: t('课件文件在生成讲解之后被修改过，已有讲解可能与当前内容不符。目前为只读。'),
            actions: [{ label: t('重新生成'), run: () => void regenerateAll() }],
          },
        ]
      : []),
  ]
  const notices = [...errors, ...states]
  const noticeIds = notices.map((notice) => notice.id).join('\n')
  // One that is no longer told is forgotten, so that it is shown when it is told again.
  useEffect(() => {
    setClosed((current) => (current.every((id) => noticeIds.split('\n').includes(id)) ? current : current.filter((id) => noticeIds.split('\n').includes(id))))
  }, [noticeIds])
  const toasts = notices.filter((notice) => !closed.includes(notice.id)).map((notice) => ({ ...notice, close: { run: () => setClosed((current) => [...current, notice.id]) } }))

  // What waits for the reader to act. The column of explanations says it; with that column put away it is
  // said over the PDF, and with the window behind others by a notification of the system.
  const waitingFor: string | null =
    !doc || !pdf
      ? null
      : staleThinking
        ? t('接口拒绝了之前的思考内容，需要你确认后才能继续')
        : needKey
          ? t('当前这组 API 配置没有可用的密钥，或密钥无效。')
          : genError
            ? t('讲解生成已暂停：{error}', { error: genError })
            : askError
              ? t('回答没有完成：{error}', { error: askError })
              : liveQuestion?.approval || lessonApproval
                ? t('AI 想修改笔记，等待你批准')
                : null
  const finished = !doc || !pdf || readonly ? null : nextPage > numPages
  const [dismissed, setDismissed] = useState<string | null>(null)
  const told = useRef<{ waiting: string | null; path: string | null; finished: boolean | null }>({ waiting: null, path: null, finished: null })
  useEffect(() => {
    const before = told.current
    const path = doc?.pdfPath ?? null
    told.current = { waiting: waitingFor, path, finished }
    if (!waitingFor) setDismissed(null)
    const notify = (body: string): void => {
      if (document.hasFocus() || !doc) return
      const notification = new Notification(doc.name, { body })
      notification.onclick = () => {
        setLayout((current) => ({ ...current, ai: true }))
        void window.tutor.showWindow()
      }
    }
    if (waitingFor && waitingFor !== before.waiting) notify(waitingFor)
    // Only a course that was seen unfinished in this window is reported as finished.
    else if (finished && before.finished === false && before.path === path) notify(t('全部讲解已生成完'))
  }, [waitingFor, finished, doc])

  if (!doc || !pdf) {
    return (
      <div className="welcome" key={language}>
        <div className="logo-mark big">
          <Icon name="sparkles" size={26} />
        </div>
        <h1>Digital Tutor</h1>
        <p>{t('打开一份 PDF 课件，AI 会逐页为你讲解。')}</p>
        <button className="primary" onClick={() => void open()} disabled={opening}>
          {opening ? t('正在打开…') : t('打开 PDF 课件')}
        </button>
        <button className="link" onClick={() => setShowSettings(true)}>
          {t('设置')}
        </button>
        <button className="link" onClick={() => void window.tutor.newWindow()} title={t('再开一个窗口（Ctrl+N）')}>
          {t('新窗口')}
        </button>
        {openError && <p className="error-text">{openError}</p>}
        {settingsLayer}
      </div>
    )
  }

  const generationDone = readonly || nextPage > numPages
  // Caught up with the reader in "ahead" mode: more pages follow when they read on.
  const generationIdle = !generationDone && !paused && !behind && !genError && !liveTrunk
  const askHint = readonly
    ? t('只读模式，无法提问')
    : dueHere
      ? t('补齐前面页面的概述后才能提问')
      : !canAsk
        ? t('这一页的讲解生成后才能提问')
        : liveQuestion
          ? t('正在回答，可以先写下一个问题…')
          : !explained.has(page)
            ? t('正在讲解这一页，可以先写问题…')
            : t('就第 {page} 页提问，可以粘贴图片…', { page })

  return (
    <PageLinkContext.Provider value={goto}>
    <div className="app" key={language}>
      <header className="topbar">
        <div className="top-left">
          <div className="logo">
            <div className="logo-mark">
              <Icon name="sparkles" size={16} />
            </div>
            <span>Digital Tutor</span>
          </div>
          <span className="divider" />
          <span className="doc-name" title={doc.pdfPath}>
            {doc.name}
          </span>
        </div>
        <div className="top-right">
          {/* Where explanations follow the reading they rest during a lesson, and say nothing of themselves meanwhile. */}
          {!(lesson.active && settings?.generation.mode === 'ahead') && (
            <GenStatus
              numPages={numPages}
              generated={reach}
              explainedCount={trunk.length}
              nextPage={nextPage}
              skipped={skipped.size}
              generationDone={generationDone}
              generationIdle={generationIdle}
              generationStopped={!paused && (genError !== null || needKey)}
              paused={paused}
              pausing={paused && liveTrunk !== null}
              summarizing={liveTrunk?.summarizing ?? null}
              summaryProgress={summaries.filling ? (summaries.progress ?? null) : null}
              onPause={pause}
              onResume={resume}
              onRetry={retry}
            />
          )}
          <button className="secondary" onClick={() => void open()} disabled={opening}>
            <Icon name="book" size={15} />
            {t('打开课件')}
          </button>
          <button className="icon-btn" onClick={() => void window.tutor.newWindow()} aria-label={t('新窗口')} title={t('新窗口（Ctrl+N）：再开一个窗口，打开另一份课件')}>
            <Icon name="window" />
          </button>
          <button className="icon-btn" onClick={() => setShowSettings(true)} aria-label={t('设置')} title={t('设置')}>
            <Icon name="settings" />
          </button>
        </div>
      </header>
      {/* The width of the column of explanations is told to the styles: the floating notices take it while it shows. */}
      <main className="body" style={{ '--ai-width': `${columns.aiWidth}px` } as CSSProperties}>
        {layout.thumbs && (
          <>
        <Thumbnails
          width={columns.thumbsWidth}
          pdf={pdf}
          numPages={numPages}
          current={page}
          explained={explained}
          skipped={skipped}
          skippableFrom={readonly ? Infinity : Math.max(reach, liveTrunk?.page ?? 0) + 1}
          onSkip={(pages, skip) => void skipPages(pages, skip)}
          generating={liveTrunk?.page ?? null}
          aspect={aspect}
          onSelect={goto}
        />
            <Splitter
              label={t('缩略图栏的宽度')}
              onDrag={(x) => changeLayout({ thumbsWidth: clampTo(x, THUMBS_RANGE) })}
              onReset={() => changeLayout({ thumbsWidth: DEFAULT_LAYOUT.thumbsWidth })}
            />
          </>
        )}
        <Viewer
          lesson={lesson.active ? { teacher: lesson.teacherLaser, own: lesson.ownLaser, highlight: lesson.highlight, teacherPage: lesson.teacherPage, following: lesson.following, onFollow: lesson.follow, laserOn: lesson.laserOn, onLaser: lesson.setLaserOn, pen: lesson.pen } : null}
          thumbsShown={layout.thumbs}
          onToggleThumbs={() => changeLayout({ thumbs: !layout.thumbs })}
          aiShown={layout.ai}
          onToggleAi={() => changeLayout({ ai: !layout.ai })}
          aiWaiting={layout.ai ? null : waitingFor}
          aiBanner={Boolean(liveQuestion?.approval || lessonApproval) && dismissed !== waitingFor}
          toasts={toasts}
          onDismissBanner={() => setDismissed(waitingFor)}
          translation={{
            blocks: translation.layout ? (translation.layout[page - 1]?.blocks ?? []) : null,
            kept: translation.layout?.[page - 1]?.kept ?? [],
            formulas: translation.layout?.[page - 1]?.formulas ?? NO_FORMULAS,
            translated: translation.pages[page] ?? null,
            busy: translating.has(page),
            error: translateError,
          }}
          onTranslate={() => void translatePage()}
          all={{ left: untranslated.length, progress: translatingAll }}
          onTranslateAll={() => void translateAll()}
          onCancelTranslateAll={() => {
            stopTranslatingAll.current = true
          }}
          onDismissTranslationError={() => setTranslateError(null)}
          mineru={{
            // A service of the reader's own needs no token.
            hasKey: settings?.mineru.service === 'local' || (settings?.mineruKey ?? false),
            local: settings?.mineru.service === 'local',
            progress: !analysis
              ? null
              : analysis.stage === 'uploading'
                ? settings?.mineru.service === 'local' ? t('正在把课件交给本机的 MinerU 服务…') : t('正在把课件上传到 MinerU…')
                : analysis.stage === 'starting'
                  ? t('正在启动本机的 MinerU 服务…')
                : analysis.stage === 'waiting'
                  ? t('已上传，等待 MinerU 开始解析…')
                  : analysis.stage === 'parsing'
                    ? analysis.total > 0 ? t('MinerU 正在解析：{done} / {total} 页', { done: analysis.done, total: analysis.total }) : t('MinerU 正在解析…')
                    : t('正在取回解析结果…'),
          }}
          onAnalyse={() => void analyseLayout()}
          onCancelAnalysis={() => void window.tutor.cancelLayout()}
          onOpenSettings={() => setShowSettings(true)}
          pdf={pdf}
          page={page}
          numPages={numPages}
          onPage={goto}
          canAsk={canAsk || quoteTo.current === 'lesson'}
          onQuote={(item, send) => quoteSelection({ ...item, page }, send)}
        />
        {layout.ai && (
          <Splitter
            label={t('讲解栏的宽度')}
            onDrag={(x) => changeLayout({ aiWidth: fitLayout({ ...layout, aiWidth: window.innerWidth - x }, window.innerWidth).aiWidth })}
            onReset={() => changeLayout({ aiWidth: DEFAULT_LAYOUT.aiWidth })}
          />
        )}
        <AiPanel
          width={columns.aiWidth}
          hidden={!layout.ai}
          page={page}
          numPages={numPages}
          explanation={trunk.find((p) => p.page === page)}
          liveTrunk={liveTrunk}
          generated={reach}
          nextPage={nextPage}
          skipped={skipped}
          onSkip={(skip) => void skipPages([page], skip)}
          canChangePages={!readonly && !liveTrunk && !liveQuestion && (paused || generationIdle || generationDone || genError !== null)}
          onRemove={(following) => void removeExplanation(following)}
          onExplainAgain={() => void explainAgain(page)}
          generationStopped={!paused && (genError !== null || needKey)}
          onSwitchVersion={(id, direction) => void switchVersion(id, direction)}
          paused={paused}
          pausing={paused && liveTrunk !== null}
          onResume={resume}
          onRetry={retry}
          qa={branches[page] ?? []}
          liveQuestion={liveQuestion}
          canAsk={canAsk}
          canWrite={!readonly && !dueHere}
          summariesDue={dueHere ? { before: lackingBefore(page), all: summaries.lacking.length, fill: () => void fillSummaries() } : null}
          awaitingSummaries={summaries.filling && liveQuestion !== null && lackingBefore(liveQuestion.page) > 0}
          ready={(on) => !readonly && !opening && !liveQuestion && explained.has(on) && !summariesDue(on)}
          docKey={doc.pdfPath}
          waitingRef={waiting}
          askHint={askHint}
          onAsk={ask}
          answering={liveQuestion !== null}
          onStop={() => void window.tutor.stopAnswer()}
          canEdit={!readonly && !liveQuestion}
          onRegenerate={regenerate}
          onEditQuestion={editQuestion}
          onDeleteAnswer={(id) => void deleteAnswer(id)}
          onDeleteQuestion={(id) => void deleteQuestion(id)}
          notes={
            <NotesPanel
              text={notes.now}
              onChange={editNotes}
              onUndo={notes.past.length ? () => stepNotes(undone) : null}
              onRedo={notes.future.length ? () => stepNotes(redone) : null}
              fileName={`.tutor/${(doc?.name ?? '').replace(/\.pdf$/i, '')}/notes.md`}
              page={page}
              notice={notesNotice}
            />
          }
          quote={quote?.to === 'ask' ? quote : null}
          onQuote={quoteSelection}
          onQuoteTaken={quoteTaken}
          onLessonTab={setLessonTab}
          lesson={{
            active: lesson.active || lesson.ending,
            panel: <LessonPanel lesson={lesson} page={page} canBegin={!readonly && !opening} shown={lessonTab} quote={quote?.to === 'lesson' ? quote : null} onQuote={quoteSelection} onQuoteTaken={quoteTaken} />,
            controls: <LessonControls lesson={lesson} />,
            approval: lessonApproval,
          }}
          picker={settings && <ModelPicker settings={settings} onSelect={selectModel} onEffort={selectEffort} />}
          cacheIndicator={activeCache && <CacheIndicator settings={activeCache} last={lastCache} whole={!segment?.enabled} tokens={rewriteTokens} />}
          cacheNote={activeCache && <CacheNote settings={activeCache} last={lastCache} whole={!segment?.enabled} tokens={rewriteTokens} />}
        />
      </main>
      {settingsLayer}
    </div>
    </PageLinkContext.Provider>
  )
}
