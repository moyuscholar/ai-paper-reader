import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, shell, Tray } from 'electron'
import path from 'path'
import fs from 'fs'
import os from 'os'
import { execFile } from 'child_process'
import { promisify } from 'util'

const execFileAsync = promisify(execFile)
import { loadSettings, saveSettings } from './settings'
import { loadZoteroLibrary } from './zotero'
import { fetchMissingJournalMetrics } from './journalMetrics'
import {
  BUILTIN_GLOSSARY_PACKS,
  getGlossaryStatus,
  listGlossaryPacks,
  loadGlossaryEntries,
  readGlossaryCsvRaw,
  resolvePackIdToPath,
  writeGlossaryCsvRaw
} from './glossary'
import { buildSiblingAnnotatedPath, exportAnnotatedPdf } from './pdfExport'
import {
  abortStreamRequest,
  ensureOllamaRunning,
  generateDisciplineGlossaryCsv,
  listOllamaModels,
  stopManagedOllama,
  streamAskPaper,
  streamTranslate
} from './aiService'
import {
  cancelOfflineDownload,
  deleteOfflineTier,
  downloadOfflineTier,
  getOfflineModelsDir,
  getOfflineTranslateStatus,
  stopManagedLlamaServer
} from './offlineTranslate'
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
  PaperDoc,
  PdfDocAnnotations,
  PdfHighlightItem,
  SaveBundlePayload,
  TranslateRequest
} from '../shared/types'

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let isQuitting = false
let pendingStartupPdfPath: string | null = extractPdfPathFromArgv(process.argv)

function extractPdfPathFromArgv(argv: string[]): string | null {
  // 跳过 electron/exe 本身及开发脚本路径，寻找真实存在的 .pdf 参数
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i]?.trim().replace(/^"+|"+$/g, '')
    if (!arg || arg.startsWith('-')) continue
    if (arg.toLowerCase().endsWith('.pdf') && fs.existsSync(arg)) {
      return path.resolve(arg)
    }
  }
  return null
}

async function resolveExternalPdfPayload(pdfPath: string): Promise<ExternalOpenPayload> {
  const resolvedTarget = path.resolve(pdfPath)
  const normTarget = resolvedTarget.toLowerCase()

  // 尝试反向匹配本机 Zotero 库：若该 PDF 属于 Zotero 某条目，自动一并带出同条目的主文与 SI！
  try {
    const settings = loadSettings()
    const snap = await loadZoteroLibrary(settings.zoteroDataDir)
    if (snap.available) {
      for (const item of snap.items) {
        const hitDoc = item.docs.find(
          (d) => path.resolve(d.filePath).toLowerCase() === normTarget
        )
        if (hitDoc) {
          return {
            title: item.title,
            zoteroItemId: item.itemId,
            docs: item.docs,
            activeDocId: hitDoc.id
          }
        }
      }
    }
  } catch {
    // ignore Zotero lookup error and open as standalone PDF
  }

  const baseName = path.basename(resolvedTarget)
  const docId = `ext-${Date.now()}`
  const mainDoc: PaperDoc = {
    id: docId,
    label: '原文',
    title: baseName,
    filePath: resolvedTarget,
    role: 'main',
    includeInContext: true,
    exists: true
  }

  return {
    title: baseName.replace(/\.pdf$/i, ''),
    zoteroItemId: null,
    docs: [mainDoc],
    activeDocId: docId
  }
}

function resolveAppIconPath(): string | undefined {
  const candidates = [
    path.join(process.resourcesPath || '', 'icon.ico'),
    path.join(__dirname, '../../build/icon.ico'),
    path.join(app.getAppPath(), 'build/icon.ico')
  ]
  return candidates.find((p) => p && fs.existsSync(p))
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow()
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  if (!mainWindow.isVisible()) mainWindow.show()
  mainWindow.focus()
}

function createTray(): void {
  if (tray) return
  const iconPath = resolveAppIconPath()
  const icon = iconPath ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty()
  tray = new Tray(icon)
  tray.setToolTip('纸鹤研读 · PaperCrane')

  const contextMenu = Menu.buildFromTemplate([
    {
      label: '显示主窗口',
      click: () => showMainWindow()
    },
    { type: 'separator' },
    {
      label: '退出纸鹤研读',
      click: () => {
        isQuitting = true
        app.quit()
      }
    }
  ])

  tray.setContextMenu(contextMenu)
  tray.on('click', () => showMainWindow())
  tray.on('double-click', () => showMainWindow())
}

