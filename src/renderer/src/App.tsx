import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Settings,
  Plus,
  Minus,
  Square,
  X,
  Save,
  Sun,
  Eye,
  Moon,
  Info,
  Copy,
  Check,
  ExternalLink,
  HelpCircle,
  ChevronLeft,
  ChevronRight
} from 'lucide-react'
import appIconUrl from './assets/app-icon.png'
import {
  AppSettings,
  ChatMessage,
  DocPageText,
  PaperDoc,
  PdfDocAnnotations,
  PdfHighlightItem,
  QuoteItem,
  SaveBundleOptions,
  ZoteroLibrarySnapshot,
  ZoteroPaperItem
} from '@shared/types'
import {
  buildPdfBaseline,
  extractPdfPagesText,
  loadPdfDocumentFromPath,
  MainPdfBaseline,
  PDFDocumentProxy,
  probePdfContentRole
} from './utils/pdfService'
import { RecentPaperEntry, ZoteroSidebar } from './components/ZoteroSidebar'
import { PdfViewer, PdfViewerHandle } from './components/PdfViewer'
import { MultiPaperWorkspace } from './components/MultiPaperWorkspace'
import { RightAssistantHandle, RightAssistantPanel } from './components/RightAssistantPanel'
import { SettingsModal, SettingsTabId } from './components/SettingsModal'
import { SaveExportModal } from './components/SaveExportModal'
import { HelpModal } from './components/HelpModal'

const DEFAULT_UI_SETTINGS: AppSettings = {
  zoteroDataDir: '',
  glossaryPath: '',
  translateProvider: 'free',
  ollamaHost: 'http://127.0.0.1:11434',
  ollamaTranslateModel: 'hy-mt3-1.8b-gpu:latest',
  autoTranslateOnSelect: true,
  cleanPdfLineBreaks: true,
  aiBaseUrl: 'https://api.deepseek.com/v1',
  aiApiKey: '',
  aiModel: 'deepseek-flash',
  aiProfiles: [
    {
      id: 'ds-flash',
      name: 'DeepSeek Flash (V4.1)',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: '',
      model: 'deepseek-flash'
    },
    {
      id: 'ds-pro',
      name: 'DeepSeek V4 Pro',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: '',
      model: 'deepseek-v4-pro'
    }
  ],
  activeAiProfileId: 'ds-flash',
  quickPrompts: []
}

const LAYOUT_STORAGE_KEY = 'paperReader.layout.v1'
const THEME_STORAGE_KEY = 'paperReader.readTheme.v1'

type AppTheme = 'light' | 'sepia' | 'dark'

function loadAppTheme(): AppTheme {
  try {
    const v = localStorage.getItem(THEME_STORAGE_KEY)
    if (v === 'sepia' || v === 'dark' || v === 'light') return v
  } catch {
    // ignore
  }
  return 'light'
}

interface SavedLayoutState {
  leftOpen: boolean
  rightOpen: boolean
  leftWidth: number
  rightWidth: number
}

function loadSavedLayout(): SavedLayoutState {
  try {
    const raw = localStorage.getItem(LAYOUT_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      return {
        leftOpen: typeof parsed.leftOpen === 'boolean' ? parsed.leftOpen : true,
        rightOpen: typeof parsed.rightOpen === 'boolean' ? parsed.rightOpen : true,
        leftWidth:
          typeof parsed.leftWidth === 'number'
            ? Math.max(200, Math.min(560, parsed.leftWidth))
            : 288,
        rightWidth:
          typeof parsed.rightWidth === 'number'
            ? Math.max(300, Math.min(760, parsed.rightWidth))
            : 430
      }
    }
  } catch {
    // ignore
  }
  return { leftOpen: true, rightOpen: true, leftWidth: 288, rightWidth: 430 }
}

function getBaseName(p: string): string {
  return p.split(/[\\/]/).pop() || p
}

interface OpenPaperTab {
  tabKey: string
  title: string
  zoteroItemId: number | null
  docs: PaperDoc[]
  activeDocId: string | null
}

function computePaperTabKey(
  zoteroItemId: number | null,
  targetDoc: PaperDoc | null,
  title: string
): string {
  if (targetDoc?.filePath) {
    return `doc:${targetDoc.filePath.trim().toLowerCase()}`
  }
  if (zoteroItemId !== null && targetDoc?.id) {
    return `zotero:${zoteroItemId}:${targetDoc.id}`
  }
  return `paper:${zoteroItemId ?? title.toLowerCase()}`
}

function computeChatHistoryKey(docs: PaperDoc[]): string {
  const main = docs.find((d) => d.role === 'main') || docs[0]
  return main?.filePath ? main.filePath.trim().toLowerCase() : ''
}

