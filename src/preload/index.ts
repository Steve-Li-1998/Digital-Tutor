import { contextBridge, ipcRenderer } from 'electron'
import type { LessonEvent } from '../shared/lesson'
import type { LayoutProgress, NotesChange, SettingsView, StreamEvent, SummaryState, TutorApi, VectorNotices } from '../shared/types'

const api: TutorApi = {
  chooseModel: () => ipcRenderer.invoke('chooseModel'),
  newWindow: () => ipcRenderer.invoke('newWindow'),
  showWindow: () => ipcRenderer.invoke('showWindow'),
  translation: () => ipcRenderer.invoke('translation'),
  translatePage: (args) => ipcRenderer.invoke('translatePage', args),
  analyseLayout: (args) => ipcRenderer.invoke('analyseLayout', args),
  cancelLayout: () => ipcRenderer.invoke('cancelLayout'),
  onLayoutProgress: (listener) => {
    const handler = (_event: unknown, progress: LayoutProgress): void => listener(progress)
    ipcRenderer.on('layoutProgress', handler)
    return () => ipcRenderer.removeListener('layoutProgress', handler)
  },
  localMinerU: (home) => ipcRenderer.invoke('localMinerU', home),
  installLocalMinerU: (home) => ipcRenderer.invoke('installLocalMinerU', home),
  cancelLocalMinerUInstall: () => ipcRenderer.invoke('cancelLocalMinerUInstall'),
  onLocalMinerU: (listener) => {
    const handler = (): void => listener()
    ipcRenderer.on('localMinerU', handler)
    return () => ipcRenderer.removeListener('localMinerU', handler)
  },
  pickPdf: () => ipcRenderer.invoke('pickPdf'),
  initialPdf: () => ipcRenderer.invoke('initialPdf'),
  openDocument: (pdfPath) => ipcRenderer.invoke('openDocument', pdfPath),
  resetDocument: () => ipcRenderer.invoke('resetDocument'),
  convertDocument: () => ipcRenderer.invoke('convertDocument'),
  renewVectors: () => ipcRenderer.invoke('renewVectors'),
  keepVectors: () => ipcRenderer.invoke('keepVectors'),
  vectorSets: () => ipcRenderer.invoke('vectorSets'),
  removeVectors: (key) => ipcRenderer.invoke('removeVectors', key),
  generatePage: (args) => ipcRenderer.invoke('generatePage', args),
  segmentState: () => ipcRenderer.invoke('segmentState'),
  rewriteTokens: (page) => ipcRenderer.invoke('rewriteTokens', page),
  summarizePages: () => ipcRenderer.invoke('summarizePages'),
  ask: (args) => ipcRenderer.invoke('ask', args),
  regenerateAnswer: (args) => ipcRenderer.invoke('regenerateAnswer', args),
  editQuestion: (args) => ipcRenderer.invoke('editQuestion', args),
  deleteQuestion: (args) => ipcRenderer.invoke('deleteQuestion', args),
  skipPage: (args) => ipcRenderer.invoke('skipPage', args),
  removeExplanation: (args) => ipcRenderer.invoke('removeExplanation', args),
  deleteAnswer: (args) => ipcRenderer.invoke('deleteAnswer', args),
  switchVersion: (args) => ipcRenderer.invoke('switchVersion', args),
  copyText: (text) => ipcRenderer.invoke('copyText', text),
  getSettings: () => ipcRenderer.invoke('getSettings'),
  revealKey: (of) => ipcRenderer.invoke('revealKey', of),
  saveSettings: (draft) => ipcRenderer.invoke('saveSettings', draft),
  chatgptSignIn: (profileId) => ipcRenderer.invoke('chatgptSignIn', profileId),
  chatgptCancelSignIn: () => ipcRenderer.invoke('chatgptCancelSignIn'),
  chatgptSignOut: (profileId) => ipcRenderer.invoke('chatgptSignOut', profileId),
  chatgptDiscardSignIns: () => ipcRenderer.invoke('chatgptDiscardSignIns'),
  listModels: (profileId, kind) => ipcRenderer.invoke('listModels', profileId, kind),
  selectModel: (args) => ipcRenderer.invoke('selectModel', args),
  getUsage: () => ipcRenderer.invoke('getUsage'),
  resetUsage: (model) => ipcRenderer.invoke('resetUsage', model),
  stopAnswer: () => ipcRenderer.invoke('stopAnswer'),
  lessons: () => ipcRenderer.invoke('lessons'),
  lessonEntries: (id) => ipcRenderer.invoke('lessonEntries', id),
  lessonBegin: (args) => ipcRenderer.invoke('lessonBegin', args),
  lessonEnd: () => ipcRenderer.invoke('lessonEnd'),
  lessonGo: (page) => ipcRenderer.invoke('lessonGo', page),
  lessonProgress: (report) => ipcRenderer.invoke('lessonProgress', report),
  lessonSay: (args) => ipcRenderer.invoke('lessonSay', args),
  lessonSilent: (silent) => ipcRenderer.invoke('lessonSilent', silent),
  lessonHear: (sound) => ipcRenderer.invoke('lessonHear', sound),
  lessonHeard: (args) => ipcRenderer.invoke('lessonHeard', args),
  lessonDelete: (id) => ipcRenderer.invoke('lessonDelete', id),
  onLesson: (listener) => {
    const handler = (_event: unknown, event: LessonEvent): void => listener(event)
    ipcRenderer.on('lesson', handler)
    return () => ipcRenderer.removeListener('lesson', handler)
  },
  saveNotes: (args) => ipcRenderer.invoke('saveNotes', args),
  onNotesChanged: (listener) => {
    const handler = (_event: unknown, text: string): void => listener(text)
    ipcRenderer.on('notesChanged', handler)
    return () => ipcRenderer.removeListener('notesChanged', handler)
  },
  onApproveNotes: (ask) => {
    const handler = (_event: unknown, request: { id: number; page: number; change: NotesChange }): void => {
      void ask(request.page, request.change)
        .catch(() => false)
        .then((approved) => ipcRenderer.send('notesApproved', { id: request.id, approved }))
    }
    ipcRenderer.on('approveNotes', handler)
    return () => ipcRenderer.removeListener('approveNotes', handler)
  },
  onSettingsChanged: (listener) => {
    const handler = (_event: unknown, view: SettingsView): void => listener(view)
    ipcRenderer.on('settingsChanged', handler)
    return () => ipcRenderer.removeListener('settingsChanged', handler)
  },
  onVectorNotices: (listener) => {
    const handler = (_event: unknown, notices: VectorNotices): void => listener(notices)
    ipcRenderer.on('vectorNotices', handler)
    return () => ipcRenderer.removeListener('vectorNotices', handler)
  },
  onSummaries: (listener) => {
    const handler = (_event: unknown, state: SummaryState): void => listener(state)
    ipcRenderer.on('summaries', handler)
    return () => ipcRenderer.removeListener('summaries', handler)
  },
  dropStaleThinking: () => ipcRenderer.invoke('dropStaleThinking'),
  onRenderPage: (render) => {
    const handler = (_event: unknown, request: { id: number; page: number }): void => {
      void render(request.page)
        .catch(() => null)
        .then((data) => ipcRenderer.send('pageRendered', { id: request.id, data }))
    }
    ipcRenderer.on('renderPage', handler)
    return () => ipcRenderer.removeListener('renderPage', handler)
  },
  onTakeWaiting: (take) => {
    const handler = (_event: unknown, request: { id: number; page: number }): void =>
      ipcRenderer.send('waitingTaken', { id: request.id, questions: take(request.page) })
    ipcRenderer.on('takeWaiting', handler)
    return () => ipcRenderer.removeListener('takeWaiting', handler)
  },
  onStream: (listener) => {
    const handler = (_event: unknown, payload: StreamEvent): void => listener(payload)
    ipcRenderer.on('stream', handler)
    return () => ipcRenderer.removeListener('stream', handler)
  },
}

contextBridge.exposeInMainWorld('tutor', api)