function createWindow(): void {
  const iconPath = resolveAppIconPath()
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1020,
    minHeight: 640,
    title: '纸鹤研读',
    icon: iconPath,
    backgroundColor: '#f5f4f0',
    frame: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true
    }
  })

  mainWindow.removeMenu()

  mainWindow.on('close', (e) => {
    if (isQuitting) return
    const action = loadSettings().closeAction || 'ask'
    if (action === 'quit') {
      isQuitting = true
      return
    }
    e.preventDefault()
    if (action === 'tray') {
      mainWindow?.hide()
    } else if (mainWindow && !mainWindow.webContents.isDestroyed()) {
      mainWindow.webContents.send('app:confirmClose')
    }
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
}

function getHighlightsStorePath(): string {
  return path.join(app.getPath('userData'), 'highlights.json')
}

function readAllHighlights(): Record<string, PdfHighlightItem[]> {
  const file = getHighlightsStorePath()
  if (!fs.existsSync(file)) return {}
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'))
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function writeAllHighlights(store: Record<string, PdfHighlightItem[]>): void {
  const file = getHighlightsStorePath()
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(store, null, 2), 'utf-8')
}

function getAnnotationsStorePath(): string {
  return path.join(app.getPath('userData'), 'annotations.json')
}

function readAllAnnotations(): Record<string, PdfDocAnnotations> {
  const file = getAnnotationsStorePath()
  if (!fs.existsSync(file)) return {}
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'))
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function writeAllAnnotations(store: Record<string, PdfDocAnnotations>): void {
  const file = getAnnotationsStorePath()
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(store, null, 2), 'utf-8')
}

function getChatHistoryStorePath(): string {
  return path.join(app.getPath('userData'), 'chat-history.json')
}

function readAllChatHistory(): Record<string, ChatMessage[]> {
  const file = getChatHistoryStorePath()
  if (!fs.existsSync(file)) return {}
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'))
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function writeAllChatHistory(store: Record<string, ChatMessage[]>): void {
  const file = getChatHistoryStorePath()
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(store, null, 2), 'utf-8')
}

function registerIpcHandlers(): void {
  ipcMain.handle('window:minimize', () => {
    mainWindow?.minimize()
  })

  ipcMain.handle('window:toggleMaximize', () => {
    if (!mainWindow) return false
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize()
      return false
    }
    mainWindow.maximize()
    return true
  })

  ipcMain.handle('window:close', () => {
    mainWindow?.close()
  })

  ipcMain.handle('window:hideToTray', () => {
    mainWindow?.hide()
  })

  ipcMain.handle('window:quitApp', () => {
    isQuitting = true
    app.quit()
  })

  ipcMain.handle('app:getAutoLaunch', () => {
    try {
      return Boolean(app.getLoginItemSettings().openAtLogin)
    } catch {
      return false
    }
  })

  ipcMain.handle('app:setAutoLaunch', (_event, enabled: boolean) => {
    try {
      app.setLoginItemSettings({ openAtLogin: Boolean(enabled) })
      return Boolean(app.getLoginItemSettings().openAtLogin)
    } catch {
      return false
    }
  })

  ipcMain.handle('app:openUserDataDir', async () => {
    const dir = app.getPath('userData')
    await shell.openPath(dir)
    return dir
  })

  ipcMain.handle('app:exportBackup', async (_event, options?: BackupExportOptions) => {
    if (!mainWindow) return null
    const opts: BackupExportOptions = {
      includeBasicSettings: options?.includeBasicSettings ?? true,
      includeQuickPrompts: options?.includeQuickPrompts ?? true,
      includePenPalette: options?.includePenPalette ?? true,
      includeGlossary: options?.includeGlossary ?? true,
      includeAiModels: options?.includeAiModels ?? true,
      includeApiKeys: options?.includeApiKeys ?? false,
      includeAnnotations: options?.includeAnnotations ?? true
    }
    const dateStr = new Date().toISOString().slice(0, 10)
    const defaultName = opts.includeApiKeys
      ? `纸鹤研读-完整备份(含密钥)-${dateStr}.json`
      : `纸鹤研读-备份-${dateStr}.json`
    const res = await dialog.showSaveDialog(mainWindow, {
      title: '导出配置与笔记备份',
      defaultPath: path.join(app.getPath('documents'), defaultName),
      filters: [{ name: '纸鹤研读备份文件', extensions: ['json'] }]
    })
    if (res.canceled || !res.filePath) return null

    const rawSettings = loadSettings()
    const exportedSettings: Partial<AppSettings> = {}

    if (opts.includeBasicSettings) {
      exportedSettings.closeAction = rawSettings.closeAction
      exportedSettings.translateProvider = rawSettings.translateProvider
      exportedSettings.ollamaHost = rawSettings.ollamaHost
      exportedSettings.ollamaTranslateModel = rawSettings.ollamaTranslateModel
      exportedSettings.autoTranslateOnSelect = rawSettings.autoTranslateOnSelect
      exportedSettings.cleanPdfLineBreaks = rawSettings.cleanPdfLineBreaks
      exportedSettings.zoteroDataDir = rawSettings.zoteroDataDir
    }
    if (opts.includeQuickPrompts) {
      exportedSettings.quickPrompts = rawSettings.quickPrompts
      exportedSettings.multiQuickPrompts = rawSettings.multiQuickPrompts
    }
    if (opts.includePenPalette) {
      exportedSettings.penPalette = rawSettings.penPalette
    }
    if (opts.includeAiModels) {
      exportedSettings.activeAiProfileId = rawSettings.activeAiProfileId
      exportedSettings.aiBaseUrl = rawSettings.aiBaseUrl
      exportedSettings.aiModel = rawSettings.aiModel
      if (opts.includeApiKeys) {
        exportedSettings.aiApiKey = rawSettings.aiApiKey
        exportedSettings.aiProfiles = rawSettings.aiProfiles
      } else {
        exportedSettings.aiApiKey = ''
        exportedSettings.aiProfiles = (rawSettings.aiProfiles || []).map((p) => ({
          ...p,
          apiKey: ''
        }))
      }
    }

    let glossaryBundle: { fileName: string; content: string; mode: GlossaryMode } | undefined
    const customGlossariesBundle: Array<{ fileName: string; content: string }> = []
    if (opts.includeGlossary) {
      exportedSettings.glossaryMode = rawSettings.glossaryMode
      const activeIds = Array.isArray(rawSettings.activeGlossaryIds)
        ? rawSettings.activeGlossaryIds
        : []
      const exportedBuiltinIds = activeIds.filter((id) => id.startsWith('builtin:'))
      const customFilePaths = new Set<string>()
      for (const id of activeIds) {
        if (id.startsWith('file:')) {
          const fp = id.slice(5).trim()
          if (fp && fs.existsSync(fp)) customFilePaths.add(fp)
        }
      }
      const gPath = (rawSettings.glossaryPath || '').trim()
      if ((rawSettings.glossaryMode || 'builtin') === 'custom' && gPath && fs.existsSync(gPath)) {
        customFilePaths.add(gPath)
      }
      for (const fp of customFilePaths) {
        try {
          const content = await fs.promises.readFile(fp, 'utf-8')
          const item = { fileName: path.basename(fp), content }
          customGlossariesBundle.push(item)
          if (!glossaryBundle) {
            glossaryBundle = { ...item, mode: 'custom' }
          }
        } catch {
          // ignore unreadable glossary
        }
      }
      exportedSettings.activeGlossaryIds = exportedBuiltinIds
    }

    const annotations = opts.includeAnnotations ? readAllAnnotations() : undefined
    const highlights = opts.includeAnnotations ? readAllHighlights() : undefined
    const chatHistory = opts.includeAnnotations ? readAllChatHistory() : undefined
    const bundle = {
      version: 4,
      exportedAt: new Date().toISOString(),
      includesApiKeys: opts.includeAiModels && opts.includeApiKeys,
      settings: Object.keys(exportedSettings).length > 0 ? exportedSettings : undefined,
      glossary: glossaryBundle,
      glossaries: customGlossariesBundle.length > 0 ? customGlossariesBundle : undefined,
      annotations,
      highlights,
      chatHistory
    }
    await fs.promises.writeFile(res.filePath, JSON.stringify(bundle, null, 2), 'utf-8')
    return {
      filePath: res.filePath,
      docCount: annotations ? Object.keys(annotations).length : 0,
      hasGlossary: Boolean(glossaryBundle || customGlossariesBundle.length > 0),
      includesApiKeys: Boolean(opts.includeAiModels && opts.includeApiKeys)
    }
  })

  ipcMain.handle('app:importBackup', async () => {
    if (!mainWindow) return null
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择要恢复的纸鹤研读备份文件 (.json)',
      filters: [{ name: '纸鹤研读备份文件', extensions: ['json'] }],
      properties: ['openFile']
    })
    if (res.canceled || res.filePaths.length === 0) return null

    const raw = await fs.promises.readFile(res.filePaths[0], 'utf-8')
    const parsed = JSON.parse(raw)
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      (!parsed.settings && !parsed.annotations && !parsed.glossary)
    ) {
      throw new Error('该文件不是有效的纸鹤研读备份文件')
    }

    const currentSettings = loadSettings()
    let patchSettings: Partial<AppSettings> = {}

    if (parsed.settings && typeof parsed.settings === 'object') {
      const incoming = parsed.settings as Partial<AppSettings>
      patchSettings = { ...incoming }
      // 若导入的是脱敏分享备份（不含 API Key），自动保留本机已填好的 API Key，绝不清空
      if (parsed.includesApiKeys === false || !incoming.aiApiKey) {
        patchSettings.aiApiKey = currentSettings.aiApiKey
      }
      if (Array.isArray(incoming.aiProfiles)) {
        const localKeyByUrl = new Map<string, string>()
        for (const lp of currentSettings.aiProfiles || []) {
          const k = (lp.baseUrl || '').trim().replace(/\/+$/, '').toLowerCase()
          if (k && lp.apiKey) localKeyByUrl.set(k, lp.apiKey)
        }
        patchSettings.aiProfiles = incoming.aiProfiles.map((ip) => {
          if (ip.apiKey) return ip
          const k = (ip.baseUrl || '').trim().replace(/\/+$/, '').toLowerCase()
          return { ...ip, apiKey: localKeyByUrl.get(k) || '' }
        })
      }
    }

    let restoredGlossary = false
    const incomingGlossaries: Array<{ fileName: string; content: string }> = Array.isArray(
      parsed.glossaries
    )
      ? parsed.glossaries
      : parsed.glossary && typeof parsed.glossary.content === 'string'
        ? [{ fileName: parsed.glossary.fileName || 'imported_glossary.csv', content: parsed.glossary.content }]
        : []

    if (incomingGlossaries.length > 0) {
      const dir = path.join(app.getPath('userData'), 'glossaries')
      fs.mkdirSync(dir, { recursive: true })
      const restoredFileIds: string[] = []
      let firstCsv = ''
      for (const g of incomingGlossaries) {
        if (!g || typeof g.content !== 'string') continue
        const safeName =
          path.basename(g.fileName || 'imported_glossary.csv').replace(/[<>:"/\\|?*]/g, '_') ||
          'imported_glossary.csv'
        const targetCsv = path.join(dir, safeName)
        await fs.promises.writeFile(targetCsv, g.content, 'utf-8')
        if (!firstCsv) firstCsv = targetCsv
        restoredFileIds.push(`file:${targetCsv}`)
      }
      if (restoredFileIds.length > 0) {
        const baseIds = Array.isArray(patchSettings.activeGlossaryIds)
          ? patchSettings.activeGlossaryIds
          : Array.isArray(currentSettings.activeGlossaryIds)
            ? currentSettings.activeGlossaryIds
            : []
        patchSettings.activeGlossaryIds = Array.from(new Set([...baseIds, ...restoredFileIds]))
        patchSettings.glossaryMode = 'custom'
        patchSettings.glossaryPath = firstCsv
        restoredGlossary = true
      }
    }

    const nextSettings =
      Object.keys(patchSettings).length > 0 ? saveSettings(patchSettings) : currentSettings

    let docCount = 0
    if (parsed.annotations && typeof parsed.annotations === 'object') {
      const mergedAnn = { ...readAllAnnotations(), ...parsed.annotations }
      writeAllAnnotations(mergedAnn)
      docCount = Object.keys(parsed.annotations).length
    }
    if (parsed.highlights && typeof parsed.highlights === 'object') {
      const mergedHl = { ...readAllHighlights(), ...parsed.highlights }
      writeAllHighlights(mergedHl)
    }
    if (parsed.chatHistory && typeof parsed.chatHistory === 'object') {
      const mergedChat = { ...readAllChatHistory(), ...parsed.chatHistory }
      writeAllChatHistory(mergedChat)
    }
    return {
      settings: nextSettings,
      docCount,
      restoredGlossary
    }
  })

  ipcMain.handle('settings:get', () => loadSettings())

  ipcMain.handle('settings:save', (_event, partial: Partial<AppSettings>) => {
    return saveSettings(partial)
  })

  ipcMain.handle('zotero:load', async (_event, customDir?: string) => {
    const settings = loadSettings()
    return loadZoteroLibrary(customDir ?? settings.zoteroDataDir)
  })

  ipcMain.handle('journal:fetchMissing', async (_event, journalNames: string[]) => {
    return fetchMissingJournalMetrics(Array.isArray(journalNames) ? journalNames : [])
  })

  ipcMain.handle('shell:openExternal', async (_event, url: string) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url.trim())) {
      await shell.openExternal(url.trim())
    }
  })

  ipcMain.handle('zotero:pickDir', async () => {
    if (!mainWindow) return null
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择 Zotero 数据目录（包含 zotero.sqlite 的文件夹）',
      properties: ['openDirectory']
    })
    if (res.canceled || res.filePaths.length === 0) return null
    return res.filePaths[0]
  })

  ipcMain.handle('glossary:status', (_event, customPath?: string, mode?: GlossaryMode) => {
    const settings = loadSettings()
    return getGlossaryStatus(
      customPath ?? settings.glossaryPath,
      mode ?? settings.glossaryMode,
      settings.activeGlossaryIds
    )
  })

  ipcMain.handle('glossary:listPacks', (): GlossaryPackInfo[] => {
    const settings = loadSettings()
    const userDir = path.join(app.getPath('userData'), 'glossaries')
    return listGlossaryPacks(userDir, settings.glossaryPath)
  })

  ipcMain.handle(
    'glossary:readEntries',
    (_event, packId: string): { entries: GlossaryTermItem[]; builtin: boolean; filePath: string } => {
      const fp = resolvePackIdToPath(packId)
      return {
        entries: readGlossaryCsvRaw(fp),
        builtin: packId.startsWith('builtin:'),
        filePath: fp
      }
    }
  )

  ipcMain.handle(
    'glossary:saveEntries',
    (
      _event,
      packId: string,
      entries: GlossaryTermItem[]
    ): { id: string; filePath: string; name: string; count: number; forkedFromBuiltin: boolean } => {
      const userDir = path.join(app.getPath('userData'), 'glossaries')
      fs.mkdirSync(userDir, { recursive: true })
      if (packId.startsWith('builtin:')) {
        const def = BUILTIN_GLOSSARY_PACKS.find((p) => p.id === packId)
        const baseName = `${def?.name || '内置词库'}-个人版`
        const safe = baseName.replace(/[<>:"/\\|?*\x00-\x1F]+/g, '_')
        let outPath = path.join(userDir, `${safe}.csv`)
        let suffix = 2
        while (fs.existsSync(outPath)) {
          outPath = path.join(userDir, `${safe}_${suffix}.csv`)
          suffix += 1
        }
        const count = writeGlossaryCsvRaw(outPath, entries)
        return {
          id: `file:${outPath}`,
          filePath: outPath,
          name: path.basename(outPath).replace(/\.csv$/i, ''),
          count,
          forkedFromBuiltin: true
        }
      }
      const targetPath = resolvePackIdToPath(packId)
      if (!targetPath) {
        throw new Error('找不到目标词库文件')
      }
      const count = writeGlossaryCsvRaw(targetPath, entries)
      const name = path
        .basename(targetPath)
        .replace(/\.csv$/i, '')
        .replace(/-glossary$/i, '')
      return {
        id: `file:${targetPath}`,
        filePath: targetPath,
        name,
        count,
        forkedFromBuiltin: false
      }
    }
  )

  ipcMain.handle('glossary:createPack', (_event, packName: string): GlossaryPackInfo => {
    const cleanName = (packName || '我的个人词库').trim() || '我的个人词库'
    const safe = cleanName.replace(/[<>:"/\\|?*\x00-\x1F]+/g, '_').slice(0, 40)
    const userDir = path.join(app.getPath('userData'), 'glossaries')
    fs.mkdirSync(userDir, { recursive: true })
    let outPath = path.join(userDir, `${safe}.csv`)
    let suffix = 2
    while (fs.existsSync(outPath)) {
      outPath = path.join(userDir, `${safe}_${suffix}.csv`)
      suffix += 1
    }
    writeGlossaryCsvRaw(outPath, [])
    return {
      id: `file:${outPath}`,
      name: path.basename(outPath).replace(/\.csv$/i, ''),
      filePath: outPath,
      count: 0,
      builtin: false
    }
  })

  ipcMain.handle('glossary:importCsv', async (): Promise<GlossaryPackInfo | null> => {
    if (!mainWindow) return null
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '导入专业术语词库 CSV 文件（source,target 格式）',
      filters: [{ name: 'CSV 词库文件', extensions: ['csv'] }],
      properties: ['openFile']
    })
    if (res.canceled || res.filePaths.length === 0) return null
    const srcPath = res.filePaths[0]
    const items = readGlossaryCsvRaw(srcPath)
    const userDir = path.join(app.getPath('userData'), 'glossaries')
    fs.mkdirSync(userDir, { recursive: true })
    const baseName = path.basename(srcPath).replace(/\.csv$/i, '') || '导入词库'
    const safe = baseName.replace(/[<>:"/\\|?*\x00-\x1F]+/g, '_').slice(0, 40)
    let outPath = path.join(userDir, `${safe}.csv`)
    let suffix = 2
    while (fs.existsSync(outPath) && outPath.toLowerCase() !== srcPath.toLowerCase()) {
      outPath = path.join(userDir, `${safe}_${suffix}.csv`)
      suffix += 1
    }
    const count = writeGlossaryCsvRaw(outPath, items)
    return {
      id: `file:${outPath}`,
      name: path.basename(outPath).replace(/\.csv$/i, ''),
      filePath: outPath,
      count,
      builtin: false
    }
  })

  ipcMain.handle(
    'glossary:exportCsv',
    async (_event, packId: string, defaultName?: string): Promise<string | null> => {
      if (!mainWindow) return null
      const srcPath = resolvePackIdToPath(packId)
      if (!srcPath || !fs.existsSync(srcPath)) return null
      const safeName = (defaultName || path.basename(srcPath, '.csv')).replace(
        /[<>:"/\\|?*\x00-\x1F]+/g,
        '_'
      )
      const res = await dialog.showSaveDialog(mainWindow, {
        title: '导出专业术语词库 CSV',
        defaultPath: path.join(app.getPath('documents'), `${safeName}.csv`),
        filters: [{ name: 'CSV 词库文件', extensions: ['csv'] }]
      })
      if (res.canceled || !res.filePath) return null
      await fs.promises.copyFile(srcPath, res.filePath)
      return res.filePath
    }
  )

  ipcMain.handle('glossary:deletePack', async (_event, packId: string): Promise<boolean> => {
    if (packId.startsWith('builtin:')) return false
    const fp = resolvePackIdToPath(packId)
    if (!fp || !fs.existsSync(fp)) return false
    const userDir = path.join(app.getPath('userData'), 'glossaries').toLowerCase()
    if (path.resolve(fp).toLowerCase().startsWith(userDir)) {
      await fs.promises.unlink(fp)
    }
    return true
  })

  ipcMain.handle('glossary:pickFile', async () => {
    if (!mainWindow) return null
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择专业术语词库 CSV 文件（source,target 格式）',
      filters: [{ name: 'CSV 词库文件', extensions: ['csv'] }],
      properties: ['openFile']
    })
    if (res.canceled || res.filePaths.length === 0) return null
    return res.filePaths[0]
  })

  ipcMain.handle('glossary:exportTemplate', async () => {
    if (!mainWindow) return null
    const res = await dialog.showSaveDialog(mainWindow, {
      title: '导出专业术语词库模板 CSV',
      defaultPath: path.join(app.getPath('documents'), '我的专业术语词库模板.csv'),
      filters: [{ name: 'CSV 词库文件', extensions: ['csv'] }]
    })
    if (res.canceled || !res.filePath) return null
    const template =
      '\uFEFFsource,target\n' +
      'ground truth,真实标签（基准真值）\n' +
      'ablation study,消融实验\n' +
      'apoptosis,细胞凋亡\n'
    await fs.promises.writeFile(res.filePath, template, 'utf-8')
    return res.filePath
  })

  ipcMain.handle(
    'glossary:generateByAi',
    async (
      _event,
      domain: string,
      appendToPath?: string
    ): Promise<{ filePath: string; count: number; added: number }> => {
      const settings = loadSettings()
      const canAppend = Boolean(appendToPath && fs.existsSync(appendToPath))
      const existingEntries = canAppend
        ? loadGlossaryEntries(appendToPath, 'custom').entries
        : []
      const existingSet = new Set(existingEntries.map((e) => e.source.toLowerCase()))

      const csvContent = await generateDisciplineGlossaryCsv(
        domain,
        settings,
        existingEntries.map((e) => e.source)
      )

      if (canAppend && appendToPath) {
        const newLines = csvContent
          .replace(/^\uFEFF/, '')
          .split(/\r?\n/)
          .filter((l, idx) => idx > 0 && l.trim().length > 0)
          .filter((l) => {
            const comma = l.indexOf(',')
            if (comma <= 0) return false
            const src = l.slice(0, comma).trim().replace(/^"+|"+$/g, '').toLowerCase()
            if (!src || existingSet.has(src)) return false
            existingSet.add(src)
            return true
          })

        if (newLines.length > 0) {
          const prevRaw = await fs.promises.readFile(appendToPath, 'utf-8')
          const sep = prevRaw.endsWith('\n') ? '' : '\n'
          await fs.promises.writeFile(
            appendToPath,
            `${prevRaw}${sep}${newLines.join('\n')}\n`,
            'utf-8'
          )
        }
        const status = getGlossaryStatus(appendToPath, 'custom')
        return { filePath: appendToPath, count: status.count, added: newLines.length }
      }

      const safeName = domain
        .trim()
        .replace(/[<>:"/\\|?*\x00-\x1F\s]+/g, '_')
        .slice(0, 40)
      const outDir = path.join(app.getPath('userData'), 'glossaries')
      fs.mkdirSync(outDir, { recursive: true })
      const outPath = path.join(outDir, `${safeName || 'custom'}-glossary.csv`)
      await fs.promises.writeFile(outPath, csvContent, 'utf-8')
      const status = getGlossaryStatus(outPath, 'custom')
      return { filePath: outPath, count: status.count, added: status.count }
    }
  )

  ipcMain.handle('file:openPdfDialog', async (_event, multi = false) => {
    if (!mainWindow) return []
    const res = await dialog.showOpenDialog(mainWindow, {
      title: multi ? '选择补充材料 (SI) PDF 文件' : '打开本地文献 PDF',
      filters: [{ name: 'PDF 文献', extensions: ['pdf'] }],
      properties: multi ? ['openFile', 'multiSelections'] : ['openFile']
    })
    if (res.canceled) return []
    return res.filePaths
  })

  ipcMain.handle('file:readPdfBytes', async (_event, filePath: string) => {
    if (!filePath || !fs.existsSync(filePath)) {
      throw new Error(`找不到 PDF 文件：${filePath}`)
    }
    const buf = await fs.promises.readFile(filePath)
    return new Uint8Array(buf)
  })

  ipcMain.handle(
    'file:saveMarkdown',
    async (_event, defaultFileName: string, content: string): Promise<string | null> => {
      if (!mainWindow) return null
      const safeName = (defaultFileName || '文献精读纪要')
        .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
        .slice(0, 80)
      const defaultDir = app.getPath('documents')
      const res = await dialog.showSaveDialog(mainWindow, {
        title: '导出 AI 精读纪要为 Markdown',
        defaultPath: path.join(defaultDir, `${safeName}.md`),
        filters: [{ name: 'Markdown 笔记', extensions: ['md'] }]
      })
      if (res.canceled || !res.filePath) return null
      fs.writeFileSync(res.filePath, content, 'utf-8')
      return res.filePath
    }
  )

  ipcMain.handle('highlights:get', (_event, docKey: string): PdfHighlightItem[] => {
    if (!docKey) return []
    const store = readAllHighlights()
    return store[docKey.toLowerCase()] || []
  })

  ipcMain.handle(
    'highlights:save',
    (_event, docKey: string, items: PdfHighlightItem[]): PdfHighlightItem[] => {
      if (!docKey) return []
      const store = readAllHighlights()
      const normKey = docKey.toLowerCase()
      if (items.length === 0) {
        delete store[normKey]
      } else {
        store[normKey] = items
      }
      writeAllHighlights(store)
      return items
    }
  )

  ipcMain.handle('chatHistory:get', (_event, paperKey: string) => {
    const key = (paperKey || '').trim().toLowerCase()
    if (!key) return []
    const store = readAllChatHistory()
    return Array.isArray(store[key]) ? store[key] : []
  })

  ipcMain.handle('chatHistory:save', (_event, paperKey: string, messages: ChatMessage[]) => {
    const key = (paperKey || '').trim().toLowerCase()
    if (!key) return []
    const store = readAllChatHistory()
    const compact = (Array.isArray(messages) ? messages : [])
      .filter((m) => m && (m.content?.trim() || m.quotes?.length))
      .slice(-60)
      .map((m) => ({
        ...m,
        imageDataUrl: undefined
      }))
    if (compact.length === 0) {
      delete store[key]
    } else {
      store[key] = compact
    }
    writeAllChatHistory(store)
    return compact
  })

  ipcMain.handle('annotations:get', (_event, docKey: string): PdfDocAnnotations => {
    if (!docKey) return { highlights: [], strokes: [], notes: [], docNote: '' }
    const normKey = docKey.toLowerCase()
    const all = readAllAnnotations()
    if (all[normKey]) {
      return {
        highlights: Array.isArray(all[normKey].highlights) ? all[normKey].highlights : [],
        strokes: Array.isArray(all[normKey].strokes) ? all[normKey].strokes : [],
        notes: Array.isArray(all[normKey].notes) ? all[normKey].notes : [],
        docNote: typeof all[normKey].docNote === 'string' ? all[normKey].docNote : ''
      }
    }
    // 兼容迁移旧版 highlights.json
    const legacyHl = readAllHighlights()[normKey] || []
    return { highlights: legacyHl, strokes: [], notes: [], docNote: '' }
  })

  ipcMain.handle(
    'annotations:save',
    (_event, docKey: string, data: PdfDocAnnotations): PdfDocAnnotations => {
      if (!docKey) return data
      const normKey = docKey.toLowerCase()
      const all = readAllAnnotations()
      const isEmpty =
        data.highlights.length === 0 &&
        data.strokes.length === 0 &&
        data.notes.length === 0 &&
        !(data.docNote && data.docNote.trim())
      if (isEmpty) {
        delete all[normKey]
      } else {
        all[normKey] = data
      }
      writeAllAnnotations(all)
      return data
    }
  )

  ipcMain.handle(
    'pdf:saveAnnotated',
    async (
      _event,
      sourcePdfPath: string,
      annotations: PdfDocAnnotations
    ): Promise<{ savedPath: string }> => {
      const targetPath = buildSiblingAnnotatedPath(sourcePdfPath)
      const savedPath = await exportAnnotatedPdf(sourcePdfPath, targetPath, annotations)
      return { savedPath }
    }
  )

  ipcMain.handle(
    'pdf:saveAnnotatedAs',
    async (
      _event,
      sourcePdfPath: string,
      defaultTitle: string,
      annotations: PdfDocAnnotations
    ): Promise<{ savedPath: string } | null> => {
      if (!mainWindow) return null
      const safeName = (defaultTitle || path.basename(sourcePdfPath, '.pdf') || '文献')
        .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
        .replace(/-批注$/, '')
        .slice(0, 80)
      const defaultDir = path.dirname(sourcePdfPath)
      const res = await dialog.showSaveDialog(mainWindow, {
        title: '另存为带批注的 PDF 文件',
        defaultPath: path.join(defaultDir, `${safeName}-批注.pdf`),
        filters: [{ name: 'PDF 文献', extensions: ['pdf'] }]
      })
      if (res.canceled || !res.filePath) return null
      const savedPath = await exportAnnotatedPdf(sourcePdfPath, res.filePath, annotations)
      return { savedPath }
    }
  )

  ipcMain.handle(
    'pdf:saveBundle',
    async (
      _event,
      mode: 'save' | 'saveAs' | 'share',
      payload: SaveBundlePayload
    ): Promise<{ savedPaths: string[]; annotatedPdfPath?: string } | null> => {
      const { sourcePdfPath, defaultTitle, annotations, options, notesMarkdown, qaMarkdown } =
        payload
      const selectedCount =
        (options.includeAnnotatedPdf ? 1 : 0) +
        (options.includeNotesMd ? 1 : 0) +
        (options.includeQaMd ? 1 : 0)
      if (selectedCount === 0) return null

      const ext = path.extname(sourcePdfPath) || '.pdf'
      const rawBase = path.basename(sourcePdfPath, ext).replace(/-批注$/, '')
      const safeTitle = (defaultTitle || rawBase || '文献')
        .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
        .replace(/-批注$/, '')
        .slice(0, 80)

      const savedPaths: string[] = []
      let annotatedPdfPath: string | undefined
      const pdfFilter = {
        strokes: options.pdfIncludeStrokes !== false,
        notes: options.pdfIncludeNotes !== false,
        highlights: options.pdfIncludeHighlights !== false
      }

      if (mode === 'save') {
        const dir = path.dirname(sourcePdfPath)
        if (options.includeAnnotatedPdf) {
          const pdfOut = options.overwriteOriginalPdf
            ? sourcePdfPath
            : buildSiblingAnnotatedPath(sourcePdfPath)
          await exportAnnotatedPdf(sourcePdfPath, pdfOut, annotations, pdfFilter)
          savedPaths.push(pdfOut)
          annotatedPdfPath = pdfOut
        }
        if (options.includeNotesMd) {
          const mdOut = path.join(dir, `${rawBase}-笔记.md`)
          await fs.promises.writeFile(mdOut, notesMarkdown, 'utf-8')
          savedPaths.push(mdOut)
        }
        if (options.includeQaMd) {
          const qaOut = path.join(dir, `${rawBase}-AI问答.md`)
          await fs.promises.writeFile(qaOut, qaMarkdown, 'utf-8')
          savedPaths.push(qaOut)
        }
        return { savedPaths, annotatedPdfPath }
      }

      // 分享模式：一键将勾选的批注版 PDF / 笔记 / AI 问答打包成单个 .zip 并在资源管理器高亮选中，直接拖进微信/QQ发送
      if (mode === 'share') {
        if (!mainWindow) return null
        const defaultDir = app.getPath('desktop')
        const res = await dialog.showSaveDialog(mainWindow, {
          title: '导出精读分享包 (.zip)',
          defaultPath: path.join(defaultDir, `${safeTitle}-精读分享包.zip`),
          filters: [{ name: 'ZIP 分享包', extensions: ['zip'] }]
        })
        if (res.canceled || !res.filePath) return null
        const zipOut = res.filePath.toLowerCase().endsWith('.zip')
          ? res.filePath
          : `${res.filePath}.zip`

        const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'paper-share-'))
        try {
          if (options.includeAnnotatedPdf) {
            const pdfTmp = path.join(tmpDir, `${safeTitle}-批注.pdf`)
            await exportAnnotatedPdf(sourcePdfPath, pdfTmp, annotations, pdfFilter)
          }
          if (options.includeNotesMd) {
            await fs.promises.writeFile(
              path.join(tmpDir, `${safeTitle}-笔记.md`),
              notesMarkdown,
              'utf-8'
            )
          }
          if (options.includeQaMd) {
            await fs.promises.writeFile(
              path.join(tmpDir, `${safeTitle}-AI问答.md`),
              qaMarkdown,
              'utf-8'
            )
          }
          if (fs.existsSync(zipOut)) {
            await fs.promises.unlink(zipOut).catch(() => {})
          }
          const psSrc = path.join(tmpDir, '*').replace(/'/g, "''")
          const psDst = zipOut.replace(/'/g, "''")
          await execFileAsync('powershell.exe', [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            `Compress-Archive -Path '${psSrc}' -DestinationPath '${psDst}' -Force`
          ])
          shell.showItemInFolder(zipOut)
          return { savedPaths: [zipOut] }
        } finally {
          await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {})
        }
      }

      // 另存为模式：若只勾选 1 项则弹出标准文件保存框可自由改名；勾选多项则选目标文件夹一次性保存
      if (!mainWindow) return null
      const defaultDir = path.dirname(sourcePdfPath)

      if (selectedCount === 1) {
        const isPdf = options.includeAnnotatedPdf
        const suffix = isPdf ? '-批注.pdf' : options.includeNotesMd ? '-笔记.md' : '-AI问答.md'
        const res = await dialog.showSaveDialog(mainWindow, {
          title: '另存为',
          defaultPath: path.join(defaultDir, `${safeTitle}${suffix}`),
          filters: isPdf
            ? [{ name: 'PDF 文献', extensions: ['pdf'] }]
            : [{ name: 'Markdown 笔记', extensions: ['md'] }]
        })
        if (res.canceled || !res.filePath) return null
        if (options.includeAnnotatedPdf) {
          await exportAnnotatedPdf(sourcePdfPath, res.filePath, annotations, pdfFilter)
          annotatedPdfPath = res.filePath
        } else if (options.includeNotesMd) {
          await fs.promises.writeFile(res.filePath, notesMarkdown, 'utf-8')
        } else if (options.includeQaMd) {
          await fs.promises.writeFile(res.filePath, qaMarkdown, 'utf-8')
        }
        savedPaths.push(res.filePath)
        return { savedPaths, annotatedPdfPath }
      }

      const dirRes = await dialog.showOpenDialog(mainWindow, {
        title: `选择保存位置（将保存所选的 ${selectedCount} 份文件）`,
        defaultPath: defaultDir,
        properties: ['openDirectory', 'createDirectory']
      })
      if (dirRes.canceled || dirRes.filePaths.length === 0) return null
      const targetDir = dirRes.filePaths[0]

      if (options.includeAnnotatedPdf) {
        const pdfOut = path.join(targetDir, `${safeTitle}-批注.pdf`)
        await exportAnnotatedPdf(sourcePdfPath, pdfOut, annotations, pdfFilter)
        savedPaths.push(pdfOut)
        annotatedPdfPath = pdfOut
      }
      if (options.includeNotesMd) {
        const mdOut = path.join(targetDir, `${safeTitle}-笔记.md`)
        await fs.promises.writeFile(mdOut, notesMarkdown, 'utf-8')
        savedPaths.push(mdOut)
      }
      if (options.includeQaMd) {
        const qaOut = path.join(targetDir, `${safeTitle}-AI问答.md`)
        await fs.promises.writeFile(qaOut, qaMarkdown, 'utf-8')
        savedPaths.push(qaOut)
      }
      return { savedPaths, annotatedPdfPath }
    }
  )

  ipcMain.handle('ollama:listModels', async (_event, host?: string) => {
    const settings = loadSettings()
    return listOllamaModels(host || settings.ollamaHost)
  })

  ipcMain.handle('offlineTranslate:getStatus', () => {
    const settings = loadSettings()
    return getOfflineTranslateStatus(settings.builtinCustomGgufPath || '')
  })

  ipcMain.handle(
    'offlineTranslate:download',
    async (event, tierId: Exclude<BuiltinOfflineTierId, 'custom-gguf'>) => {
      await downloadOfflineTier(tierId, (payload) => {
        if (!event.sender.isDestroyed()) {
          event.sender.send('offlineTranslate:progress', payload)
        }
      })
      const settings = loadSettings()
      return getOfflineTranslateStatus(settings.builtinCustomGgufPath || '')
    }
  )

  ipcMain.handle('offlineTranslate:cancel', (_event, tierId: BuiltinOfflineTierId) => {
    return cancelOfflineDownload(tierId)
  })

  ipcMain.handle(
    'offlineTranslate:delete',
    async (_event, tierId: Exclude<BuiltinOfflineTierId, 'custom-gguf'>) => {
      await deleteOfflineTier(tierId)
      const settings = loadSettings()
      return getOfflineTranslateStatus(settings.builtinCustomGgufPath || '')
    }
  )

  ipcMain.handle('offlineTranslate:pickCustomGguf', async () => {
    if (!mainWindow) return null
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择本地 GGUF 翻译模型文件',
      properties: ['openFile'],
      filters: [{ name: 'GGUF 模型文件', extensions: ['gguf'] }]
    })
    if (res.canceled || res.filePaths.length === 0) return null
    return res.filePaths[0]
  })

  ipcMain.handle('offlineTranslate:openModelsDir', async () => {
    const dir = getOfflineModelsDir()
    fs.mkdirSync(dir, { recursive: true })
    await shell.openPath(dir)
    return dir
  })

  ipcMain.handle('ai:translate', async (event, req: TranslateRequest) => {
    const settings = loadSettings()
    void streamTranslate(req, settings, (payload) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send('ai:streamChunk', payload)
      }
    })
    return { started: true }
  })

  ipcMain.handle('ai:askPaper', async (event, req: AskPaperRequest) => {
    const settings = loadSettings()
    void streamAskPaper(req, settings, (payload) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send('ai:streamChunk', payload)
      }
    })
    return { started: true }
  })

  ipcMain.handle('ai:abort', (_event, requestId: string) => {
    abortStreamRequest(requestId)
    return true
  })

  ipcMain.handle('app:consumeStartupPdf', async () => {
    if (!pendingStartupPdfPath) return null
    const target = pendingStartupPdfPath
    pendingStartupPdfPath = null
    return resolveExternalPdfPayload(target)
  })
}

const gotSingleInstanceLock = app.requestSingleInstanceLock()

if (!gotSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', async (_event, commandLine) => {
    const nextPdf = extractPdfPathFromArgv(commandLine)
    showMainWindow()
    if (mainWindow && nextPdf && !mainWindow.webContents.isDestroyed()) {
      const payload = await resolveExternalPdfPayload(nextPdf)
      mainWindow.webContents.send('app:openExternalPdf', payload)
    }
  })

  app.whenReady().then(() => {
    registerIpcHandlers()
    createTray()
    createWindow()

    // 若当前翻译引擎为本地 Ollama，启动后静默预热隐藏后台服务，首次划词无需等待冷启动且全程零弹窗
    const initialSettings = loadSettings()
    if (initialSettings.translateProvider === 'ollama') {
      void ensureOllamaRunning(initialSettings.ollamaHost || 'http://127.0.0.1:11434')
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })
}

app.on('will-quit', () => {
  isQuitting = true
  if (tray) {
    tray.destroy()
    tray = null
  }
  stopManagedOllama()
  stopManagedLlamaServer()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && isQuitting) {
    app.quit()
  }
})
