import { contextBridge, ipcRenderer } from 'electron'
import type { StreamEvent, TutorApi } from '../shared/types'

const api: TutorApi = {
  pickPdf: () => ipcRenderer.invoke('pickPdf'),
  initialPdf: () => ipcRenderer.invoke('initialPdf'),
  openDocument: (pdfPath) => ipcRenderer.invoke('openDocument', pdfPath),
  resetDocument: () => ipcRenderer.invoke('resetDocument'),
  generatePage: (args) => ipcRenderer.invoke('generatePage', args),
  ask: (args) => ipcRenderer.invoke('ask', args),
  regenerateAnswer: (args) => ipcRenderer.invoke('regenerateAnswer', args),
  editQuestion: (args) => ipcRenderer.invoke('editQuestion', args),
  deleteQuestion: (args) => ipcRenderer.invoke('deleteQuestion', args),
  copyText: (text) => ipcRenderer.invoke('copyText', text),
  getSettings: () => ipcRenderer.invoke('getSettings'),
  saveSettings: (draft) => ipcRenderer.invoke('saveSettings', draft),
  listModels: (profileId) => ipcRenderer.invoke('listModels', profileId),
  selectModel: (args) => ipcRenderer.invoke('selectModel', args),
  getUsage: () => ipcRenderer.invoke('getUsage'),
  resetUsage: (model) => ipcRenderer.invoke('resetUsage', model),
  onStream: (listener) => {
    const handler = (_event: unknown, payload: StreamEvent): void => listener(payload)
    ipcRenderer.on('stream', handler)
    return () => ipcRenderer.removeListener('stream', handler)
  },
}

contextBridge.exposeInMainWorld('tutor', api)
