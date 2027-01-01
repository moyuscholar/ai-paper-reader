import { contextBridge, ipcRenderer, webUtils } from 'electron'
import {
  AppSettings,
  AskPaperRequest,
  BackupExportOptions,
  BuiltinOfflineTierId,
  ChatMessage,
  ExternalOpenPayload,
  GlossaryMode,
  GlossaryPackInfo,
  GlossaryTermItem,
  OfflineDownloadProgressPayload,
  OfflineTranslateStatusSnapshot,
  PdfDocAnnotations,
  PdfHighlightItem,
  SaveBundlePayload,
  StreamChunkPayload,
  TranslateRequest,
  ZoteroLibrarySnapshot
} from '../shared/types'

const api = {
  minimizeWindow: (): Promise<void> => ipcRenderer.invoke('window:minimize'),
  toggleMaximizeWindow: (): Promise<boolean> => ipcRenderer.invoke('window:toggleMaximize'),
  closeWindow: (): Promise<void> => ipcRenderer.invoke('window:close'),
  hideToTray: (): Promise<void> => ipcRenderer.invoke('window:hideToTray'),
  quitApp: (): Promise<void> => ipcRenderer.invoke('window:quitApp'),
  getAutoLaunch: (): Promise<boolean> => ipcRenderer.invoke('app:getAutoLaunch'),
  setAutoLaunch: (enabled: boolean): Promise<boolean> =>
    ipcRenderer.invoke('app:setAutoLaunch', enabled),
  openUserDataDir: (): Promise<string> => ipcRenderer.invoke('app:openUserDataDir'),
  exportBackup: (
    options?: BackupExportOptions
  ): Promise<{
    filePath: string
    docCount: number
    hasGlossary: boolean
    includesApiKeys: boolean
  } | null> => ipcRenderer.invoke('app:exportBackup', options),
  importBackup: (): Promise<{
    settings: AppSettings
    docCount: number
    restoredGlossary: boolean
  } | null> => ipcRenderer.invoke('app:importBackup'),
  onConfirmClose: (cb: () => void): (() => void) => {
    const handler = () => cb()
    ipcRenderer.on('app:confirmClose', handler)
    return () => ipcRenderer.removeListener('app:confirmClose', handler)
  },
  getSettings: (): Promise<AppSettings> => ipcRenderer.invoke('settings:get'),
  saveSettings: (partial: Partial<AppSettings>): Promise<AppSettings> =>
    ipcRenderer.invoke('settings:save', partial),
  loadZotero: (customDir?: string): Promise<ZoteroLibrarySnapshot> =>
    ipcRenderer.invoke('zotero:load', customDir),
  fetchMissingJournalMetrics: (
    journalNames: string[]
  ): Promise<
    Record<string, { impactFactor: number; quartile?: string; approx?: boolean; source?: string }>
  > => ipcRenderer.invoke('journal:fetchMissing', journalNames),
  openExternalUrl: (url: string): Promise<void> =>
    ipcRenderer.invoke('shell:openExternal', url),
  pickZoteroDir: (): Promise<string | null> => ipcRenderer.invoke('zotero:pickDir'),
  getGlossaryStatus: (
    customPath?: string,
    mode?: GlossaryMode
  ): Promise<{ filePath: string; fileName: string; count: number }> =>
    ipcRenderer.invoke('glossary:status', customPath, mode),
  listGlossaryPacks: (): Promise<GlossaryPackInfo[]> =>
    ipcRenderer.invoke('glossary:listPacks'),
  readGlossaryEntries: (
    packId: string
  ): Promise<{ entries: GlossaryTermItem[]; builtin: boolean; filePath: string }> =>
    ipcRenderer.invoke('glossary:readEntries', packId),
  saveGlossaryEntries: (
    packId: string,
    entries: GlossaryTermItem[]
  ): Promise<{
    id: string
    filePath: string
    name: string
    count: number
    forkedFromBuiltin: boolean
  }> => ipcRenderer.invoke('glossary:saveEntries', packId, entries),
  createGlossaryPack: (packName: string): Promise<GlossaryPackInfo> =>
    ipcRenderer.invoke('glossary:createPack', packName),
  importGlossaryCsv: (): Promise<GlossaryPackInfo | null> =>
    ipcRenderer.invoke('glossary:importCsv'),
  exportGlossaryCsv: (packId: string, defaultName?: string): Promise<string | null> =>
    ipcRenderer.invoke('glossary:exportCsv', packId, defaultName),
  deleteGlossaryPack: (packId: string): Promise<boolean> =>
    ipcRenderer.invoke('glossary:deletePack', packId),
  pickGlossaryFile: (): Promise<string | null> => ipcRenderer.invoke('glossary:pickFile'),
  exportGlossaryTemplate: (): Promise<string | null> =>
    ipcRenderer.invoke('glossary:exportTemplate'),
  generateGlossaryByAi: (
    domain: string,
    appendToPath?: string
  ): Promise<{ filePath: string; count: number; added: number }> =>
    ipcRenderer.invoke('glossary:generateByAi', domain, appendToPath),
  openPdfDialog: (multi = false): Promise<string[]> =>
    ipcRenderer.invoke('file:openPdfDialog', multi),
  readPdfBytes: (filePath: string): Promise<Uint8Array> =>
    ipcRenderer.invoke('file:readPdfBytes', filePath),
  saveMarkdown: (defaultFileName: string, content: string): Promise<string | null> =>
    ipcRenderer.invoke('file:saveMarkdown', defaultFileName, content),
  getHighlights: (docKey: string): Promise<PdfHighlightItem[]> =>
    ipcRenderer.invoke('highlights:get', docKey),
  saveHighlights: (docKey: string, items: PdfHighlightItem[]): Promise<PdfHighlightItem[]> =>
    ipcRenderer.invoke('highlights:save', docKey, items),
  getAnnotations: (docKey: string): Promise<PdfDocAnnotations> =>
    ipcRenderer.invoke('annotations:get', docKey),
  saveAnnotations: (docKey: string, data: PdfDocAnnotations): Promise<PdfDocAnnotations> =>
    ipcRenderer.invoke('annotations:save', docKey, data),
  getChatHistory: (paperKey: string): Promise<ChatMessage[]> =>
    ipcRenderer.invoke('chatHistory:get', paperKey),
  saveChatHistory: (paperKey: string, messages: ChatMessage[]): Promise<ChatMessage[]> =>
    ipcRenderer.invoke('chatHistory:save', paperKey, messages),
  saveAnnotatedPdf: (
    sourcePdfPath: string,
    annotations: PdfDocAnnotations
  ): Promise<{ savedPath: string }> =>
    ipcRenderer.invoke('pdf:saveAnnotated', sourcePdfPath, annotations),
  saveAnnotatedPdfAs: (
    sourcePdfPath: string,
    defaultTitle: string,
    annotations: PdfDocAnnotations
  ): Promise<{ savedPath: string } | null> =>
    ipcRenderer.invoke('pdf:saveAnnotatedAs', sourcePdfPath, defaultTitle, annotations),
  saveBundle: (
    mode: 'save' | 'saveAs' | 'share',
    payload: SaveBundlePayload
  ): Promise<{ savedPaths: string[]; annotatedPdfPath?: string } | null> =>
    ipcRenderer.invoke('pdf:saveBundle', mode, payload),
  listOllamaModels: (host?: string): Promise<string[]> =>
    ipcRenderer.invoke('ollama:listModels', host),
  getOfflineTranslateStatus: (): Promise<OfflineTranslateStatusSnapshot> =>
    ipcRenderer.invoke('offlineTranslate:getStatus'),
  downloadOfflineTier: (
    tierId: Exclude<BuiltinOfflineTierId, 'custom-gguf'>
  ): Promise<OfflineTranslateStatusSnapshot> =>
    ipcRenderer.invoke('offlineTranslate:download', tierId),
  cancelOfflineDownload: (tierId: BuiltinOfflineTierId): Promise<boolean> =>
    ipcRenderer.invoke('offlineTranslate:cancel', tierId),
  deleteOfflineTier: (
    tierId: Exclude<BuiltinOfflineTierId, 'custom-gguf'>
  ): Promise<OfflineTranslateStatusSnapshot> =>
    ipcRenderer.invoke('offlineTranslate:delete', tierId),
  pickCustomGguf: (): Promise<string | null> =>
    ipcRenderer.invoke('offlineTranslate:pickCustomGguf'),
  openOfflineModelsDir: (): Promise<string> =>
    ipcRenderer.invoke('offlineTranslate:openModelsDir'),
  onOfflineDownloadProgress: (
    cb: (payload: OfflineDownloadProgressPayload) => void
  ): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: OfflineDownloadProgressPayload
    ) => cb(payload)
    ipcRenderer.on('offlineTranslate:progress', handler)
    return () => ipcRenderer.removeListener('offlineTranslate:progress', handler)
  },
  translate: (req: TranslateRequest): Promise<{ started: boolean }> =>
    ipcRenderer.invoke('ai:translate', req),
  askPaper: (req: AskPaperRequest): Promise<{ started: boolean }> =>
    ipcRenderer.invoke('ai:askPaper', req),
  abortStream: (requestId: string): Promise<boolean> =>
    ipcRenderer.invoke('ai:abort', requestId),
  onStreamChunk: (cb: (payload: StreamChunkPayload) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: StreamChunkPayload) => cb(payload)
    ipcRenderer.on('ai:streamChunk', handler)
    return () => ipcRenderer.removeListener('ai:streamChunk', handler)
  },
  consumeStartupPdf: (): Promise<ExternalOpenPayload | null> =>
    ipcRenderer.invoke('app:consumeStartupPdf'),
  onExternalOpenPdf: (cb: (payload: ExternalOpenPayload) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: ExternalOpenPayload) =>
      cb(payload)
    ipcRenderer.on('app:openExternalPdf', handler)
    return () => ipcRenderer.removeListener('app:openExternalPdf', handler)
  },
  getPathForFile: (file: File): string => {
    try {
      return webUtils.getPathForFile(file)
    } catch {
      return (file as unknown as { path?: string }).path || ''
    }
  }
}

export type DesktopApi = typeof api

contextBridge.exposeInMainWorld('paperApi', api)