export const App: React.FC = () => {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_UI_SETTINGS)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTabId>('translate')
  const openSettingsTab = useCallback((tab: SettingsTabId = 'translate') => {
    setSettingsInitialTab(tab)
    setSettingsOpen(true)
  }, [])
  const [appTheme, setAppTheme] = useState<AppTheme>(() => loadAppTheme())
  const [saveModalMode, setSaveModalMode] = useState<'save' | 'saveAs' | null>(null)
  const [savingBundle, setSavingBundle] = useState(false)
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false)
  const [globalSaveToast, setGlobalSaveToast] = useState<string | null>(null)
  const [closeDialogOpen, setCloseDialogOpen] = useState(false)
  const [rememberCloseChoice, setRememberCloseChoice] = useState(false)
  const [paperInfoOpen, setPaperInfoOpen] = useState(false)
  const [copiedDoi, setCopiedDoi] = useState(false)

  useEffect(() => {
    const unsub = window.paperApi.onConfirmClose(() => {
      setRememberCloseChoice(false)
      setCloseDialogOpen(true)
    })
    return unsub
  }, [])

  useEffect(() => {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, appTheme)
    } catch {
      // ignore
    }
  }, [appTheme])

  const cycleAppTheme = () => {
    setAppTheme((prev) => (prev === 'light' ? 'sepia' : prev === 'sepia' ? 'dark' : 'light'))
  }

  // 左右边栏自由拉伸与隐藏状态（自动持久化）
  const initialLayout = useMemo(() => loadSavedLayout(), [])
  const [sidebarOpen, setSidebarOpen] = useState(initialLayout.leftOpen)
  const [rightOpen, setRightOpen] = useState(initialLayout.rightOpen)
  const [leftWidth, setLeftWidth] = useState(initialLayout.leftWidth)
  const [rightWidth, setRightWidth] = useState(initialLayout.rightWidth)
  const [resizingSide, setResizingSide] = useState<'left' | 'right' | null>(null)

  useEffect(() => {
    try {
      localStorage.setItem(
        LAYOUT_STORAGE_KEY,
        JSON.stringify({
          leftOpen: sidebarOpen,
          rightOpen,
          leftWidth,
          rightWidth
        })
      )
    } catch {
      // ignore
    }
  }, [sidebarOpen, rightOpen, leftWidth, rightWidth])

  // Zotero 书库状态
  const [library, setLibrary] = useState<ZoteroLibrarySnapshot | null>(null)
  const [loadingZotero, setLoadingZotero] = useState(false)
  const [selectedItemId, setSelectedItemId] = useState<number | null>(null)

  // 当前阅读文献组（主文 + SI + 附加文档）及多文献顶部标签页
  const [openTabs, setOpenTabs] = useState<OpenPaperTab[]>([])
  const [activeTabKey, setActiveTabKey] = useState<string | null>(null)
  const [recentPapers, setRecentPapers] = useState<RecentPaperEntry[]>(() => {
    try {
      const raw = localStorage.getItem('papercrane.recentPapers.v1')
      const parsed = raw ? JSON.parse(raw) : []
      return Array.isArray(parsed) ? parsed.slice(0, 50) : []
    } catch {
      return []
    }
  })
  const [draggingTabKey, setDraggingTabKey] = useState<string | null>(null)
  const [dragOffsetX, setDragOffsetX] = useState(0)
  const suppressTabClickRef = useRef(false)
  const tabBarRef = useRef<HTMLDivElement | null>(null)
  const [tabBarOverflow, setTabBarOverflow] = useState({ canLeft: false, canRight: false })
  const [paperTitle, setPaperTitle] = useState('')
  const [docs, setDocs] = useState<PaperDoc[]>([])
  const [activeDocId, setActiveDocId] = useState<string | null>(null)
  const [activePdfDoc, setActivePdfDoc] = useState<PDFDocumentProxy | null>(null)
  const [activePdfDocKey, setActivePdfDocKey] = useState<string | undefined>(undefined)
  const [activePage, setActivePage] = useState(1)
  const [pdfLoadError, setPdfLoadError] = useState<string | null>(null)
  const chatLoadedKeyRef = useRef<string>('')

  // 各文档已缓存的 PDF proxy 与按页全文（用于主文 + SI 联合秒问与秒切）
  const pdfProxyCacheRef = useRef<Map<string, PDFDocumentProxy>>(new Map())
  const [pagesByDocId, setPagesByDocId] = useState<Record<string, DocPageText[]>>({})
  const pendingJumpPageRef = useRef<number | null>(null)
  const viewerRef = useRef<PdfViewerHandle | null>(null)

  // 知云式划词翻译状态
  const [sourceText, setSourceText] = useState('')
  const [sourceLocation, setSourceLocation] = useState('')
  const [translatedText, setTranslatedText] = useState('')
  const [glossaryHits, setGlossaryHits] = useState<Array<{ source: string; target: string }>>([])
  const [translating, setTranslating] = useState(false)
  const [translateError, setTranslateError] = useState<string | null>(null)
  const translateReqIdRef = useRef('')

  // 原文 + SI 联合问答与引用提问状态
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [asking, setAsking] = useState(false)
  const [pendingQuotes, setPendingQuotes] = useState<QuoteItem[]>([])
  const [pendingImage, setPendingImage] = useState<string | null>(null)
  const [pendingImagePage, setPendingImagePage] = useState<number>(1)
  const [docAnnotations, setDocAnnotations] = useState<PdfDocAnnotations>({
    highlights: [],
    strokes: [],
    notes: [],
    docNote: ''
  })
  const undoStackRef = useRef<PdfDocAnnotations[]>([])
  const redoStackRef = useRef<PdfDocAnnotations[]>([])
  const [canUndo, setCanUndo] = useState(false)
  const [canRedo, setCanRedo] = useState(false)
  const [lastSelectedPage, setLastSelectedPage] = useState(1)
  const askReqIdRef = useRef('')
  const rightPanelRef = useRef<RightAssistantHandle | null>(null)

  // 拖拽文件悬浮态
  const [dragOver, setDragOver] = useState(false)
  const [comparingPapers, setComparingPapers] = useState(false)
  const [multiPaperMode, setMultiPaperMode] = useState(false)
  const [multiSelectedCount, setMultiSelectedCount] = useState(0)
  const [multiPaperViewOpen, setMultiPaperViewOpen] = useState(false)
  const [adjustMultiTrigger, setAdjustMultiTrigger] = useState(0)
  const [multiPaperMessages, setMultiPaperMessages] = useState<ChatMessage[]>([])
  const [multiPaperContext, setMultiPaperContext] = useState<{
    itemIds: number[]
    titles: Array<{ itemId: number; tag: string; title: string; year: string }>
    summariesText: string
    pages: DocPageText[]
  } | null>(null)
  const multiAskReqIdRef = useRef('')
  const isMultiPaperActive = multiPaperMode || Boolean(multiPaperContext)

  const activeDoc = useMemo(
    () => docs.find((d) => d.id === activeDocId) || null,
    [docs, activeDocId]
  )

  const activePaperItem = useMemo(
    () => library?.items.find((it) => it.itemId === selectedItemId) || null,
    [library, selectedItemId]
  )

  const currentChatKey = useMemo(() => computeChatHistoryKey(docs), [docs])

  // 自动将当前文献的单篇 AI 问答历史持久化到本地磁盘（重启或切文献后再打开自动恢复）
  useEffect(() => {
    if (!currentChatKey || asking) return
    if (chatLoadedKeyRef.current !== currentChatKey) return
    const timer = window.setTimeout(() => {
      void window.paperApi.saveChatHistory(currentChatKey, messages)
    }, 350)
    return () => window.clearTimeout(timer)
  }, [messages, asking, currentChatKey])

  // 同步文档列表变更（如右键改角色、新增附件）回同文献的已开标签页，不覆盖各标签各自打开的文件
  useEffect(() => {
    if (!activeTabKey || docs.length === 0) return
    const curChatKey = computeChatHistoryKey(docs)
    setOpenTabs((prev) =>
      prev.map((t) => {
        if (t.tabKey === activeTabKey) {
          return { ...t, docs }
        }
        if (curChatKey && computeChatHistoryKey(t.docs) === curChatKey) {
          return { ...t, docs }
        }
        return t
      })
    )
  }, [activeTabKey, docs])

  const updateTabBarOverflow = useCallback(() => {
    const el = tabBarRef.current
    if (!el) {
      setTabBarOverflow({ canLeft: false, canRight: false })
      return
    }
    const canLeft = el.scrollLeft > 2
    const canRight = el.scrollLeft + el.clientWidth < el.scrollWidth - 2
    setTabBarOverflow((prev) =>
      prev.canLeft === canLeft && prev.canRight === canRight ? prev : { canLeft, canRight }
    )
  }, [])

  useEffect(() => {
    const el = tabBarRef.current
    if (!el) return
    const activeEl = el.querySelector<HTMLElement>('.open-paper-tab.active')
    activeEl?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })
    const t = window.setTimeout(updateTabBarOverflow, 40)
    const onResize = () => updateTabBarOverflow()
    window.addEventListener('resize', onResize)
    return () => {
      window.clearTimeout(t)
      window.removeEventListener('resize', onResize)
    }
  }, [openTabs.length, activeTabKey, sidebarOpen, rightOpen, leftWidth, rightWidth, updateTabBarOverflow])

  const showGlobalToast = useCallback((msg: string) => {
    setGlobalSaveToast(msg)
    setTimeout(() => {
      setGlobalSaveToast((cur) => (cur === msg ? null : cur))
    }, 3200)
  }, [])

  const refreshZotero = useCallback(
    async (customDir?: string, notify = false) => {
      setLoadingZotero(true)
      try {
        const snap = await window.paperApi.loadZotero(customDir)
        setLibrary(snap)
        if (snap.available) {
          // 后台静默向 OpenAlex 补查本地内置表未覆盖的冷门期刊近似 IF 并持久化缓存
          const missingJournals = snap.items
            .filter((it) => it.publication && typeof it.impactFactor !== 'number')
            .map((it) => it.publication)
          if (missingJournals.length > 0) {
            void window.paperApi
              .fetchMissingJournalMetrics(missingJournals)
              .then((found) => {
                if (!found || Object.keys(found).length === 0) return
                const normKey = (raw: string) =>
                  (raw || '')
                    .toLowerCase()
                    .replace(/&amp;/g, ' and ')
                    .replace(/&/g, ' and ')
                    .replace(/^the\s+/i, '')
                    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, ' ')
                    .replace(/\s+/g, ' ')
                    .trim()
                setLibrary((prevLib) => {
                  if (!prevLib) return prevLib
                  return {
                    ...prevLib,
                    items: prevLib.items.map((it) => {
                      if (typeof it.impactFactor === 'number' || !it.publication) return it
                      const hit = found[normKey(it.publication)]
                      if (!hit) return it
                      return {
                        ...it,
                        impactFactor: hit.impactFactor,
                        impactFactorApprox: Boolean(hit.approx),
                        jcrQuartile: hit.quartile
                      }
                    })
                  }
                })
              })
              .catch(() => {
                // ignore offline
              })
          }
        }
        if (notify) {
          if (snap.available) {
            showGlobalToast(
              `已重新扫描 Zotero：共 ${snap.items.length} 篇文献，${snap.collections.length} 个分类`
            )
          } else {
            showGlobalToast(`Zotero 扫描未就绪：${snap.reason || '请检查目录配置'}`)
          }
        }
      } catch (err) {
        if (notify) {
          showGlobalToast(`Zotero 扫描失败：${err instanceof Error ? err.message : String(err)}`)
        }
      } finally {
        setLoadingZotero(false)
      }
    },
    [showGlobalToast]
  )

  // 初始化设置、Zotero 与流式事件订阅
  useEffect(() => {
    window.paperApi.getSettings().then((s) => {
      setSettings(s)
      void refreshZotero(s.zoteroDataDir)
    })

    const unsubscribe = window.paperApi.onStreamChunk((payload) => {
      if (payload.requestId === translateReqIdRef.current) {
        if (payload.glossaryHits) {
          setGlossaryHits(payload.glossaryHits)
        }
        if (payload.delta) {
          setTranslatedText((prev) => prev + payload.delta)
        }
        if (payload.error) {
          setTranslateError(payload.error)
        }
        if (payload.done) {
          setTranslating(false)
        }
      } else if (payload.requestId === multiAskReqIdRef.current) {
        setMultiPaperMessages((prev) =>
          prev.map((m) => {
            if (m.id !== payload.requestId) return m
            if (payload.meta) {
              return { ...m, contextSummary: payload.meta }
            }
            if (payload.error) {
              return {
                ...m,
                content: m.content
                  ? `${m.content}\n\n⚠️ 错误：${payload.error}`
                  : `⚠️ ${payload.error}`,
                error: true
              }
            }
            if (payload.delta) {
              return { ...m, content: m.content + payload.delta }
            }
            return m
          })
        )
        if (payload.done) {
          setAsking(false)
        }
      } else if (payload.requestId === askReqIdRef.current) {
        setMessages((prev) =>
          prev.map((m) => {
            if (m.id !== payload.requestId) return m
            if (payload.meta) {
              return { ...m, contextSummary: payload.meta }
            }
            if (payload.error) {
              return {
                ...m,
                content: m.content
                  ? `${m.content}\n\n⚠️ 错误：${payload.error}`
                  : `⚠️ ${payload.error}`,
                error: true
              }
            }
            if (payload.delta) {
              return { ...m, content: m.content + payload.delta }
            }
            return m
          })
        )
        if (payload.done) {
          setAsking(false)
        }
      }
    })

    return unsubscribe
  }, [refreshZotero])

  const handleUpdateSettings = async (partial: Partial<AppSettings>) => {
    const saved = await window.paperApi.saveSettings(partial)
    const dirChanged = partial.zoteroDataDir !== undefined && partial.zoteroDataDir !== settings.zoteroDataDir
    setSettings(saved)
    if (dirChanged) {
      void refreshZotero(saved.zoteroDataDir)
    }
  }

  // 后台预解析主文与 SI 的按页文本
  const ensureDocExtracted = useCallback(async (doc: PaperDoc) => {
    if (!doc.exists) return
    try {
      let proxy = pdfProxyCacheRef.current.get(doc.id)
      if (!proxy) {
        proxy = await loadPdfDocumentFromPath(doc.filePath)
        pdfProxyCacheRef.current.set(doc.id, proxy)
      }
      const pages = await extractPdfPagesText(proxy, doc.id, doc.label, doc.role)
      setPagesByDocId((prev) => ({ ...prev, [doc.id]: pages }))
    } catch {
      // ignore extraction error for broken pdf
    }
  }, [])

  // 切换当前显示的 PDF 文档（如从主文切到 SI）
  useEffect(() => {
    if (!activeDoc) {
      setActivePdfDoc(null)
      setActivePdfDocKey(undefined)
      setPdfLoadError(null)
      return
    }
    if (!activeDoc.exists) {
      setActivePdfDoc(null)
      setActivePdfDocKey(undefined)
      setPdfLoadError(`文件不存在：${activeDoc.filePath}`)
      return
    }

    let cancelled = false
    setPdfLoadError(null)

    ;(async () => {
      try {
        let proxy = pdfProxyCacheRef.current.get(activeDoc.id)
        if (!proxy) {
          proxy = await loadPdfDocumentFromPath(activeDoc.filePath)
          pdfProxyCacheRef.current.set(activeDoc.id, proxy)
        }
        if (cancelled) return
        setActivePdfDocKey(activeDoc.filePath)
        setActivePdfDoc(proxy)

        // 若还没有提取该文档的文本，顺手提取
        setPagesByDocId((prev) => {
          if (!prev[activeDoc.id]) {
            void extractPdfPagesText(proxy!, activeDoc.id, activeDoc.label, activeDoc.role).then(
              (pages) => {
                setPagesByDocId((p2) => ({ ...p2, [activeDoc.id]: pages }))
              }
            )
          }
          return prev
        })

        // 如果有跨文档溯源跳页请求，等 PdfViewer 初始进度恢复（120ms）完成后再精准跳到目标页
        if (pendingJumpPageRef.current !== null) {
          const target = pendingJumpPageRef.current
          pendingJumpPageRef.current = null
          setTimeout(() => {
            viewerRef.current?.scrollToPage(target)
          }, 220)
        }
      } catch (err) {
        if (!cancelled) {
          setPdfLoadError(err instanceof Error ? err.message : String(err))
        }
      }
    })()

    return () => {
      cancelled = true
    }
  }, [activeDoc])

  // 当打开一篇新文献时，加入多文献标签页、保留缓存秒切，并自动恢复该篇的单篇 AI 问答历史
  const openPaperGroup = useCallback(
    (
      title: string,
      nextDocs: PaperDoc[],
      zoteroItemId: number | null = null,
      preferredDocId?: string
    ) => {
      // LRU 控制缓存上限（最多保留 16 份 PDF Proxy），避免切标签重复加载，同时不爆内存
      if (pdfProxyCacheRef.current.size > 16) {
        const keys = Array.from(pdfProxyCacheRef.current.keys())
        for (const k of keys.slice(0, keys.length - 12)) {
          pdfProxyCacheRef.current.delete(k)
        }
      }

      const targetDoc =
        (preferredDocId ? nextDocs.find((d) => d.id === preferredDocId && d.exists) : null) ||
        nextDocs.find((d) => d.exists) ||
        nextDocs[0] ||
        null
      const nextActiveDocId = targetDoc ? targetDoc.id : null
      const tabKey = computePaperTabKey(zoteroItemId, targetDoc, title)

      setOpenTabs((prev) => {
        const exists = prev.some((t) => t.tabKey === tabKey)
        if (exists) {
          return prev.map((t) =>
            t.tabKey === tabKey
              ? { ...t, title, docs: nextDocs, activeDocId: nextActiveDocId || t.activeDocId }
              : t
          )
        }
        const nextList = [
          ...prev,
          { tabKey, title, zoteroItemId, docs: nextDocs, activeDocId: nextActiveDocId }
        ]
        return nextList.length > 12 ? nextList.slice(nextList.length - 12) : nextList
      })
      setActiveTabKey(tabKey)

      // 记录到「最近打开」（同时覆盖本地拖入的 PDF 与 Zotero 文献，最多保留 50 篇）
      const mainDocForRecent = nextDocs.find((d) => d.role === 'main') || targetDoc || nextDocs[0]
      const recentKey =
        zoteroItemId !== null
          ? `zotero:${zoteroItemId}`
          : `file:${(mainDocForRecent?.filePath || title).trim().toLowerCase()}`
      setRecentPapers((prev) => {
        const nextEntry: RecentPaperEntry = {
          key: recentKey,
          title,
          zoteroItemId,
          docs: nextDocs,
          activeDocId: nextActiveDocId,
          openedAt: Date.now()
        }
        const nextList = [nextEntry, ...prev.filter((r) => r.key !== recentKey)].slice(0, 50)
        try {
          localStorage.setItem('papercrane.recentPapers.v1', JSON.stringify(nextList))
        } catch {
          // ignore
        }
        return nextList
      })

      setPendingQuotes([])
      setPendingImage(null)
      setSelectedItemId(zoteroItemId)
      setPaperTitle(title)
      setDocs(nextDocs)
      setActiveDocId(nextActiveDocId)
      setActivePage(1)

      // 同一篇文献的 原文 / 双语 / SI 之间切换时保留当前 AI 对话，切换到另一篇文献才重新加载历史
      const chatKey = computeChatHistoryKey(nextDocs)
      if (!chatKey || chatKey !== chatLoadedKeyRef.current) {
        chatLoadedKeyRef.current = ''
        setMessages([])
        if (chatKey) {
          void window.paperApi.getChatHistory(chatKey).then((savedMsgs) => {
            chatLoadedKeyRef.current = chatKey
            setMessages(Array.isArray(savedMsgs) ? savedMsgs : [])
          })
        }
      }

      for (const doc of nextDocs) {
        if (doc.exists && (doc.includeInContext || doc.id === targetDoc?.id)) {
          void ensureDocExtracted(doc)
        }
      }

      // 0 Token 纯本地探测：对存在灰色 [附件] 的文献，自动校验主文与附件真实身份（防左右中英对照 / SI 被误判或颠倒）
      const hasAmbiguousDocs = nextDocs.some(
        (d) => d.exists && d.role === 'other' && !d.label.startsWith('重复副本')
      )
      if (hasAmbiguousDocs) {
        void (async () => {
          const candidateDocs = nextDocs.filter(
            (d) =>
              d.exists &&
              (d.role === 'main' || (d.role === 'other' && !d.label.startsWith('重复副本')))
          )
          if (candidateDocs.length === 0) return

          // 先为每个候选 PDF 读取页数、页宽与首尾页文本基准
          const baselines = new Map<string, { proxy: PDFDocumentProxy; base: MainPdfBaseline }>()
          for (const cDoc of candidateDocs) {
            try {
              let proxy = pdfProxyCacheRef.current.get(cDoc.id)
              if (!proxy) {
                proxy = await loadPdfDocumentFromPath(cDoc.filePath)
                pdfProxyCacheRef.current.set(cDoc.id, proxy)
              }
              const base = await buildPdfBaseline(proxy)
              baselines.set(cDoc.id, { proxy, base })
            } catch {
              // ignore
            }
          }

          if (baselines.size === 0) return

          // 挑选最纯正的英文正文作为【原文】基准：优先无大量中文、非横向双倍宽、且首页前 2500 字不含 SI 标题特征
          let chosenMainId =
            candidateDocs.find((d) => {
              const info = baselines.get(d.id)
              if (!info) return false
              const cjk = (info.base.firstPageText.match(/[\u4e00-\u9fa5]/g) || []).length
              const isWideDual = info.base.pageWidth > info.base.pageHeight * 1.15
              const isTopSi =
                /\b(supporting\s+information|supplementary\s+information|supplementary\s+materials?|electronic\s+supplementary|table\s+s1\b|fig(?:ure)?\.?\s*s1\b|contents\s+of\s+supporting)\b/i.test(
                  info.base.firstPageText.slice(0, 2500)
                )
              return cjk < 20 && !isWideDual && !isTopSi
            })?.id || candidateDocs[0].id

          const mainBaseline = baselines.get(chosenMainId)?.base
          const updates = new Map<
            string,
            { kind: 'main' | 'si' | 'translation' | 'duplicate' | 'other' }
          >()
          updates.set(chosenMainId, { kind: 'main' })

          for (const cDoc of candidateDocs) {
            if (cDoc.id === chosenMainId) continue
            const info = baselines.get(cDoc.id)
            if (!info) continue
            try {
              const res = await probePdfContentRole(info.proxy, mainBaseline)
              updates.set(cDoc.id, { kind: res.detectedRole })
            } catch {
              // ignore
            }
          }

          const applyRoleUpdates = (list: PaperDoc[]): PaperDoc[] => {
            let siCount = list.filter((d) => d.role === 'si' && !updates.has(d.id)).length
            let biCount = list.filter((d) => d.role === 'translation' && !updates.has(d.id)).length
            let dupCount = list.filter(
              (d) => d.label.startsWith('重复副本') && !updates.has(d.id)
            ).length
            let otherCount = list.filter(
              (d) => d.role === 'other' && !d.label.startsWith('重复副本') && !updates.has(d.id)
            ).length

            return list.map((d) => {
              const hit = updates.get(d.id)
              if (!hit) return d
              if (hit.kind === 'main') {
                const nextDoc: PaperDoc = {
                  ...d,
                  role: 'main',
                  label: '原文',
                  includeInContext: true
                }
                void ensureDocExtracted(nextDoc)
                return nextDoc
              }
              if (hit.kind === 'si') {
                siCount += 1
                const nextDoc: PaperDoc = {
                  ...d,
                  role: 'si',
                  label: siCount === 1 ? 'SI' : `SI-${siCount}`,
                  includeInContext: true
                }
                void ensureDocExtracted(nextDoc)
                return nextDoc
              }
              if (hit.kind === 'translation') {
                biCount += 1
                return {
                  ...d,
                  role: 'translation',
                  label: biCount === 1 ? '双语' : `双语-${biCount}`,
                  includeInContext: false
                }
              }
              if (hit.kind === 'duplicate') {
                dupCount += 1
                return {
                  ...d,
                  role: 'other',
                  label: dupCount === 1 ? '重复副本' : `重复副本-${dupCount}`,
                  includeInContext: false
                }
              }
              otherCount += 1
              return {
                ...d,
                role: 'other',
                label: otherCount === 1 ? '附件' : `附件-${otherCount}`,
                includeInContext: false
              }
            })
          }

          setDocs((prev) => applyRoleUpdates(prev))
          if (zoteroItemId !== null) {
            setLibrary((prevLib) => {
              if (!prevLib) return prevLib
              return {
                ...prevLib,
                items: prevLib.items.map((it) =>
                  it.itemId === zoteroItemId ? { ...it, docs: applyRoleUpdates(it.docs) } : it
                )
              }
            })
          }
        })()
      }
    },
    [ensureDocExtracted]
  )

  // 处理从桌面「打开方式」或 Zotero 外部阅读器传入的 PDF 文件路径
  useEffect(() => {
    window.paperApi.consumeStartupPdf().then((payload) => {
      if (payload) {
        openPaperGroup(payload.title, payload.docs, payload.zoteroItemId, payload.activeDocId)
      }
    })

    const unsubExt = window.paperApi.onExternalOpenPdf((payload) => {
      openPaperGroup(payload.title, payload.docs, payload.zoteroItemId, payload.activeDocId)
    })
    return unsubExt
  }, [openPaperGroup])

  const handleSwitchPaperTab = useCallback(
    (tab: OpenPaperTab) => {
      if (tab.tabKey === activeTabKey && !multiPaperViewOpen) return
      if (multiPaperViewOpen) setMultiPaperViewOpen(false)
      openPaperGroup(tab.title, tab.docs, tab.zoteroItemId, tab.activeDocId || undefined)
    },
    [activeTabKey, multiPaperViewOpen, openPaperGroup]
  )

  const handleClosePaperTab = useCallback(
    (tabKey: string, e?: React.MouseEvent) => {
      e?.stopPropagation()
      setOpenTabs((prev) => {
        const idx = prev.findIndex((t) => t.tabKey === tabKey)
        if (idx < 0) return prev
        const next = prev.filter((t) => t.tabKey !== tabKey)
        if (tabKey === activeTabKey) {
          const fallback = next[Math.min(idx, next.length - 1)] || null
          if (fallback) {
            setTimeout(() => {
              openPaperGroup(
                fallback.title,
                fallback.docs,
                fallback.zoteroItemId,
                fallback.activeDocId || undefined
              )
            }, 0)
          } else {
            setActiveTabKey(null)
            setSelectedItemId(null)
            setPaperTitle('')
            setDocs([])
            setActiveDocId(null)
            setActivePdfDoc(null)
            setActivePdfDocKey(undefined)
            setMessages([])
            chatLoadedKeyRef.current = ''
          }
        }
        return next
      })
    },
    [activeTabKey, openPaperGroup]
  )

  const handleTabMouseDown = useCallback(
    (tabKey: string, e: React.MouseEvent<HTMLDivElement>) => {
      if (e.button === 1) {
        e.preventDefault()
        handleClosePaperTab(tabKey)
        return
      }
      if (e.button !== 0) return
      if ((e.target as HTMLElement).closest('.opt-close')) return

      const startX = e.clientX
      let anchorX = startX
      let dragging = false

      const onMouseMove = (ev: MouseEvent) => {
        if (!dragging) {
          if (Math.abs(ev.clientX - startX) < 5) return
          dragging = true
          suppressTabClickRef.current = true
          setDraggingTabKey(tabKey)
        }

        const bar = tabBarRef.current
        if (bar) {
          const barRect = bar.getBoundingClientRect()
          if (ev.clientX < barRect.left + 24) {
            bar.scrollLeft -= 10
          } else if (ev.clientX > barRect.right - 24) {
            bar.scrollLeft += 10
          }

          const tabEls = Array.from(bar.querySelectorAll<HTMLElement>('.open-paper-tab[data-tab-key]'))
          const curIdx = tabEls.findIndex((el) => el.dataset.tabKey === tabKey)
          if (curIdx >= 0) {
            let targetIdx = curIdx
            for (let i = 0; i < tabEls.length; i++) {
              if (i === curIdx) continue
              const rect = tabEls[i].getBoundingClientRect()
              if (i > curIdx && ev.clientX > rect.left + rect.width * 0.45) {
                targetIdx = i
              } else if (i < curIdx && ev.clientX < rect.right - rect.width * 0.45) {
                targetIdx = i
                break
              }
            }
            if (targetIdx !== curIdx) {
              const targetKey = tabEls[targetIdx].dataset.tabKey
              if (targetKey) {
                setOpenTabs((prev) => {
                  const from = prev.findIndex((t) => t.tabKey === tabKey)
                  const to = prev.findIndex((t) => t.tabKey === targetKey)
                  if (from < 0 || to < 0 || from === to) return prev
                  const next = [...prev]
                  const [moved] = next.splice(from, 1)
                  next.splice(to, 0, moved)
                  return next
                })
                anchorX = ev.clientX
              }
            }
          }
        }

        setDragOffsetX(Math.max(-90, Math.min(90, ev.clientX - anchorX)))
      }

      const onMouseUp = () => {
        window.removeEventListener('mousemove', onMouseMove)
        window.removeEventListener('mouseup', onMouseUp)
        if (dragging) {
          setDraggingTabKey(null)
          setDragOffsetX(0)
          window.setTimeout(() => {
            suppressTabClickRef.current = false
          }, 0)
        }
      }

      window.addEventListener('mousemove', onMouseMove)
      window.addEventListener('mouseup', onMouseUp)
    },
    [handleClosePaperTab]
  )

  const handleSelectZoteroPaper = (item: ZoteroPaperItem, preferredDocId?: string) => {
    // 正在多篇联合研读时点选某篇文献：仅临时切到该文献 PDF 查阅，完整保留多篇会话与对比结果，随时一键切回
    if (multiPaperViewOpen) {
      setMultiPaperViewOpen(false)
    }
    // 同一条目下的 原文 / 双语 / SI 各自作为独立标签在上方同时展开，且保留同一篇的 AI 对话
    openPaperGroup(item.title, item.docs, item.itemId, preferredDocId)
  }

  const handleOpenLocalPdf = async () => {
    const paths = await window.paperApi.openPdfDialog(false)
    if (paths.length === 0) return
    const p = paths[0]
    const name = getBaseName(p).replace(/\.pdf$/i, '')
    const mainDoc: PaperDoc = {
      id: `local-${Date.now()}`,
      label: '原文',
      title: getBaseName(p),
      filePath: p,
      role: 'main',
      includeInContext: true,
      exists: true
    }
    openPaperGroup(name, [mainDoc], null)
  }

  const appendSiPaths = useCallback(
    (filePaths: string[]) => {
      if (filePaths.length === 0) return
      setDocs((prevDocs) => {
        // 如果当前还没打开任何文献，第一份作为原文，其余作为 SI
        if (prevDocs.length === 0) {
          const [first, ...rest] = filePaths
          const created: PaperDoc[] = [
            {
              id: `local-main-${Date.now()}`,
              label: '原文',
              title: getBaseName(first),
              filePath: first,
              role: 'main',
              includeInContext: true,
              exists: true
            },
            ...rest.map((fp, idx) => ({
              id: `local-si-${Date.now()}-${idx}`,
              label: idx === 0 ? 'SI' : `SI-${idx + 1}`,
              title: getBaseName(fp),
              filePath: fp,
              role: 'si' as const,
              includeInContext: true,
              exists: true
            }))
          ]
          setPaperTitle(getBaseName(first).replace(/\.pdf$/i, ''))
          setActiveDocId(created[0].id)
          created.forEach((d) => void ensureDocExtracted(d))
          return created
        }

        const existingSiCount = prevDocs.filter((d) => d.role === 'si').length
        const added: PaperDoc[] = filePaths
          .filter((fp) => !prevDocs.some((d) => d.filePath === fp))
          .map((fp, idx) => {
            const num = existingSiCount + idx + 1
            return {
              id: `si-${Date.now()}-${idx}`,
              label: num === 1 ? 'SI' : `SI-${num}`,
              title: getBaseName(fp),
              filePath: fp,
              role: 'si' as const,
              includeInContext: true,
              exists: true
            }
          })

        added.forEach((d) => void ensureDocExtracted(d))
        return [...prevDocs, ...added]
      })
    },
    [ensureDocExtracted]
  )

  const handleAttachSiFiles = async () => {
    const paths = await window.paperApi.openPdfDialog(true)
    appendSiPaths(paths)
  }

  // 右键顶部文档 Tab 手动切换角色（原文 -> SI -> 双语 -> 附件）作为最终人工兜底
  const handleCycleDocRole = (docId: string, e: React.MouseEvent) => {
    e.preventDefault()
    const order: Array<{ role: PaperDoc['role']; baseLabel: string; ctx: boolean }> = [
      { role: 'main', baseLabel: '原文', ctx: true },
      { role: 'si', baseLabel: 'SI', ctx: true },
      { role: 'translation', baseLabel: '双语', ctx: false },
      { role: 'other', baseLabel: '附件', ctx: false }
    ]

    setDocs((prev) => {
      const target = prev.find((d) => d.id === docId)
      if (!target) return prev
      const curIdx = order.findIndex((o) => o.role === target.role && !target.label.startsWith('重复副本'))
      const nextSpec = order[(curIdx + 1) % order.length]
      const updated = prev.map((d) => {
        if (d.id !== docId) return d
        const nextDoc: PaperDoc = {
          ...d,
          role: nextSpec.role,
          label: nextSpec.baseLabel,
          includeInContext: nextSpec.ctx
        }
        if (nextSpec.ctx && !pagesByDocId[d.id]) {
          void ensureDocExtracted(nextDoc)
        }
        return nextDoc
      })
      if (selectedItemId !== null) {
        setLibrary((prevLib) =>
          prevLib
            ? {
                ...prevLib,
                items: prevLib.items.map((it) =>
                  it.itemId === selectedItemId ? { ...it, docs: updated } : it
                )
              }
            : prevLib
        )
      }
      return updated
    })
  }

  const handleToggleDocContext = (docId: string) => {
    setDocs((prev) =>
      prev.map((d) => {
        if (d.id !== docId) return d
        const nextInclude = !d.includeInContext
        if (nextInclude && !pagesByDocId[d.id]) {
          void ensureDocExtracted(d)
        }
        return { ...d, includeInContext: nextInclude }
      })
    )
  }

  // 触发划词翻译
  const triggerTranslate = useCallback(
    (overrideText?: string) => {
      const txt = (overrideText ?? sourceText).trim()
      if (!txt) return
      if (translateReqIdRef.current) {
        void window.paperApi.abortStream(translateReqIdRef.current)
      }
      const reqId = `tr-${Date.now()}`
      translateReqIdRef.current = reqId
      setTranslatedText('')
      setGlossaryHits([])
      setTranslateError(null)
      setTranslating(true)

      void window.paperApi.translate({
        requestId: reqId,
        text: txt,
        contextTitle: paperTitle
      })
    },
    [sourceText, paperTitle]
  )

  const handlePdfTextSelected = useCallback(
    (cleanedText: string, page: number) => {
      const loc = `${activeDoc?.label || '原文'} P.${page}`
      setSourceText(cleanedText)
      setSourceLocation(loc)
      setLastSelectedPage(page)
      if (settings.autoTranslateOnSelect) {
        triggerTranslate(cleanedText)
      }
    },
    [activeDoc, settings.autoTranslateOnSelect, triggerTranslate]
  )

  const addQuoteAndFocusSidebar = useCallback(
    (text: string, page: number) => {
      const trimmed = text.trim()
      if (!trimmed) return
      const docLabel = activeDoc?.label || '原文'
      setRightOpen(true)
      setPendingQuotes((prev) => {
        if (prev.some((q) => q.text === trimmed && q.page === page && q.docLabel === docLabel)) {
          return prev
        }
        return [
          ...prev,
          {
            id: `qt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            text: trimmed,
            docLabel,
            page
          }
        ]
      })
      setTimeout(() => {
        rightPanelRef.current?.focusAskInput()
      }, 30)
    },
    [activeDoc]
  )

  // 快捷键：Ctrl+Q 引用划选，Ctrl+B 显隐左边栏，Ctrl+\ 显隐右边栏
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F1') {
        e.preventDefault()
        setHelpOpen((v) => !v)
        return
      }
      if (!e.ctrlKey && !e.metaKey) return
      const key = e.key.toLowerCase()
      if (key === 'q') {
        if (sourceText.trim()) {
          e.preventDefault()
          addQuoteAndFocusSidebar(sourceText, lastSelectedPage)
        }
      } else if (key === 'b') {
        e.preventDefault()
        setSidebarOpen((v) => !v)
      } else if (e.key === '\\') {
        e.preventDefault()
        setRightOpen((v) => !v)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [sourceText, lastSelectedPage, addQuoteAndFocusSidebar])

  const handleStopTranslate = () => {
    if (translateReqIdRef.current) {
      void window.paperApi.abortStream(translateReqIdRef.current)
      setTranslating(false)
    }
  }

  // 加载当前文档的本地批注（高亮 + 画笔 + 文字笔记，仅存 userData/annotations.json，不修改原 PDF）
  useEffect(() => {
    undoStackRef.current = []
    redoStackRef.current = []
    setCanUndo(false)
    setCanRedo(false)
    setHasUnsavedChanges(false)
    if (!activeDoc?.filePath) {
      setDocAnnotations({ highlights: [], strokes: [], notes: [], docNote: '' })
      return
    }
    let cancelled = false
    void window.paperApi.getAnnotations(activeDoc.filePath).then((data) => {
      if (!cancelled) setDocAnnotations(data)
    })
    return () => {
      cancelled = true
    }
  }, [activeDoc?.filePath])

  const commitAnnotations = useCallback(
    (updater: (prev: PdfDocAnnotations) => PdfDocAnnotations, recordHistory = true) => {
      if (!activeDoc?.filePath) return
      const filePath = activeDoc.filePath
      setDocAnnotations((prev) => {
        const next = updater(prev)
        if (recordHistory) {
          undoStackRef.current.push(prev)
          if (undoStackRef.current.length > 60) undoStackRef.current.shift()
          redoStackRef.current = []
          setCanUndo(true)
          setCanRedo(false)
          setHasUnsavedChanges(true)
        }
        void window.paperApi.saveAnnotations(filePath, next)
        return next
      })
    },
    [activeDoc?.filePath]
  )

  const handleUndoAnnotations = useCallback(() => {
    if (!activeDoc?.filePath || undoStackRef.current.length === 0) return
    const filePath = activeDoc.filePath
    const prevSnapshot = undoStackRef.current.pop()!
    setDocAnnotations((cur) => {
      redoStackRef.current.push(cur)
      setCanUndo(undoStackRef.current.length > 0)
      setCanRedo(true)
      setHasUnsavedChanges(true)
      void window.paperApi.saveAnnotations(filePath, prevSnapshot)
      return prevSnapshot
    })
  }, [activeDoc?.filePath])

  const handleRedoAnnotations = useCallback(() => {
    if (!activeDoc?.filePath || redoStackRef.current.length === 0) return
    const filePath = activeDoc.filePath
    const nextSnapshot = redoStackRef.current.pop()!
    setDocAnnotations((cur) => {
      undoStackRef.current.push(cur)
      setCanUndo(true)
      setCanRedo(redoStackRef.current.length > 0)
      setHasUnsavedChanges(true)
      void window.paperApi.saveAnnotations(filePath, nextSnapshot)
      return nextSnapshot
    })
  }, [activeDoc?.filePath])

  // Word 式全局快捷键：Ctrl+Z 撤销，Ctrl+Y / Ctrl+Shift+Z 重做（步进）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      const k = e.key.toLowerCase()
      if (k === 'z' && !e.shiftKey) {
        if (undoStackRef.current.length > 0) {
          e.preventDefault()
          handleUndoAnnotations()
        }
      } else if (k === 'y' || (k === 'z' && e.shiftKey)) {
        if (redoStackRef.current.length > 0) {
          e.preventDefault()
          handleRedoAnnotations()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleUndoAnnotations, handleRedoAnnotations])

  const handleAddHighlight = useCallback(
    (item: PdfHighlightItem) => {
      commitAnnotations((prev) => ({
        ...prev,
        highlights: [...prev.highlights, item]
      }))
    },
    [commitAnnotations]
  )

  const handleDeleteHighlight = useCallback(
    (hlId: string) => {
      commitAnnotations((prev) => ({
        ...prev,
        highlights: prev.highlights.filter((h) => h.id !== hlId)
      }))
    },
    [commitAnnotations]
  )

  const buildNotesMarkdown = useCallback(() => {
    const nowStr = new Date().toLocaleString('zh-CN', { hour12: false })
    const lines: string[] = [
      `# ${paperTitle || activeDoc?.title || '未命名文献'} — 高亮与笔记`,
      '',
      `- **导出时间**：${nowStr}`,
      `- **来源文档**：${activeDoc?.title || '无'}`,
      '',
      '---',
      ''
    ]
    const wholeNote = (docAnnotations.docNote || '').trim()
    if (wholeNote) {
      lines.push('## 整篇文献笔记', '', wholeNote, '', '---', '')
    }
    if (docAnnotations.highlights.length > 0) {
      lines.push('## 荧光笔高亮摘录', '')
      const sortedHl = [...docAnnotations.highlights].sort(
        (a, b) => a.page - b.page || a.createdAt - b.createdAt
      )
      for (const h of sortedHl) {
        lines.push(`- **[${h.docLabel} P.${h.page}]** ${h.text}`)
      }
      lines.push('', '---', '')
    }
    const validNotes = docAnnotations.notes.filter((n) => n.text.trim())
    if (validNotes.length > 0) {
      lines.push('## 页面可折叠便签笔记', '')
      const sortedN = [...validNotes].sort((a, b) => a.page - b.page || a.createdAt - b.createdAt)
      for (const n of sortedN) {
        lines.push(`- **[P.${n.page}]** ${n.text.trim().replace(/\n+/g, ' / ')}`)
      }
      lines.push('')
    }
    if (!wholeNote && docAnnotations.highlights.length === 0 && validNotes.length === 0) {
      lines.push('（当前暂无整篇笔记、高亮摘录或页内便签）')
    }
    return lines.join('\n')
  }, [paperTitle, activeDoc?.title, docAnnotations])

  const buildQaMarkdown = useCallback(() => {
    const nowStr = new Date().toLocaleString('zh-CN', { hour12: false })
    const docList = docs
      .filter((d) => d.includeInContext && d.exists)
      .map((d) => `${d.label}（${d.title}）`)
      .join('、')
    const lines: string[] = [
      `# ${paperTitle || activeDoc?.title || '未命名文献'} — AI 问答精读纪要`,
      '',
      `- **导出时间**：${nowStr}`,
      `- **关联文档**：${docList || '无'}`,
      '',
      '---',
      ''
    ]
    let round = 0
    for (const m of messages) {
      if (m.role === 'user') {
        round += 1
        lines.push(`## Q${round}：${m.content}`)
        if (m.quotes && m.quotes.length > 0) {
          lines.push('')
          m.quotes.forEach((qt, idx) => {
            lines.push(`> **引用 ${idx + 1} [${qt.docLabel} P.${qt.page}]** ${qt.text}`)
          })
        }
        lines.push('')
      } else {
        if (m.modelLabel || m.contextSummary) {
          lines.push(`*${[m.modelLabel, m.contextSummary].filter(Boolean).join(' · ')}*`, '')
        }
        lines.push(m.content || '（空）', '', '---', '')
      }
    }
    if (messages.length === 0) {
      lines.push('（当前暂无 AI 问答记录）')
    }
    return lines.join('\n')
  }, [paperTitle, activeDoc?.title, docs, messages])

  const handleConfirmSaveBundle = useCallback(
    async (mode: 'save' | 'saveAs' | 'share', options: SaveBundleOptions) => {
      if (!activeDoc?.filePath || savingBundle) return
      setSavingBundle(true)
      try {
        const res = await window.paperApi.saveBundle(mode, {
          sourcePdfPath: activeDoc.filePath,
          defaultTitle: paperTitle || activeDoc.title,
          annotations: docAnnotations,
          options,
          notesMarkdown: buildNotesMarkdown(),
          qaMarkdown: buildQaMarkdown()
        })
        if (res && res.savedPaths.length > 0) {
          // 若在原目录生成了新的「原名-批注.pdf」，自动挂到当前文献标签与 Zotero 条目下
          if (mode === 'save' && res.annotatedPdfPath) {
            const savedLower = res.annotatedPdfPath.toLowerCase()
            setDocs((prev) => {
              if (prev.some((d) => d.filePath.toLowerCase() === savedLower)) return prev
              const nextDoc: PaperDoc = {
                id: `annot-live-${Date.now()}`,
                label: '批注',
                title: getBaseName(res.annotatedPdfPath!),
                filePath: res.annotatedPdfPath!,
                role: 'other',
                includeInContext: false,
                exists: true
              }
              const updated = [...prev, nextDoc]
              if (selectedItemId !== null) {
                setLibrary((prevLib) =>
                  prevLib
                    ? {
                        ...prevLib,
                        items: prevLib.items.map((it) =>
                          it.itemId === selectedItemId ? { ...it, docs: updated } : it
                        )
                      }
                    : prevLib
                )
              }
              return updated
            })
          }
          const names = res.savedPaths.map((p) => getBaseName(p)).join('、')
          if (mode !== 'share') setHasUnsavedChanges(false)
          showGlobalToast(
            mode === 'share'
              ? `已生成分享包 ${names}，已在文件夹中定位，可直接发送或分享给他人`
              : `已保存 ${res.savedPaths.length} 项：${names}`
          )
          setSaveModalMode(null)
        }
      } catch (err) {
        showGlobalToast(`保存失败：${err instanceof Error ? err.message : String(err)}`)
      } finally {
        setSavingBundle(false)
      }
    },
    [
      activeDoc?.filePath,
      activeDoc?.title,
      paperTitle,
      docAnnotations,
      savingBundle,
      buildNotesMarkdown,
      buildQaMarkdown,
      selectedItemId,
      showGlobalToast
    ]
  )

  // 发起主文 + SI 单篇联合问答
  const handleAskQuestion = async (question: string, overrideImageDataUrl?: string) => {
    if (askReqIdRef.current && asking) {
      await window.paperApi.abortStream(askReqIdRef.current)
    }

    // 确保所有勾选纳入上下文的文档都已经完成文本提取
    const activeContextDocs = docs.filter((d) => d.includeInContext && d.exists)
    const collectedPages: DocPageText[] = []
    for (const d of activeContextDocs) {
      let docPages = pagesByDocId[d.id]
      if (!docPages) {
        try {
          let proxy = pdfProxyCacheRef.current.get(d.id)
          if (!proxy) {
            proxy = await loadPdfDocumentFromPath(d.filePath)
            pdfProxyCacheRef.current.set(d.id, proxy)
          }
          docPages = await extractPdfPagesText(proxy, d.id, d.label, d.role)
          setPagesByDocId((prev) => ({ ...prev, [d.id]: docPages! }))
        } catch {
          docPages = []
        }
      }
      // 同步最新的文档标签
      collectedPages.push(...docPages.map((p) => ({ ...p, docLabel: d.label })))
    }

    const reqId = `ask-${Date.now()}`
    askReqIdRef.current = reqId

    const activeProf = (settings.aiProfiles || []).find(
      (p) => p.id === settings.activeAiProfileId
    )
    const modelDisplayName = activeProf?.name || settings.aiModel

    const quotesToSend = [...pendingQuotes]
    const imgToSend = overrideImageDataUrl ?? pendingImage

    const defaultPrompt = imgToSend
      ? '请结合全文与 SI 解读这张框选截图中的核心信息与物理化学意义'
      : '请结合全文与 SI 深入解读上述引用段落的学术含义、实验目的与论证逻辑'

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: question || defaultPrompt,
      quotes: quotesToSend.length > 0 ? quotesToSend : undefined,
      imageDataUrl: imgToSend || undefined
    }
    const assistantMsg: ChatMessage = {
      id: reqId,
      role: 'assistant',
      content: '',
      modelLabel: modelDisplayName
    }

    const historyForApi = messages
      .filter((m) => !m.error && m.content.trim())
      .map((m) => ({ role: m.role, content: m.content }))

    setMessages((prev) => [...prev, userMsg, assistantMsg])
    setPendingQuotes([])
    setPendingImage(null)
    setAsking(true)
    setHasUnsavedChanges(true)

    void window.paperApi.askPaper({
      requestId: reqId,
      question: userMsg.content,
      paperTitle,
      history: historyForApi,
      pages: collectedPages,
      activeDocLabel: activeDoc?.label,
      activePage,
      quotes: quotesToSend.length > 0 ? quotesToSend : undefined,
      imageDataUrl: imgToSend || undefined
    })
  }

  const handleAskLatexFromImage = (imgDataUrl: string, page: number) => {
    setRightOpen(true)
    setActivePage(page)
    void handleAskQuestion(
      '请精准识别这张截图中的数学/物理/化学公式，仅输出：\n1. 公式渲染预览（使用 `$$...$$`）\n2. 可直接复制的纯净 LaTeX 源码（放在 ```latex 代码块中）。\n不要额外寒暄或解释。',
      imgDataUrl
    )
  }

  const handleStopAsk = () => {
    if (askReqIdRef.current) {
      void window.paperApi.abortStream(askReqIdRef.current)
    }
    if (multiAskReqIdRef.current) {
      void window.paperApi.abortStream(multiAskReqIdRef.current)
    }
    setAsking(false)
  }

  // 多篇联合研读自由追问（独立消息流，与单篇阅读互不覆盖）
  const handleAskMultiPaper = useCallback(
    async (question: string) => {
      if (!question.trim()) return
      if (!multiPaperContext) {
        showGlobalToast('请先在左侧文献库勾选至少 2 篇文献')
        return
      }
      if (multiAskReqIdRef.current && asking) {
        await window.paperApi.abortStream(multiAskReqIdRef.current)
      }
      const reqId = `mp-ask-${Date.now()}`
      multiAskReqIdRef.current = reqId
      const activeProf = (settings.aiProfiles || []).find(
        (p) => p.id === settings.activeAiProfileId
      )
      const modelDisplayName = activeProf?.name || settings.aiModel

      const userMsg: ChatMessage = {
        id: `mpu-${Date.now()}`,
        role: 'user',
        content: question.trim()
      }
      const assistantMsg: ChatMessage = {
        id: reqId,
        role: 'assistant',
        content: '',
        modelLabel: modelDisplayName
      }
      const historyForApi = multiPaperMessages
        .filter((m) => !m.error && m.content.trim())
        .map((m) => ({ role: m.role, content: m.content }))

      setMultiPaperMessages((prev) => [...prev, userMsg, assistantMsg])
      setAsking(true)

      void window.paperApi.askPaper({
        requestId: reqId,
        question: userMsg.content,
        paperTitle: `多篇联合研读（${multiPaperContext.titles.length} 篇）`,
        history: historyForApi,
        pages: multiPaperContext.pages
      })
    },
    [
      multiPaperContext,
      multiPaperMessages,
      asking,
      settings.aiModel,
      settings.aiProfiles,
      settings.activeAiProfileId,
      showGlobalToast
    ]
  )

  // 多篇文献联合研读：勾选满 2 篇自动静默实时同步进右下角多篇问答，增删即刻生效
  const handleComparePapers = useCallback(
    async (items: ZoteroPaperItem[]) => {
      if (items.length < 2) return
      setComparingPapers(true)
      try {
        const collectedPages: DocPageText[] = []
        const paperSummaries: string[] = []
        const titles: Array<{ itemId: number; tag: string; title: string; year: string }> = []

        for (let i = 0; i < items.length; i++) {
          const it = items[i]
          const mainDoc =
            it.docs.find((d) => d.role === 'main' && d.exists) ||
            it.docs.find((d) => d.exists)
          const shortTag = `文献${i + 1}`
          titles.push({ itemId: it.itemId, tag: shortTag, title: it.title, year: it.year || '' })
          paperSummaries.push(
            `- **${shortTag}**：${it.title}${it.year ? ` (${it.year})` : ''}${it.creators ? ` — ${it.creators}` : ''}`
          )
          if (!mainDoc) continue
          try {
            let proxy = pdfProxyCacheRef.current.get(mainDoc.id)
            if (!proxy) {
              proxy = await loadPdfDocumentFromPath(mainDoc.filePath)
              pdfProxyCacheRef.current.set(mainDoc.id, proxy)
            }
            const allPages = await extractPdfPagesText(proxy, mainDoc.id, shortTag, 'main')
            // 2~5 篇取前 3 页 + 尾页（每页 3600 字）；6~10 篇取前 2 页 + 尾页（每页 3000 字），确保 10 篇也能完整装入上下文
            const isLargeBatch = items.length > 5
            const perPageCap = isLargeBatch ? 3000 : 3600
            const picked = isLargeBatch
              ? allPages.length <= 3
                ? allPages
                : [...allPages.slice(0, 2), allPages[allPages.length - 1]]
              : allPages.length <= 4
                ? allPages
                : [...allPages.slice(0, 3), allPages[allPages.length - 1]]
            collectedPages.push(
              ...picked.map((p) => ({
                ...p,
                docLabel: shortTag,
                text: p.text.slice(0, perPageCap)
              }))
            )
          } catch {
            // ignore broken pdf
          }
        }

        if (collectedPages.length === 0) {
          showGlobalToast('未能提取所选文献的 PDF 文本，请确认文件存在')
          return
        }

        const nextCtx = {
          itemIds: items.map((it) => it.itemId),
          titles,
          summariesText: paperSummaries.join('\n'),
          pages: collectedPages
        }
        setMultiPaperContext(nextCtx)
        setRightOpen(true)
      } finally {
        setComparingPapers(false)
      }
    },
    [showGlobalToast]
  )

  // 点击 [原文 P.3] / [主文 P.3] / [SI P.12] 溯源跳转
  const handleJumpToCitation = (targetLabel: string, page: number) => {
    if (docs.length === 0) return
    const norm = targetLabel.trim().toLowerCase()
    let targetDoc =
      docs.find((d) => d.label.toLowerCase() === norm) ||
      docs.find((d) => norm.includes('si') && d.role === 'si') ||
      docs.find(
        (d) => (norm.includes('原') || norm.includes('主') || norm.includes('main')) && d.role === 'main'
      ) ||
      docs.find((d) => norm.includes('双语') && d.role === 'translation') ||
      docs.find((d) => norm.includes('附件') && d.role === 'other') ||
      activeDoc ||
      docs[0]

    if (!targetDoc) return

    if (targetDoc.id === activeDocId) {
      viewerRef.current?.scrollToPage(page)
    } else {
      pendingJumpPageRef.current = page
      setActiveDocId(targetDoc.id)
    }
  }

  // 左侧栏左右自由拖拽拉伸（拖到极窄 < 120px 自动收起隐藏）
  const handleLeftResize = (e: React.MouseEvent, fromCollapsedEdge = false) => {
    e.preventDefault()
    const startX = e.clientX
    const startW = fromCollapsedEdge ? 0 : leftWidth
    let moved = false
    setResizingSide('left')

    const onMove = (ev: MouseEvent) => {
      const delta = ev.clientX - startX
      if (Math.abs(delta) > 3) moved = true
      const raw = startW + delta
      if (raw < 120) {
        setSidebarOpen(false)
      } else {
        setSidebarOpen(true)
        setLeftWidth(Math.max(200, Math.min(560, raw)))
      }
    }
    const onUp = () => {
      setResizingSide(null)
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      if (fromCollapsedEdge && !moved) {
        setSidebarOpen(true)
      }
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  // 右侧栏左右自由拖拽拉伸（拖到极窄 < 170px 自动收起隐藏）
  const handleRightResize = (e: React.MouseEvent, fromCollapsedEdge = false) => {
    e.preventDefault()
    const startX = e.clientX
    const startW = fromCollapsedEdge ? 0 : rightWidth
    let moved = false
    setResizingSide('right')

    const onMove = (ev: MouseEvent) => {
      const delta = startX - ev.clientX
      if (Math.abs(delta) > 3) moved = true
      const raw = startW + delta
      if (raw < 170) {
        setRightOpen(false)
      } else {
        setRightOpen(true)
        setRightWidth(Math.max(300, Math.min(760, raw)))
      }
    }
    const onUp = () => {
      setResizingSide(null)
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      if (fromCollapsedEdge && !moved) {
        setRightOpen(true)
      }
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  // 支持直接拖入 PDF（自动识别含 SI 字样的文件挂载为 SI，否则打开为主文）
  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setDragOver(false)
    const files = Array.from(e.dataTransfer.files).filter((f) =>
      f.name.toLowerCase().endsWith('.pdf')
    )
    if (files.length === 0) return
    const paths = files.map((f) => window.paperApi.getPathForFile(f)).filter(Boolean)
    if (paths.length === 0) return

    // 如果当前已打开主文且拖入单文件名字像 SI，直接挂载为 SI
    if (
      docs.length > 0 &&
      paths.length === 1 &&
      /(^|[\s_\-.])(si|supp|supporting|supplementary|esm)|^mmc\d+|补充/i.test(getBaseName(paths[0]))
    ) {
      appendSiPaths(paths)
      return
    }

    const [mainPath, ...restPaths] = paths
    const group: PaperDoc[] = [
      {
        id: `drop-main-${Date.now()}`,
        label: '原文',
        title: getBaseName(mainPath),
        filePath: mainPath,
        role: 'main',
        includeInContext: true,
        exists: true
      },
      ...restPaths.map((fp, i) => ({
        id: `drop-si-${Date.now()}-${i}`,
        label: i === 0 ? 'SI' : `SI-${i + 1}`,
        title: getBaseName(fp),
        filePath: fp,
        role: 'si' as const,
        includeInContext: true,
        exists: true
      }))
    ]
    openPaperGroup(getBaseName(mainPath).replace(/\.pdf$/i, ''), group, null)
  }

  const extractedPageCountByDoc = useMemo(() => {
    const out: Record<string, number> = {}
    for (const [k, arr] of Object.entries(pagesByDocId)) {
      out[k] = arr.length
    }
    return out
  }, [pagesByDocId])

  return (
    <div
      className={`app-shell theme-${appTheme} ${dragOver ? 'drag-over' : ''} ${resizingSide ? 'is-resizing' : ''}`}
      onDragOver={(e) => {
        e.preventDefault()
        setDragOver(true)
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={handleDrop}
    >
      {/* 顶部应用工作条 */}
      <header className="top-navbar">
        <div className="nav-left">
          <button
            className={`icon-btn ${sidebarOpen ? 'panel-toggle-on' : ''}`}
            onClick={() => setSidebarOpen((v) => !v)}
            title={sidebarOpen ? '隐藏左侧文献栏 (Ctrl + B)' : '展开左侧文献栏 (Ctrl + B)'}
          >
            {sidebarOpen ? <PanelLeftClose size={17} /> : <PanelLeftOpen size={17} />}
          </button>

          <div className="brand-title">
            <img src={appIconUrl} alt="纸鹤研读" className="brand-logo-img" />
            <span>纸鹤研读</span>
          </div>

          <div className="nav-save-group">
            <button
              type="button"
              className={`nav-save-btn ${hasUnsavedChanges ? 'primary' : ''}`}
              disabled={!activeDoc}
              onClick={() => setSaveModalMode('save')}
              title="保存批注/笔记/问答到 Zotero 原条目目录，或在弹窗内切换「另存为」(Ctrl + S / Ctrl + Shift + S)"
            >
              <Save size={13} />
              <span>保存 / 导出</span>
            </button>
          </div>

          {docs.length > 0 && (
            <div className="doc-tabs">
              {docs.map((doc) => (
                <button
                  key={doc.id}
                  className={`doc-tab ${doc.id === activeDocId ? 'active' : ''} role-${doc.role}`}
                  onClick={() => openPaperGroup(paperTitle, docs, selectedItemId, doc.id)}
                  onContextMenu={(e) => handleCycleDocRole(doc.id, e)}
                  title={`${doc.filePath}\n（右键点击可手动切换角色：原文 / SI / 双语 / 附件）`}
                >
                  <span className="tab-role-dot" />
                  <span>{doc.label}</span>
                </button>
              ))}
              <button
                className="doc-tab add-si-tab"
                onClick={handleAttachSiFiles}
                title="为当前文献关联补充材料 (SI) PDF"
              >
                <Plus size={13} />
                <span>SI</span>
              </button>
            </div>
          )}
        </div>

        <div className="nav-center" title={paperTitle}>
          {multiPaperContext ? (
            <button
              type="button"
              className={`nav-return-multi-btn ${multiPaperViewOpen ? 'is-wide' : ''}`}
              onClick={() => setMultiPaperViewOpen((v) => !v)}
              title={
                multiPaperViewOpen
                  ? '切回单篇 PDF 阅读（右侧仍保持多篇问答）'
                  : '将多篇问答展开到中间宽屏查看大表格与综述'
              }
            >
              {multiPaperViewOpen
                ? `切回单篇阅读（多篇 ${multiPaperContext.titles.length} 篇）`
                : `宽屏看多篇（${multiPaperContext.titles.length} 篇）`}
            </button>
          ) : (
            <div className="nav-paper-title-bar">
              <span className="nav-paper-title-text">{paperTitle || '未选择文献'}</span>
              {activePaperItem && (
                <button
                  type="button"
                  className={`nav-paper-info-btn ${paperInfoOpen ? 'active' : ''}`}
                  onClick={() => setPaperInfoOpen((v) => !v)}
                  title="查看本文献的所属期刊、影响因子、作者、DOI 与摘要"
                >
                  <Info size={12} />
                  {typeof activePaperItem.impactFactor === 'number' && (
                    <span>
                      {activePaperItem.impactFactorApprox ? '~IF ' : 'IF '}
                      {activePaperItem.impactFactor.toFixed(1)}
                    </span>
                  )}
                </button>
              )}
            </div>
          )}
        </div>

        <div className="nav-right">
          <button
            type="button"
            className="settings-trigger-btn"
            onClick={cycleAppTheme}
            title={
              appTheme === 'light'
                ? '全局外观：日间白底（点击切换护眼米黄）'
                : appTheme === 'sepia'
                  ? '全局外观：护眼米黄（点击切换暗夜深色）'
                  : '全局外观：暗夜深色（点击切换日间白底）'
            }
          >
            {appTheme === 'light' ? (
              <Sun size={14} />
            ) : appTheme === 'sepia' ? (
              <Eye size={14} />
            ) : (
              <Moon size={14} />
            )}
            <span>{appTheme === 'light' ? '日间' : appTheme === 'sepia' ? '护眼' : '暗夜'}</span>
          </button>

          <button
            className="settings-trigger-btn"
            onClick={() => openSettingsTab('translate')}
            title="配置翻译模型、问答 API 与 Zotero 路径"
          >
            <Settings size={15} />
            <span>设置</span>
          </button>

          <button
            type="button"
            className={`icon-btn ${helpOpen ? 'panel-toggle-on' : ''}`}
            onClick={() => setHelpOpen(true)}
            title="快捷键、使用说明与分享 (F1)"
          >
            <HelpCircle size={16} />
          </button>

          <button
            className={`icon-btn ${rightOpen ? 'panel-toggle-on' : ''}`}
            onClick={() => setRightOpen((v) => !v)}
            title={rightOpen ? '隐藏右侧翻译与问答栏 (Ctrl + \\)' : '展开右侧翻译与问答栏 (Ctrl + \\)'}
          >
            {rightOpen ? <PanelRightClose size={17} /> : <PanelRightOpen size={17} />}
          </button>

          <div className="win-controls-divider" />

          <div className="win-controls">
            <button
              type="button"
              className="win-ctrl-btn"
              onClick={() => void window.paperApi.minimizeWindow()}
              title="最小化"
            >
              <Minus size={14} />
            </button>
            <button
              type="button"
              className="win-ctrl-btn"
              onClick={() => void window.paperApi.toggleMaximizeWindow()}
              title="最大化 / 还原"
            >
              <Square size={11} />
            </button>
            <button
              type="button"
              className="win-ctrl-btn close"
              onClick={() => void window.paperApi.closeWindow()}
              title="关闭"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      </header>

      {/* 主体三栏（左右边栏均支持自由拖拽拉伸、拖窄吸附隐藏、边缘一键拉出） */}
      <main className="workspace-body">
        <div
          className="left-panel-wrapper"
          style={{ width: leftWidth, display: sidebarOpen ? 'flex' : 'none' }}
        >
          <ZoteroSidebar
            width={leftWidth}
            library={library}
            loading={loadingZotero}
            selectedItemId={selectedItemId}
            activeDocId={activeDocId}
            recentPapers={recentPapers}
            onSelectRecentPaper={(entry) =>
              openPaperGroup(entry.title, entry.docs, entry.zoteroItemId, entry.activeDocId || undefined)
            }
            onRemoveRecentPaper={(key) => {
              setRecentPapers((prev) => {
                const next = prev.filter((r) => r.key !== key)
                try {
                  localStorage.setItem('papercrane.recentPapers.v1', JSON.stringify(next))
                } catch {
                  // ignore
                }
                return next
              })
            }}
            onClearRecentPapers={() => {
              setRecentPapers([])
              try {
                localStorage.removeItem('papercrane.recentPapers.v1')
              } catch {
                // ignore
              }
            }}
            onRefresh={() => refreshZotero(undefined, true)}
            onSelectPaper={handleSelectZoteroPaper}
            onOpenLocalPdf={handleOpenLocalPdf}
            onComparePapers={handleComparePapers}
            onEnterMultiPaper={() => {
              setMultiPaperMode(true)
              setMultiSelectedCount(0)
              setRightOpen(true)
            }}
            onClearMultiPaperContext={() => {
              setMultiPaperContext(null)
              setMultiPaperViewOpen(false)
            }}
            onMultiSelectionCountChange={setMultiSelectedCount}
            onExitMultiPaper={() => {
              setMultiPaperMode(false)
              setMultiSelectedCount(0)
              setMultiPaperContext(null)
              setMultiPaperViewOpen(false)
              setMultiPaperMessages([])
              showGlobalToast('已结束多篇模式，切回单篇问答')
            }}
            adjustMultiTrigger={adjustMultiTrigger}
            comparingPapers={comparingPapers}
            activeMultiPaperIds={multiPaperContext?.itemIds}
            onCollapse={() => setSidebarOpen(false)}
          />
        </div>

        {sidebarOpen ? (
          <div
            className={`vertical-resizer ${resizingSide === 'left' ? 'dragging' : ''}`}
            onMouseDown={(e) => handleLeftResize(e, false)}
            onDoubleClick={() => setLeftWidth(288)}
            title="左右拖拽调整文献栏宽度（继续往左拉可隐藏，双击重置默认宽度）"
          />
        ) : (
          <div
            className="edge-collapsed-strip left"
            onMouseDown={(e) => handleLeftResize(e, true)}
            title="点击或向右拖拽展开左侧文献栏 (Ctrl + B)"
          >
            <span className="edge-expand-pill">
              <PanelLeftOpen size={13} />
            </span>
          </div>
        )}

        <div className="center-stage-wrapper">
          {!multiPaperViewOpen && openTabs.length >= 2 && (
            <div className="open-papers-tabbar-wrap">
              <div
                ref={tabBarRef}
                className="open-papers-tabbar"
                onScroll={updateTabBarOverflow}
                onWheel={(e) => {
                  if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                    e.preventDefault()
                    e.currentTarget.scrollLeft += e.deltaY
                    updateTabBarOverflow()
                  }
                }}
              >
                {openTabs.map((tab) => {
                  const isActive = tab.tabKey === activeTabKey
                  const tabDoc =
                    tab.docs.find((d) => d.id === tab.activeDocId) || tab.docs[0] || null
                  const role = tabDoc?.role || 'main'
                  const roleLabel =
                    tabDoc?.label ||
                    (role === 'translation'
                      ? '双语'
                      : role === 'si'
                        ? 'SI'
                        : role === 'other'
                          ? '附件'
                          : '原文')
                  return (
                    <div
                      key={tab.tabKey}
                      data-tab-key={tab.tabKey}
                      className={`open-paper-tab role-${role} ${isActive ? 'active' : ''} ${draggingTabKey === tab.tabKey ? 'is-dragging' : ''}`}
                      style={
                        draggingTabKey === tab.tabKey
                          ? { transform: `translateX(${dragOffsetX}px)` }
                          : undefined
                      }
                      onClick={() => {
                        if (suppressTabClickRef.current) return
                        handleSwitchPaperTab(tab)
                      }}
                      onMouseDown={(e) => handleTabMouseDown(tab.tabKey, e)}
                      title={`[${roleLabel}] ${tab.title}\n（按住横向拖动可调序，中键关闭）`}
                    >
                      <span className={`opt-role-badge role-${role}`}>{roleLabel}</span>
                      <span className="opt-title">{tab.title}</span>
                      <button
                        type="button"
                        className="opt-close"
                        onClick={(e) => handleClosePaperTab(tab.tabKey, e)}
                        title="关闭此文献标签"
                      >
                        <X size={11} />
                      </button>
                    </div>
                  )
                })}
              </div>
              {(tabBarOverflow.canLeft || tabBarOverflow.canRight) && (
                <div className="open-papers-tabbar-nav">
                  <button
                    type="button"
                    className="tabbar-nav-btn"
                    disabled={!tabBarOverflow.canLeft}
                    onClick={() => {
                      tabBarRef.current?.scrollBy({ left: -200, behavior: 'smooth' })
                    }}
                    title="向左滚动标签栏（也可直接在标签栏上滚轮滑动）"
                  >
                    <ChevronLeft size={13} />
                  </button>
                  <button
                    type="button"
                    className="tabbar-nav-btn"
                    disabled={!tabBarOverflow.canRight}
                    onClick={() => {
                      tabBarRef.current?.scrollBy({ left: 200, behavior: 'smooth' })
                    }}
                    title="向右滚动标签栏（也可直接在标签栏上滚轮滑动）"
                  >
                    <ChevronRight size={13} />
                  </button>
                </div>
              )}
            </div>
          )}
          <div className="center-reader-column">
          {multiPaperContext && multiPaperViewOpen ? (
            <MultiPaperWorkspace
              titles={multiPaperContext.titles}
              settings={settings}
              messages={multiPaperMessages}
              asking={asking}
              onSelectAiProfile={(profileId) =>
                void handleUpdateSettings({ activeAiProfileId: profileId })
              }
              onRunCustomMultiPrompt={(item) =>
                void handleAskMultiPaper(
                  `${item.prompt}\n\n【纳入本次多篇分析的文献清单】\n${multiPaperContext.summariesText}`
                )
              }
              onOpenMultiPromptsSettings={() => openSettingsTab('multiPrompts')}
              onAskQuestion={handleAskMultiPaper}
              onStopAsk={handleStopAsk}
              onClearChat={() => setMultiPaperMessages([])}
              onRemovePaper={(removeId) => {
                setMultiPaperContext((prev) => {
                  if (!prev) return null
                  const removed = prev.titles.find((t) => t.itemId === removeId)
                  const remainTitles = prev.titles.filter((t) => t.itemId !== removeId)
                  if (remainTitles.length < 2) return null
                  const remainIds = prev.itemIds.filter((id) => id !== removeId)
                  const oldToNewTag = new Map<string, string>()
                  const renumberedTitles = remainTitles.map((t, idx) => {
                    const nextTag = `文献${idx + 1}`
                    oldToNewTag.set(t.tag, nextTag)
                    return { ...t, tag: nextTag }
                  })
                  const remainPages = prev.pages
                    .filter((p) => oldToNewTag.has(p.docLabel))
                    .map((p) => ({ ...p, docLabel: oldToNewTag.get(p.docLabel) || p.docLabel }))
                  const summariesText = renumberedTitles
                    .map((t) => `- **${t.tag}**：${t.title}${t.year ? ` (${t.year})` : ''}`)
                    .join('\n')
                  if (removed) {
                    showGlobalToast(`已移出「${removed.title.slice(0, 18)}…」，剩余 ${renumberedTitles.length} 篇`)
                  }
                  return {
                    itemIds: remainIds,
                    titles: renumberedTitles,
                    summariesText,
                    pages: remainPages
                  }
                })
              }}
              onAdjustPapers={() => {
                setSidebarOpen(true)
                setAdjustMultiTrigger((n) => n + 1)
              }}
              onExit={() => {
                setMultiPaperMode(false)
                setMultiSelectedCount(0)
                setMultiPaperContext(null)
                setMultiPaperViewOpen(false)
                setMultiPaperMessages([])
                showGlobalToast('已结束本次多篇联合研读')
              }}
              onUpdateNotice={showGlobalToast}
            />
          ) : (
            <>
              <div className="center-main-pane">
                {pdfLoadError ? (
                  <div className="pdf-error-banner">{pdfLoadError}</div>
                ) : (
                  <PdfViewer
                    ref={viewerRef}
                    pdfDoc={activePdfDoc}
                    docKey={activePdfDocKey}
                    docLabel={activeDoc?.label || '原文'}
                    pagesText={activeDoc ? pagesByDocId[activeDoc.id] : undefined}
                    annotations={docAnnotations}
                    onCommitAnnotations={commitAnnotations}
                    onRequestSave={() => setSaveModalMode('save')}
                    onRequestSaveAs={() => setSaveModalMode('saveAs')}
                    canUndo={canUndo}
                    canRedo={canRedo}
                    onUndo={handleUndoAnnotations}
                    onRedo={handleRedoAnnotations}
                    cleanLineBreaks={settings.cleanPdfLineBreaks}
                    onTextSelected={handlePdfTextSelected}
                    onQuoteSelection={addQuoteAndFocusSidebar}
                    onAddHighlight={handleAddHighlight}
                    onDeleteHighlight={handleDeleteHighlight}
                    onRegionCaptured={(img, p) => {
                      setRightOpen(true)
                      setPendingImage(img)
                      setPendingImagePage(p)
                      setActivePage(p)
                      setTimeout(() => rightPanelRef.current?.focusAskInput(), 30)
                    }}
                    onAskLatexFromImage={handleAskLatexFromImage}
                    onPageChange={setActivePage}
                    penPalette={settings.penPalette}
                    onOpenPenColorSettings={() => openSettingsTab('pen')}
                  />
                )}
              </div>
            </>
          )}
          </div>
        </div>

        {!multiPaperViewOpen &&
          (rightOpen ? (
            <div
              className={`vertical-resizer ${resizingSide === 'right' ? 'dragging' : ''}`}
              onMouseDown={(e) => handleRightResize(e, false)}
              onDoubleClick={() => setRightWidth(430)}
              title="左右拖拽调整翻译与问答栏宽度（继续往右拉可隐藏，双击重置默认宽度）"
            />
          ) : (
            <div
              className="edge-collapsed-strip right"
              onMouseDown={(e) => handleRightResize(e, true)}
              title="点击或向左拖拽展开右侧伴读栏 (Ctrl + \)"
            >
              <span className="edge-expand-pill">
                <PanelRightOpen size={13} />
              </span>
            </div>
          ))}

        {!multiPaperViewOpen && (
          <div
            className="right-panel-column"
            style={{ width: rightWidth, display: rightOpen ? 'flex' : 'none' }}
          >
            <RightAssistantPanel
              ref={rightPanelRef}
              paperTitle={paperTitle}
              settings={settings}
              onUpdateSettings={handleUpdateSettings}
              onOpenSettingsModal={() => openSettingsTab('ai')}
              onOpenTranslateSettings={() => openSettingsTab('translate')}
              onOpenPromptsSettings={() => openSettingsTab('prompts')}
              sourceText={sourceText}
              sourceLocation={sourceLocation}
              translatedText={translatedText}
              glossaryHits={glossaryHits}
              translating={translating}
              translateError={translateError}
              onChangeSourceText={setSourceText}
              onTriggerTranslate={triggerTranslate}
              onStopTranslate={handleStopTranslate}
              docs={docs}
              highlights={docAnnotations.highlights}
              notes={docAnnotations.notes}
              extractedPageCountByDoc={extractedPageCountByDoc}
              onToggleDocContext={handleToggleDocContext}
              onAttachSiFiles={handleAttachSiFiles}
              messages={isMultiPaperActive ? multiPaperMessages : messages}
              asking={asking}
              pendingQuotes={pendingQuotes}
              pendingImage={pendingImage}
              onAddSelectionAsQuote={() => addQuoteAndFocusSidebar(sourceText, lastSelectedPage)}
              onRemovePendingQuote={(qid) =>
                setPendingQuotes((prev) => prev.filter((q) => q.id !== qid))
              }
              onClearPendingQuotes={() => setPendingQuotes([])}
              onClearPendingImage={() => setPendingImage(null)}
              onPinPendingImage={() => {
                if (pendingImage) {
                  viewerRef.current?.pinExternalImage(pendingImage, pendingImagePage)
                }
              }}
              onConvertPendingImageToLatex={() => {
                if (pendingImage) {
                  handleAskLatexFromImage(pendingImage, pendingImagePage)
                }
              }}
              onAskQuestion={isMultiPaperActive ? handleAskMultiPaper : handleAskQuestion}
              onStopAsk={handleStopAsk}
              onClearChat={() => {
                if (isMultiPaperActive) {
                  setMultiPaperMessages([])
                } else {
                  setMessages([])
                  if (currentChatKey) {
                    void window.paperApi.saveChatHistory(currentChatKey, [])
                  }
                }
              }}
              onJumpToCitation={handleJumpToCitation}
              multiPaperActive={isMultiPaperActive}
              multiPaperSelectedCount={
                multiPaperContext ? multiPaperContext.titles.length : multiSelectedCount
              }
              multiPaperTitles={multiPaperContext?.titles}
              onMultiPaperQuickPrompt={
                isMultiPaperActive
                  ? (item) => {
                      if (!multiPaperContext) {
                        showGlobalToast('请先在左侧文献库勾选至少 2 篇文献')
                        return
                      }
                      void handleAskMultiPaper(
                        `${item.prompt}\n\n【纳入本次多篇分析的文献清单】\n${multiPaperContext.summariesText}`
                      )
                    }
                  : undefined
              }
              onOpenMultiPromptsSettings={() => openSettingsTab('multiPrompts')}
              onJumpToMultiPaper={(targetItemId) => {
                const found = library?.items.find((it) => it.itemId === targetItemId)
                if (found) handleSelectZoteroPaper(found)
              }}
              onAdjustMultiPaper={() => {
                setSidebarOpen(true)
                setAdjustMultiTrigger((n) => n + 1)
              }}
              onRemoveMultiPaper={(removeId) => {
                setMultiPaperContext((prev) => {
                  if (!prev) return null
                  const removed = prev.titles.find((t) => t.itemId === removeId)
                  const remainTitles = prev.titles.filter((t) => t.itemId !== removeId)
                  if (remainTitles.length < 2) return null
                  const remainIds = prev.itemIds.filter((id) => id !== removeId)
                  const oldToNewTag = new Map<string, string>()
                  const renumberedTitles = remainTitles.map((t, idx) => {
                    const nextTag = `文献${idx + 1}`
                    oldToNewTag.set(t.tag, nextTag)
                    return { ...t, tag: nextTag }
                  })
                  const remainPages = prev.pages
                    .filter((p) => oldToNewTag.has(p.docLabel))
                    .map((p) => ({ ...p, docLabel: oldToNewTag.get(p.docLabel) || p.docLabel }))
                  const summariesText = renumberedTitles
                    .map((t) => `- **${t.tag}**：${t.title}${t.year ? ` (${t.year})` : ''}`)
                    .join('\n')
                  if (removed) {
                    showGlobalToast(`已移出「${removed.title.slice(0, 18)}…」，剩余 ${renumberedTitles.length} 篇`)
                  }
                  return {
                    itemIds: remainIds,
                    titles: renumberedTitles,
                    summariesText,
                    pages: remainPages
                  }
                })
              }}
              onExitMultiPaper={() => {
                setMultiPaperMode(false)
                setMultiSelectedCount(0)
                setMultiPaperContext(null)
                setMultiPaperViewOpen(false)
                setMultiPaperMessages([])
                showGlobalToast('已结束多篇模式，切回单篇问答')
              }}
            />
          </div>
        )}
      </main>

      {globalSaveToast && <div className="global-save-toast">{globalSaveToast}</div>}

      <SaveExportModal
        open={saveModalMode !== null}
        mode={saveModalMode || 'save'}
        paperTitle={paperTitle || activeDoc?.title || ''}
        highlightCount={docAnnotations.highlights.length}
        strokeCount={docAnnotations.strokes.length}
        noteCount={docAnnotations.notes.filter((n) => n.text.trim()).length}
        docNoteChars={(docAnnotations.docNote || '').trim().length}
        qaRounds={messages.filter((m) => m.role === 'user').length}
        saving={savingBundle}
        onClose={() => setSaveModalMode(null)}
        onConfirm={handleConfirmSaveBundle}
      />

      <SettingsModal
        open={settingsOpen}
        initialTab={settingsInitialTab}
        settings={settings}
        appTheme={appTheme}
        onChangeAppTheme={setAppTheme}
        detectedZoteroDir={library?.dataDir || ''}
        onClose={() => setSettingsOpen(false)}
        onSave={(next) => {
          void handleUpdateSettings(next)
          showGlobalToast('设置已保存并立即生效')
        }}
      />

      <HelpModal open={helpOpen} onClose={() => setHelpOpen(false)} />

      {paperInfoOpen && activePaperItem && (
        <div className="modal-backdrop" onClick={() => setPaperInfoOpen(false)}>
          <div className="paper-info-modal" onClick={(e) => e.stopPropagation()}>
            <div className="close-confirm-header">
              <span>文献详细信息</span>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setPaperInfoOpen(false)}
              >
                <X size={15} />
              </button>
            </div>
            <div className="paper-info-title">{activePaperItem.title}</div>
            <div className="paper-info-meta-grid">
              {activePaperItem.publication && (
                <div className="paper-info-row">
                  <span className="pi-label">所属期刊</span>
                  <span className="pi-value">
                    <strong>{activePaperItem.publication}</strong>
                    {typeof activePaperItem.impactFactor === 'number' && (
                      <span
                        className={`paper-if-badge ${
                          activePaperItem.impactFactor >= 15
                            ? 'tier-top'
                            : activePaperItem.impactFactor >= 8
                              ? 'tier-high'
                              : 'tier-mid'
                        }`}
                        style={{ marginLeft: 8 }}
                      >
                        {activePaperItem.impactFactorApprox ? '~IF ' : 'IF '}
                        {activePaperItem.impactFactor.toFixed(1)}
                        {activePaperItem.jcrQuartile ? ` · ${activePaperItem.jcrQuartile}` : ''}
                      </span>
                    )}
                  </span>
                </div>
              )}
              {activePaperItem.year && (
                <div className="paper-info-row">
                  <span className="pi-label">发表年份</span>
                  <span className="pi-value">{activePaperItem.year}</span>
                </div>
              )}
              {activePaperItem.allCreators && activePaperItem.allCreators.length > 0 && (
                <div className="paper-info-row">
                  <span className="pi-label">全部作者</span>
                  <span className="pi-value">{activePaperItem.allCreators.join(', ')}</span>
                </div>
              )}
              {activePaperItem.doi && (
                <div className="paper-info-row">
                  <span className="pi-label">DOI</span>
                  <span className="pi-value pi-doi-row">
                    <code>{activePaperItem.doi}</code>
                    <button
                      type="button"
                      className="mini-btn"
                      onClick={async () => {
                        await navigator.clipboard.writeText(activePaperItem.doi || '')
                        setCopiedDoi(true)
                        setTimeout(() => setCopiedDoi(false), 1600)
                      }}
                    >
                      {copiedDoi ? <Check size={11} /> : <Copy size={11} />}
                      <span>{copiedDoi ? '已复制' : '复制'}</span>
                    </button>
                    <button
                      type="button"
                      className="mini-btn accent"
                      onClick={() =>
                        void window.paperApi.openExternalUrl(
                          `https://doi.org/${encodeURIComponent(activePaperItem.doi || '')}`
                        )
                      }
                    >
                      <ExternalLink size={11} />
                      <span>打开原文</span>
                    </button>
                  </span>
                </div>
              )}
              {activePaperItem.tags.length > 0 && (
                <div className="paper-info-row">
                  <span className="pi-label">Zotero 标签</span>
                  <span className="pi-value pi-tags-wrap">
                    {activePaperItem.tags.map((t) => (
                      <span key={t} className="pi-tag-pill">
                        {t}
                      </span>
                    ))}
                  </span>
                </div>
              )}
            </div>
            {activePaperItem.abstractText && (
              <div className="paper-info-abstract">
                <div className="pi-abs-title">摘要</div>
                <p>{activePaperItem.abstractText}</p>
              </div>
            )}
          </div>
        </div>
      )}

      {closeDialogOpen && (
        <div className="modal-backdrop" onClick={() => setCloseDialogOpen(false)}>
          <div className="close-confirm-modal" onClick={(e) => e.stopPropagation()}>
            <div className="close-confirm-header">
              <span>关闭窗口</span>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setCloseDialogOpen(false)}
                title="取消"
              >
                <X size={15} />
              </button>
            </div>
            <p className="close-confirm-desc">
              你希望将 <strong>纸鹤研读</strong> 最小化到右下角系统托盘后台运行，还是直接退出？
            </p>
            <label className="close-confirm-remember">
              <input
                type="checkbox"
                checked={rememberCloseChoice}
                onChange={(e) => setRememberCloseChoice(e.target.checked)}
              />
              <span>记住我的选择，下次不再提示（可在「设置 → 常规设置」修改）</span>
            </label>
            <div className="close-confirm-actions">
              <button
                type="button"
                className="secondary-btn"
                onClick={() => setCloseDialogOpen(false)}
              >
                取消
              </button>
              <button
                type="button"
                className="secondary-btn close-quit-btn"
                onClick={async () => {
                  setCloseDialogOpen(false)
                  if (rememberCloseChoice) {
                    await handleUpdateSettings({ closeAction: 'quit' })
                  }
                  await window.paperApi.quitApp()
                }}
              >
                直接退出
              </button>
              <button
                type="button"
                className="primary-btn"
                onClick={async () => {
                  setCloseDialogOpen(false)
                  if (rememberCloseChoice) {
                    await handleUpdateSettings({ closeAction: 'tray' })
                  }
                  await window.paperApi.hideToTray()
                }}
              >
                最小化到托盘（后台运行）
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
