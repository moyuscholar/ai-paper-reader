import React, {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  forwardRef,
  memo
} from 'react'
import {
  ZoomIn,
  ZoomOut,
  Crop,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Quote,
  Search,
  ListTree,
  ArrowLeft,
  ArrowRight,
  X,
  ChevronUp,
  ChevronDown,
  Copy,
  Check,
  Pin,
  Trash2,
  Sigma,
  Sparkles,
  Minimize2,
  Wrench,
  MousePointer2,
  PenTool,
  StickyNote,
  Eraser,
  NotebookPen,
  Undo2,
  Redo2,
  SquareDashedMousePointer,
  SlidersHorizontal
} from 'lucide-react'
import {
  pdfjsLib,
  PDFDocumentProxy,
  extractPdfOutline,
  extractPageLinks,
  extractReferencesMap,
  extractFigureTableMap,
  renderPagePreviewDataUrl,
  FigureTableEntry,
  PdfLinkItem,
  PdfOutlineEntry
} from '../utils/pdfService'
import {
  DocPageText,
  HighlightColor,
  PdfDocAnnotations,
  PdfHighlightItem,
  PdfHighlightRect,
  PdfNoteItem,
  PdfStrokeItem,
  PdfStrokePoint
} from '@shared/types'
import { cleanPdfSelection } from '@shared/textClean'

export interface PdfViewerHandle {
  scrollToPage: (page: number) => void
  pinExternalImage: (imageDataUrl: string, page: number) => void
}

type ToolMode = 'select' | 'pen' | 'note' | 'eraser' | 'pin' | 'ask'
type EraserMode = 'manual' | 'box'

const ERASER_SIZES = [
  { val: 10, label: '小' },
  { val: 24, label: '中' },
  { val: 44, label: '大' }
]

function segmentIntersectsRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number
): boolean {
  let t0 = 0
  let t1 = 1
  const dx = x2 - x1
  const dy = y2 - y1
  const checks: Array<[number, number]> = [
    [-dx, x1 - minX],
    [dx, maxX - x1],
    [-dy, y1 - minY],
    [dy, maxY - y1]
  ]
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-9) {
      if (q < 0) return false
    } else {
      const r = q / p
      if (p < 0) {
        if (r > t1) return false
        if (r > t0) t0 = r
      } else {
        if (r < t0) return false
        if (r < t1) t1 = r
      }
    }
  }
  return t0 <= t1
}

interface PdfViewerProps {
  pdfDoc: PDFDocumentProxy | null
  docKey?: string
  docLabel: string
  pagesText?: DocPageText[]
  annotations?: PdfDocAnnotations
  onCommitAnnotations?: (
    updater: (prev: PdfDocAnnotations) => PdfDocAnnotations,
    recordHistory?: boolean
  ) => void
  onRequestSave?: () => void
  onRequestSaveAs?: () => void
  canUndo?: boolean
  canRedo?: boolean
  onUndo?: () => void
  onRedo?: () => void
  cleanLineBreaks: boolean
  onTextSelected: (cleanedText: string, page: number) => void
  onQuoteSelection?: (cleanedText: string, page: number) => void
  onAddHighlight?: (item: PdfHighlightItem) => void
  onDeleteHighlight?: (highlightId: string) => void
  onRegionCaptured: (imageDataUrl: string, page: number) => void
  onAskLatexFromImage?: (imageDataUrl: string, page: number) => void
  onPageChange?: (page: number) => void
  penPalette?: string[]
  onOpenPenColorSettings?: () => void
}

const DEFAULT_PEN_PALETTE = [
  '#ef4444',
  '#1d4f91',
  '#16a34a',
  '#d97706',
  '#7c3aed',
  '#db2777',
  '#0d9488',
  '#92400e',
  '#18181b',
  '#64748b'
]

const PEN_WIDTHS = [
  { val: 1.8, label: '细' },
  { val: 3.0, label: '中' },
  { val: 5.0, label: '粗' }
]

function distToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1
  const dy = y2 - y1
  if (dx === 0 && dy === 0) return Math.hypot(px - x1, py - y1)
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy)))
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy))
}

interface PinnedFigureItem {
  id: string
  dataUrl: string
  page: number
  docLabel: string
  x: number
  y: number
  width: number
  collapsed: boolean
}

const HIGHLIGHT_COLORS: Array<{ id: HighlightColor; label: string; hex: string }> = [
  { id: 'yellow', label: '重点/结论（黄）', hex: '#fde047' },
  { id: 'green', label: '方法/条件（绿）', hex: '#86efac' },
  { id: 'blue', label: '数据/表征（蓝）', hex: '#93c5fd' },
  { id: 'pink', label: '疑问/局限（粉）', hex: '#f9a8d4' }
]

const PROGRESS_STORAGE_KEY = 'paperReader.readingProgress.v1'

interface SavedReadingPosition {
  page: number
  offsetRatio: number
  scale?: number
}

function loadReadingProgress(docKey?: string): SavedReadingPosition {
  const normKey = docKey?.trim().toLowerCase()
  if (!normKey) return { page: 1, offsetRatio: 0 }
  try {
    const raw = localStorage.getItem(PROGRESS_STORAGE_KEY)
    if (!raw) return { page: 1, offsetRatio: 0 }
    const map = JSON.parse(raw) as Record<string, number | Partial<SavedReadingPosition>>
    const entry = map[normKey] ?? map[docKey!]
    if (typeof entry === 'number' && entry >= 1) {
      return { page: Math.round(entry), offsetRatio: 0 }
    }
    if (entry && typeof entry === 'object' && typeof entry.page === 'number' && entry.page >= 1) {
      const ratio =
        typeof entry.offsetRatio === 'number' && Number.isFinite(entry.offsetRatio)
          ? Math.max(0, Math.min(0.99, entry.offsetRatio))
          : 0
      const savedScale =
        typeof entry.scale === 'number' &&
        Number.isFinite(entry.scale) &&
        entry.scale >= 0.5 &&
        entry.scale <= 4.0
          ? entry.scale
          : undefined
      return { page: Math.round(entry.page), offsetRatio: ratio, scale: savedScale }
    }
    return { page: 1, offsetRatio: 0 }
  } catch {
    return { page: 1, offsetRatio: 0 }
  }
}

function saveReadingProgress(
  docKey: string | undefined,
  pos: { page: number; offsetRatio: number }
): void {
  const normKey = docKey?.trim().toLowerCase()
  if (!normKey || pos.page < 1) return
  try {
    const raw = localStorage.getItem(PROGRESS_STORAGE_KEY)
    const map: Record<string, number | SavedReadingPosition> = raw ? JSON.parse(raw) : {}
    const prev = map[normKey] ?? (docKey ? map[docKey] : undefined)
    const prevScale =
      prev && typeof prev === 'object' && typeof prev.scale === 'number' ? prev.scale : undefined
    map[normKey] = {
      page: Math.max(1, Math.round(pos.page)),
      offsetRatio: Number(Math.max(0, Math.min(0.99, pos.offsetRatio || 0)).toFixed(4)),
      ...(prevScale !== undefined ? { scale: prevScale } : {})
    }
    const keys = Object.keys(map)
    if (keys.length > 300) {
      delete map[keys[0]]
    }
    localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(map))
  } catch {
    // ignore
  }
}

function saveReadingScale(docKey: string | undefined, scale: number | null): void {
  const normKey = docKey?.trim().toLowerCase()
  if (!normKey) return
  try {
    const raw = localStorage.getItem(PROGRESS_STORAGE_KEY)
    const map: Record<string, number | SavedReadingPosition> = raw ? JSON.parse(raw) : {}
    const prev = map[normKey] ?? (docKey ? map[docKey] : undefined)
    const page =
      typeof prev === 'number'
        ? Math.max(1, Math.round(prev))
        : prev && typeof prev === 'object' && typeof prev.page === 'number'
          ? Math.max(1, Math.round(prev.page))
          : 1
    const offsetRatio =
      prev && typeof prev === 'object' && typeof prev.offsetRatio === 'number'
        ? prev.offsetRatio
        : 0
    const next: SavedReadingPosition = { page, offsetRatio }
    if (typeof scale === 'number' && Number.isFinite(scale)) {
      next.scale = Number(scale.toFixed(4))
    }
    map[normKey] = next
    const keys = Object.keys(map)
    if (keys.length > 300) {
      delete map[keys[0]]
    }
    localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(map))
  } catch {
    // ignore
  }
}

function captureCurrentReadingProgress(
  container: HTMLElement | null,
  fallbackPage: number
): SavedReadingPosition {
  if (!container) return { page: Math.max(1, fallbackPage), offsetRatio: 0 }
  const pages = container.querySelectorAll<HTMLElement>('[data-page-number]')
  if (pages.length === 0) return { page: Math.max(1, fallbackPage), offsetRatio: 0 }

  const cRect = container.getBoundingClientRect()
  const anchorY = cRect.top + 14
  let bestPage = Math.max(1, fallbackPage)
  let bestOffset = 0
  let bestDist = Infinity

  for (let i = 0; i < pages.length; i++) {
    const el = pages[i]
    const pageNum = Number(el.dataset.pageNumber)
    if (!Number.isFinite(pageNum) || pageNum < 1) continue
    const eRect = el.getBoundingClientRect()
    if (eRect.height <= 0) continue

    if (eRect.top <= anchorY && eRect.bottom >= anchorY) {
      const ratio = Math.max(0, Math.min(0.99, (anchorY - eRect.top) / eRect.height))
      return { page: pageNum, offsetRatio: ratio }
    }
    const dist = anchorY < eRect.top ? eRect.top - anchorY : anchorY - eRect.bottom
    if (dist < bestDist) {
      bestDist = dist
      bestPage = pageNum
      bestOffset = anchorY < eRect.top ? 0 : 0.95
    }
  }

  return { page: bestPage, offsetRatio: bestOffset }
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function applySearchHighlightToTextLayer(
  container: HTMLElement | null,
  query: string,
  activeOccurrenceOnPage: number
): void {
  if (!container) return
  const spans = container.querySelectorAll<HTMLSpanElement>('span')
  const trimmed = query.trim()

  // 先恢复所有之前加过 <mark> 的 span 原始纯文本
  spans.forEach((sp) => {
    if (sp.dataset.origText !== undefined) {
      sp.textContent = sp.dataset.origText
      delete sp.dataset.origText
    }
  })

  if (!trimmed) return

  const re = new RegExp(escapeRegExp(trimmed), 'gi')
  let occIdx = 0
  let activeEl: HTMLElement | null = null

  spans.forEach((sp) => {
    const text = sp.textContent || ''
    if (!text) return
    re.lastIndex = 0
    if (!re.test(text)) return
    sp.dataset.origText = text
    re.lastIndex = 0
    const frag = document.createDocumentFragment()
    let lastPos = 0
    let match: RegExpExecArray | null
    while ((match = re.exec(text)) !== null) {
      if (match.index > lastPos) {
        frag.appendChild(document.createTextNode(text.slice(lastPos, match.index)))
      }
      const mark = document.createElement('mark')
      const isCurrent = occIdx === activeOccurrenceOnPage
      mark.className = isCurrent ? 'pdf-search-mark active' : 'pdf-search-mark'
      mark.textContent = match[0]
      if (isCurrent) activeEl = mark
      frag.appendChild(mark)
      occIdx += 1
      lastPos = match.index + match[0].length
      if (match[0].length === 0) break
    }
    if (lastPos < text.length) {
      frag.appendChild(document.createTextNode(text.slice(lastPos)))
    }
    sp.textContent = ''
    sp.appendChild(frag)
  })

  if (activeEl) {
    const scroller = (activeEl as HTMLElement).closest('.pdf-scroll-area') as HTMLElement | null
    if (scroller) {
      const cRect = scroller.getBoundingClientRect()
      const eRect = (activeEl as HTMLElement).getBoundingClientRect()
      const targetTop =
        scroller.scrollTop + (eRect.top - cRect.top) - cRect.height / 2 + eRect.height / 2
      scroller.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' })
    }
  }
}

interface PageItemProps {
  pdfDoc: PDFDocumentProxy
  pageNumber: number
  displayScale: number
  renderScale: number
  isPriorityPage: boolean
  defaultWidth: number
  defaultHeight: number
  highlighted: boolean
  toolMode: ToolMode
  eraserMode: EraserMode
  eraserRadius: number
  penColor: string
  penWidth: number
  pageHighlights: PdfHighlightItem[]
  pageStrokes: PdfStrokeItem[]
  pageNotes: PdfNoteItem[]
  noteIndexById: Map<string, number>
  searchQuery: string
  activeSearchOccOnPage: number
  onVisible: (pageNumber: number) => void
  onCaptured: (dataUrl: string, pageNumber: number) => void
  onJumpToPage: (targetPage: number) => void
  onDeleteHighlight?: (id: string) => void
  onAddStroke: (stroke: PdfStrokeItem) => void
  onDeleteStroke: (id: string) => void
  onDeleteStrokes: (ids: string[]) => void
  onAddNote: (note: PdfNoteItem) => void
  onUpdateNote: (id: string, patch: Partial<PdfNoteItem>, recordHistory?: boolean) => void
  onDeleteNote: (id: string) => void
}

interface ZoomAnchor {
  pageNo: number
  relX: number
  relY: number
  viewportOffsetX: number
  viewportOffsetY: number
  lastClientX: number
  lastClientY: number
}

const MIN_SCALE = 0.5
const MAX_SCALE = 4.0

function clampScale(val: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, Number(val.toFixed(4))))
}

const PdfPageView: React.FC<PageItemProps> = memo(
  ({
    pdfDoc,
    pageNumber,
    displayScale,
    renderScale,
    isPriorityPage,
    defaultWidth,
    defaultHeight,
    highlighted,
    toolMode,
    eraserMode,
    eraserRadius,
    penColor,
    penWidth,
    pageHighlights,
    pageStrokes,
    pageNotes,
    noteIndexById,
    searchQuery,
    activeSearchOccOnPage,
    onVisible,
    onCaptured,
    onJumpToPage,
    onDeleteHighlight,
    onAddStroke,
    onDeleteStroke,
    onDeleteStrokes,
    onAddNote,
    onUpdateNote,
    onDeleteNote
  }) => {
    const isCropActive = toolMode === 'ask' || toolMode === 'pin'
    const isBoxEraser = toolMode === 'eraser' && eraserMode === 'box'
    const isManualEraser = toolMode === 'eraser' && eraserMode === 'manual'
    const isDrawActive = toolMode === 'pen' || toolMode === 'eraser' || toolMode === 'note'
    const [livePoints, setLivePoints] = useState<PdfStrokePoint[] | null>(null)
    const [eraserBox, setEraserBox] = useState<{
      startX: number
      startY: number
      curX: number
      curY: number
    } | null>(null)
    const [eraserCursor, setEraserCursor] = useState<{ x: number; y: number } | null>(null)
    const isErasingRef = useRef(false)
    const erasedIdsRef = useRef<Set<string>>(new Set())
    const wrapperRef = useRef<HTMLDivElement | null>(null)
    // 双 DOM Canvas 前后缓冲：前台保持旧高清帧平滑 GPU 伸缩，后台静默完成光栅化后再原子翻转，彻底杜绝闪白/闪黑
    const canvasARef = useRef<HTMLCanvasElement | null>(null)
    const canvasBRef = useRef<HTMLCanvasElement | null>(null)
    const activeSlotRef = useRef<0 | 1>(0)
    const hasFirstPaintRef = useRef(false)
    const [activeSlot, setActiveSlot] = useState<0 | 1>(0)
    const [hasFirstPaint, setHasFirstPaint] = useState(false)
    const [renderedAtScale, setRenderedAtScale] = useState(renderScale)

    const textLayerRef = useRef<HTMLDivElement | null>(null)
    const [textLayerVersion, setTextLayerVersion] = useState(0)
    const [pageLinks, setPageLinks] = useState<PdfLinkItem[]>([])
    const [isNearViewport, setIsNearViewport] = useState(pageNumber <= 3)
    const [pageBaseSize, setPageBaseSize] = useState<{ w: number; h: number }>({
      w: defaultWidth,
      h: defaultHeight
    })

    // 框选截图状态
    const [dragRect, setDragRect] = useState<{
      startX: number
      startY: number
      curX: number
      curY: number
    } | null>(null)

    useEffect(() => {
      setPageBaseSize((prev) =>
        Math.abs(prev.w - defaultWidth) < 0.5 && Math.abs(prev.h - defaultHeight) < 0.5
          ? prev
          : { w: defaultWidth, h: defaultHeight }
      )
    }, [defaultWidth, defaultHeight])

    // 实时视觉尺寸（Ctrl+滚轮连续滚动时 60fps 无延迟平滑伸缩）
    const dims = {
      w: Math.max(1, Math.round(pageBaseSize.w * displayScale)),
      h: Math.max(1, Math.round(pageBaseSize.h * displayScale))
    }

    useEffect(() => {
      const el = wrapperRef.current
      if (!el) return

      const renderObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) {
              hasFirstPaintRef.current = false
              setHasFirstPaint(false)
            }
            setIsNearViewport(entry.isIntersecting)
          }
        },
        { rootMargin: '950px 0px' }
      )

      const activeObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting && entry.intersectionRatio >= 0.35) {
              onVisible(pageNumber)
            }
          }
        },
        { threshold: [0.35, 0.6] }
      )

      renderObserver.observe(el)
      activeObserver.observe(el)
      return () => {
        renderObserver.disconnect()
        activeObserver.disconnect()
      }
    }, [pageNumber, onVisible])

    // 双缓冲无闪烁高清超采样渲染（当前阅读页 0ms 优先，邻近缓冲页错峰 50ms，绝不触碰当前可见前台 Canvas）
    useEffect(() => {
      if (!isNearViewport) return
      let cancelled = false
      let delayTimer: ReturnType<typeof setTimeout> | null = null
      let renderTask: { cancel: () => void; promise: Promise<unknown> } | null = null
      let textLayerInstance: { cancel?: () => void } | null = null

      const startRender = async () => {
        try {
          const page = await pdfDoc.getPage(pageNumber)
          if (cancelled) return

          const baseVp = page.getViewport({ scale: 1 })
          setPageBaseSize((prev) =>
            Math.abs(prev.w - baseVp.width) < 0.5 && Math.abs(prev.h - baseVp.height) < 0.5
              ? prev
              : { w: baseVp.width, h: baseVp.height }
          )

          const viewport = page.getViewport({ scale: renderScale })
          const cssWidth = Math.max(1, Math.round(viewport.width))
          const cssHeight = Math.max(1, Math.round(viewport.height))

          // 1:1 物理屏幕像素精准对齐（避免 2.25x 非整数倍 GPU 双线性降采样造成的文字发虚/毛边，与 Zotero 7 / Chrome PDF 清晰度一致）
          const dpr = window.devicePixelRatio || 1
          const maxSafeScale = 4600 / Math.max(cssWidth, cssHeight, 1)
          const outputScale = Math.min(dpr, maxSafeScale)

          const pixelWidth = Math.max(1, Math.round(cssWidth * outputScale))
          const pixelHeight = Math.max(1, Math.round(cssHeight * outputScale))

          // 选择隐藏的后台 Canvas 进行完整矢量光栅化，前台已显示的 Canvas 全程保持不动
          const targetSlot: 0 | 1 = hasFirstPaintRef.current
            ? activeSlotRef.current === 0
              ? 1
              : 0
            : 0
          const backCanvas = targetSlot === 0 ? canvasARef.current : canvasBRef.current
          if (!backCanvas) return

          backCanvas.width = pixelWidth
          backCanvas.height = pixelHeight
          const backCtx = backCanvas.getContext('2d', { alpha: false })
          if (!backCtx) return

          backCtx.fillStyle = '#ffffff'
          backCtx.fillRect(0, 0, pixelWidth, pixelHeight)

          const scaleX = pixelWidth / viewport.width
          const scaleY = pixelHeight / viewport.height
          const transform =
            Math.abs(scaleX - 1) > 0.0005 || Math.abs(scaleY - 1) > 0.0005
              ? [scaleX, 0, 0, scaleY, 0, 0]
              : undefined

          renderTask = page.render({
            canvasContext: backCtx,
            viewport,
            transform
          })
          await renderTask.promise
          if (cancelled) return

          // 后台光栅化 100% 完成后，原子切换前后台槽位（0 拷贝、0 闪烁）
          activeSlotRef.current = targetSlot
          hasFirstPaintRef.current = true
          setActiveSlot(targetSlot)
          setHasFirstPaint(true)
          setRenderedAtScale(renderScale)

          // 提取本页可点击 PDF 内置超链接（[8–10]、Fig. 3(a)、DOI 等）
          void extractPageLinks(pdfDoc, page).then((links) => {
            if (!cancelled) setPageLinks(links)
          })

          // 更新透明文字划词层
          const textDiv = textLayerRef.current
          if (!textDiv) return

          const textContent = await page.getTextContent()
          if (cancelled) return

          textDiv.innerHTML = ''
          textDiv.style.setProperty('--scale-factor', String(viewport.scale))
          textDiv.style.width = `${cssWidth}px`
          textDiv.style.height = `${cssHeight}px`

          const TextLayerCtor = (pdfjsLib as unknown as {
            TextLayer?: new (opts: {
              textContentSource: unknown
              container: HTMLElement
              viewport: unknown
            }) => { render: () => Promise<void>; cancel: () => void }
          }).TextLayer

          if (TextLayerCtor) {
            const tl = new TextLayerCtor({
              textContentSource: textContent,
              container: textDiv,
              viewport
            })
            textLayerInstance = tl
            await tl.render()
            if (!cancelled) {
              setTextLayerVersion((v) => v + 1)
            }
          }
        } catch {
          // ignore cancelled render
        }
      }

      const staggerMs = !hasFirstPaintRef.current || isPriorityPage ? 0 : 50
      if (staggerMs === 0) {
        void startRender()
      } else {
        delayTimer = setTimeout(() => {
          void startRender()
        }, staggerMs)
      }

      return () => {
        cancelled = true
        if (delayTimer) clearTimeout(delayTimer)
        try {
          renderTask?.cancel()
          textLayerInstance?.cancel?.()
        } catch {
          // ignore
        }
      }
    }, [pdfDoc, pageNumber, renderScale, isNearViewport]) // eslint-disable-line react-hooks/exhaustive-deps

    // 同步页内关键词搜索高亮（textLayer 重建或搜索词变化后自动重染）
    useEffect(() => {
      if (!isNearViewport) return
      applySearchHighlightToTextLayer(textLayerRef.current, searchQuery, activeSearchOccOnPage)
    }, [searchQuery, activeSearchOccOnPage, textLayerVersion, isNearViewport])

    // 手动橡皮：仅擦除画笔笔迹，判定半径与可视圆环严格 1:1 一致（eraserRadius + 笔触半宽）
    const eraseAtPoint = (xPx: number, yPx: number) => {
      for (const st of pageStrokes) {
        if (erasedIdsRef.current.has(st.id)) continue
        const pts = st.points
        const hitRadius = eraserRadius + (st.width || 2.5) * 0.5
        for (let i = 0; i < pts.length; i++) {
          const x1 = (pts[i].xPct / 100) * dims.w
          const y1 = (pts[i].yPct / 100) * dims.h
          if (i === pts.length - 1) {
            if (Math.hypot(xPx - x1, yPx - y1) <= hitRadius) {
              erasedIdsRef.current.add(st.id)
              onDeleteStroke(st.id)
              break
            }
          } else {
            const x2 = (pts[i + 1].xPct / 100) * dims.w
            const y2 = (pts[i + 1].yPct / 100) * dims.h
            if (distToSegment(xPx, yPx, x1, y1, x2, y2) <= hitRadius) {
              erasedIdsRef.current.add(st.id)
              onDeleteStroke(st.id)
              break
            }
          }
        }
      }
    }

    const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
      if ((e.target as HTMLElement)?.closest('.pdf-sticky-note')) return
      const rect = e.currentTarget.getBoundingClientRect()
      const x = Math.max(0, Math.min(dims.w, e.clientX - rect.left))
      const y = Math.max(0, Math.min(dims.h, e.clientY - rect.top))

      if (isCropActive) {
        e.preventDefault()
        setDragRect({ startX: x, startY: y, curX: x, curY: y })
        return
      }
      if (toolMode === 'pen') {
        e.preventDefault()
        setLivePoints([{ xPct: (x / dims.w) * 100, yPct: (y / dims.h) * 100 }])
        return
      }
      if (isBoxEraser) {
        e.preventDefault()
        setEraserBox({ startX: x, startY: y, curX: x, curY: y })
        return
      }
      if (isManualEraser) {
        e.preventDefault()
        isErasingRef.current = true
        erasedIdsRef.current.clear()
        setEraserCursor({ x, y })
        eraseAtPoint(x, y)
        return
      }
      if (toolMode === 'note') {
        e.preventDefault()
        onAddNote({
          id: `nt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          page: pageNumber,
          xPct: Math.max(2, Math.min(72, (x / dims.w) * 100)),
          yPct: Math.max(2, Math.min(86, (y / dims.h) * 100)),
          text: '',
          color: 'yellow',
          collapsed: false,
          createdAt: Date.now()
        })
      }
    }

    const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
      const rect = e.currentTarget.getBoundingClientRect()
      const x = Math.max(0, Math.min(dims.w, e.clientX - rect.left))
      const y = Math.max(0, Math.min(dims.h, e.clientY - rect.top))

      if (isManualEraser) {
        setEraserCursor({ x, y })
      } else if (eraserCursor) {
        setEraserCursor(null)
      }

      if (isCropActive && dragRect) {
        setDragRect((prev) => (prev ? { ...prev, curX: x, curY: y } : null))
        return
      }
      if (isBoxEraser && eraserBox) {
        setEraserBox((prev) => (prev ? { ...prev, curX: x, curY: y } : null))
        return
      }
      if (toolMode === 'pen' && livePoints) {
        const nx = (x / dims.w) * 100
        const ny = (y / dims.h) * 100
        setLivePoints((prev) => {
          if (!prev) return null
          const last = prev[prev.length - 1]
          if (Math.hypot(nx - last.xPct, ny - last.yPct) < 0.25) return prev
          return [...prev, { xPct: nx, yPct: ny }]
        })
        return
      }
      if (isManualEraser && isErasingRef.current) {
        eraseAtPoint(x, y)
      }
    }

    const handleMouseUp = () => {
      if (isBoxEraser && eraserBox) {
        const minX = Math.min(eraserBox.startX, eraserBox.curX)
        const maxX = Math.max(eraserBox.startX, eraserBox.curX)
        const minY = Math.min(eraserBox.startY, eraserBox.curY)
        const maxY = Math.max(eraserBox.startY, eraserBox.curY)
        setEraserBox(null)
        if (maxX - minX >= 4 || maxY - minY >= 4) {
          const hitIds: string[] = []
          for (const st of pageStrokes) {
            const pts = st.points
            let hit = false
            for (let i = 0; i < pts.length; i++) {
              const x1 = (pts[i].xPct / 100) * dims.w
              const y1 = (pts[i].yPct / 100) * dims.h
              if (x1 >= minX && x1 <= maxX && y1 >= minY && y1 <= maxY) {
                hit = true
                break
              }
              if (i < pts.length - 1) {
                const x2 = (pts[i + 1].xPct / 100) * dims.w
                const y2 = (pts[i + 1].yPct / 100) * dims.h
                if (segmentIntersectsRect(x1, y1, x2, y2, minX, minY, maxX, maxY)) {
                  hit = true
                  break
                }
              }
            }
            if (hit) hitIds.push(st.id)
          }
          if (hitIds.length > 0) {
            onDeleteStrokes(hitIds)
          }
        }
        return
      }
      if (isManualEraser) {
        isErasingRef.current = false
        erasedIdsRef.current.clear()
      }
      if (toolMode === 'pen' && livePoints) {
        const pts = livePoints
        setLivePoints(null)
        if (pts.length >= 2) {
          onAddStroke({
            id: `st-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            page: pageNumber,
            color: penColor,
            width: penWidth,
            points: pts,
            createdAt: Date.now()
          })
        }
        return
      }
      if (!isCropActive || !dragRect) return
      const frontCanvas = activeSlotRef.current === 0 ? canvasARef.current : canvasBRef.current
      const x = Math.min(dragRect.startX, dragRect.curX)
      const y = Math.min(dragRect.startY, dragRect.curY)
      const w = Math.abs(dragRect.curX - dragRect.startX)
      const h = Math.abs(dragRect.curY - dragRect.startY)
      setDragRect(null)

      if (!frontCanvas || w < 14 || h < 14) return
      const ratioX = frontCanvas.width / dims.w
      const ratioY = frontCanvas.height / dims.h
      const outCanvas = document.createElement('canvas')
      outCanvas.width = Math.round(w * ratioX)
      outCanvas.height = Math.round(h * ratioY)
      const outCtx = outCanvas.getContext('2d')
      if (!outCtx) return
      outCtx.drawImage(
        frontCanvas,
        Math.round(x * ratioX),
        Math.round(y * ratioY),
        Math.round(w * ratioX),
        Math.round(h * ratioY),
        0,
        0,
        outCanvas.width,
        outCanvas.height
      )
      const dataUrl = outCanvas.toDataURL('image/png')
      onCaptured(dataUrl, pageNumber)
    }

    const handleDragNote = (note: PdfNoteItem, e: React.MouseEvent) => {
      e.preventDefault()
      e.stopPropagation()
      const startX = e.clientX
      const startY = e.clientY
      const origX = note.xPct
      const origY = note.yPct
      let latestX = origX
      let latestY = origY

      const onMove = (ev: MouseEvent) => {
        latestX = Math.max(1, Math.min(78, origX + ((ev.clientX - startX) / dims.w) * 100))
        latestY = Math.max(1, Math.min(90, origY + ((ev.clientY - startY) / dims.h) * 100))
        onUpdateNote(note.id, { xPct: latestX, yPct: latestY }, false)
      }
      const onUp = () => {
        window.removeEventListener('mousemove', onMove)
        window.removeEventListener('mouseup', onUp)
        if (Math.abs(latestX - origX) > 0.2 || Math.abs(latestY - origY) > 0.2) {
          onUpdateNote(note.id, { xPct: latestX, yPct: latestY }, true)
        }
      }
      window.addEventListener('mousemove', onMove)
      window.addEventListener('mouseup', onUp)
    }

    const textScaleRatio = renderedAtScale > 0 ? displayScale / renderedAtScale : 1
    const isZoomPreviewing = Math.abs(textScaleRatio - 1) > 0.004

    return (
      <div
        ref={wrapperRef}
        data-page-number={pageNumber}
        className={`pdf-page-shell ${highlighted ? 'pdf-page-highlighted' : ''}`}
        style={{ width: dims.w, height: dims.h }}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={() => {
          setEraserCursor(null)
          isErasingRef.current = false
        }}
      >
        {isNearViewport ? (
          <>
            <canvas
              ref={canvasARef}
              className="pdf-canvas pdf-canvas-layer"
              style={{
                opacity: hasFirstPaint && activeSlot === 0 ? 1 : 0,
                zIndex: activeSlot === 0 ? 1 : 0
              }}
            />
            <canvas
              ref={canvasBRef}
              className="pdf-canvas pdf-canvas-layer"
              style={{
                opacity: hasFirstPaint && activeSlot === 1 ? 1 : 0,
                zIndex: activeSlot === 1 ? 1 : 0
              }}
            />
            {pageHighlights.length > 0 && (
              <div className="pdf-highlight-layer">
                {pageHighlights.map((hl) =>
                  hl.rects.map((r, rIdx) => (
                    <div
                      key={`${hl.id}-${rIdx}`}
                      className={`pdf-hl-rect hl-${hl.color}`}
                      style={{
                        left: `${r.leftPct}%`,
                        top: `${r.topPct}%`,
                        width: `${r.widthPct}%`,
                        height: `${r.heightPct}%`
                      }}
                      title={`${hl.text}\n（右键点击可删除此高亮）`}
                      onContextMenu={(e) => {
                        e.preventDefault()
                        e.stopPropagation()
                        onDeleteHighlight?.(hl.id)
                      }}
                    />
                  ))
                )}
              </div>
            )}
            <div
              ref={textLayerRef}
              className="textLayer"
              style={{
                pointerEvents: isCropActive || isDrawActive || isZoomPreviewing ? 'none' : 'auto',
                transform: isZoomPreviewing ? `scale(${textScaleRatio.toFixed(5)})` : undefined
              }}
            />
            {!isCropActive && !isDrawActive && !isZoomPreviewing && pageLinks.length > 0 && (
              <div className="pdf-link-layer">
                {pageLinks.map((lnk) => (
                  <a
                    key={lnk.id}
                    className="pdf-annot-link"
                    href={lnk.url || '#'}
                    style={{
                      left: `${lnk.leftPct}%`,
                      top: `${lnk.topPct}%`,
                      width: `${lnk.widthPct}%`,
                      height: `${lnk.heightPct}%`
                    }}
                    title={
                      lnk.destPage
                        ? `点击跳转至第 ${lnk.destPage} 页（跳过去后按 Alt+← 可一键返回）`
                        : lnk.url
                    }
                    onClick={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      if (lnk.destPage) {
                        onJumpToPage(lnk.destPage)
                      } else if (lnk.url) {
                        window.open(lnk.url, '_blank', 'noopener,noreferrer')
                      }
                    }}
                  />
                ))}
              </div>
            )}

            {/* 矢量自由手写画笔层（缩放不失真，支持橡皮擦与 Ctrl+Z 撤销） */}
            {(pageStrokes.length > 0 || livePoints) && (
              <svg
                className="pdf-ink-layer"
                viewBox={`0 0 ${dims.w} ${dims.h}`}
                width={dims.w}
                height={dims.h}
              >
                {pageStrokes.map((st) => (
                  <polyline
                    key={st.id}
                    fill="none"
                    stroke={st.color}
                    strokeWidth={st.width * (displayScale / 1.4)}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    points={st.points
                      .map((p) => `${((p.xPct / 100) * dims.w).toFixed(1)},${((p.yPct / 100) * dims.h).toFixed(1)}`)
                      .join(' ')}
                  />
                ))}
                {livePoints && livePoints.length >= 2 && (
                  <polyline
                    fill="none"
                    stroke={penColor}
                    strokeWidth={penWidth * (displayScale / 1.4)}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    points={livePoints
                      .map((p) => `${((p.xPct / 100) * dims.w).toFixed(1)},${((p.yPct / 100) * dims.h).toFixed(1)}`)
                      .join(' ')}
                  />
                )}
              </svg>
            )}

            {/* 页面手写便签文字笔记层（写完失焦或点收起自动折叠为轻巧胶囊，点击随时展开） */}
            {pageNotes.length > 0 && (
              <div className="pdf-notes-layer">
                {pageNotes.map((nt) => {
                  const noteNo = noteIndexById.get(nt.id) || 1
                  return (
                    <div
                      key={nt.id}
                      className={`pdf-sticky-note note-${nt.color} ${nt.collapsed ? 'collapsed' : ''}`}
                      style={{ left: `${nt.xPct}%`, top: `${nt.yPct}%` }}
                    >
                      {nt.collapsed ? (
                        <button
                          type="button"
                          className="sticky-note-pin"
                          onClick={() => onUpdateNote(nt.id, { collapsed: false }, false)}
                          title={`笔记${noteNo}${nt.text ? `：${nt.text}` : '（点击展开编辑）'}`}
                        >
                          <StickyNote size={12} />
                          <strong style={{ fontWeight: 700, flexShrink: 0 }}>笔记{noteNo}</strong>
                          {nt.text.trim() && (
                            <span className="sticky-note-pin-preview">
                              · {nt.text.trim().slice(0, 8)}
                              {nt.text.trim().length > 8 ? '…' : ''}
                            </span>
                          )}
                        </button>
                      ) : (
                        <>
                          <div
                            className="sticky-note-head"
                            onMouseDown={(e) => handleDragNote(nt, e)}
                            title="按住拖动位置"
                          >
                            <span>
                              笔记{noteNo} · P.{pageNumber}
                            </span>
                            <div
                              className="sticky-note-acts"
                              onMouseDown={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                onClick={() => onUpdateNote(nt.id, { collapsed: true }, false)}
                                title="收起为小标签（不遮挡正文）"
                              >
                                <Minimize2 size={10} />
                              </button>
                              <button
                                type="button"
                                className="danger"
                                onClick={() => onDeleteNote(nt.id)}
                                title="删除此笔记"
                              >
                                <X size={11} />
                              </button>
                            </div>
                          </div>
                          <textarea
                            className="sticky-note-textarea"
                            rows={3}
                            autoFocus={!nt.text}
                            placeholder="在此写下你的阅读想法、实验疑问（写完点击空白处自动收起）..."
                            defaultValue={nt.text}
                            onBlur={(e) => {
                              const val = e.target.value
                              const changed = val !== nt.text
                              if (val.trim()) {
                                onUpdateNote(nt.id, { text: val, collapsed: true }, changed)
                              } else if (changed) {
                                onUpdateNote(nt.id, { text: val }, true)
                              }
                            }}
                          />
                        </>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </>
        ) : (
          <div className="pdf-page-placeholder">第 {pageNumber} 页</div>
        )}

        {/* 手动橡皮可视化判定圈（与实际擦除半径 1:1 一致） */}
        {isManualEraser && eraserCursor && (
          <div
            className="pdf-eraser-ring"
            style={{
              left: eraserCursor.x - eraserRadius,
              top: eraserCursor.y - eraserRadius,
              width: eraserRadius * 2,
              height: eraserRadius * 2
            }}
          />
        )}

        {/* 框选橡皮红色选区 */}
        {isBoxEraser && eraserBox && (
          <div
            className="pdf-eraser-box-rect"
            style={{
              left: Math.min(eraserBox.startX, eraserBox.curX),
              top: Math.min(eraserBox.startY, eraserBox.curY),
              width: Math.abs(eraserBox.curX - eraserBox.startX),
              height: Math.abs(eraserBox.curY - eraserBox.startY)
            }}
          />
        )}

        {isCropActive && (
          <div className="pdf-crop-overlay">
            {dragRect && (
              <div
                className="pdf-crop-rect"
                style={{
                  left: Math.min(dragRect.startX, dragRect.curX),
                  top: Math.min(dragRect.startY, dragRect.curY),
                  width: Math.abs(dragRect.curX - dragRect.startX),
                  height: Math.abs(dragRect.curY - dragRect.startY)
                }}
              />
            )}
          </div>
        )}
        <div className="pdf-page-badge">P.{pageNumber}</div>
      </div>
    )
  }
)
PdfPageView.displayName = 'PdfPageView'

export const PdfViewer = forwardRef<PdfViewerHandle, PdfViewerProps>(
  (
    {
      pdfDoc,
      docKey,
      docLabel,
      pagesText,
      annotations,
      onCommitAnnotations,
      onRequestSave,
      onRequestSaveAs,
      canUndo = false,
      canRedo = false,
      onUndo,
      onRedo,
      cleanLineBreaks,
      onTextSelected,
      onQuoteSelection,
      onAddHighlight,
      onDeleteHighlight,
      onRegionCaptured,
      onAskLatexFromImage,
      onPageChange,
      penPalette,
      onOpenPenColorSettings
    },
    ref
  ) => {
    const activePenColors = useMemo(
      () => (Array.isArray(penPalette) && penPalette.length > 0 ? penPalette : DEFAULT_PEN_PALETTE),
      [penPalette]
    )
    const highlights = annotations?.highlights || []
    const strokes = annotations?.strokes || []
    const notes = annotations?.notes || []
    const scrollContainerRef = useRef<HTMLDivElement | null>(null)
    const [scale, setScale] = useState(1.45)
    const [renderScale, setRenderScale] = useState(1.45)
    const scaleRef = useRef(1.45)
    const targetScaleRef = useRef(1.45)
    const zoomRafRef = useRef<number | null>(null)
    const zoomAnchorRef = useRef<ZoomAnchor | null>(null)
    const pendingAnchorSyncRef = useRef(false)
    const docKeyRef = useRef<string | undefined>(docKey)
    docKeyRef.current = docKey
    const [docEpoch, setDocEpoch] = useState(0)

    const [currentPage, setCurrentPage] = useState(1)
    const currentPageRef = useRef(1)
    const [pageInput, setPageInput] = useState('1')
    const [baseSize, setBaseSize] = useState<{ w: number; h: number }>({ w: 612, h: 792 })
    const [highlightedPage, setHighlightedPage] = useState<number | null>(null)
    const [toolMode, setToolMode] = useState<ToolMode>('select')
    const [eraserMode, setEraserMode] = useState<EraserMode>('manual')
    const [eraserRadius, setEraserRadius] = useState<number>(24)
    const [confirmClearStrokes, setConfirmClearStrokes] = useState(false)
    const [toolboxOpen, setToolboxOpen] = useState(false)
    const [penColor, setPenColor] = useState('#ef4444')
    const [penWidth, setPenWidth] = useState(2.8)
    const [quotePill, setQuotePill] = useState<{
      x: number
      y: number
      text: string
      page: number
      rects: PdfHighlightRect[]
    } | null>(null)
    const lastSelectionRef = useRef('')

    // 章节目录 / 批注 / 整篇笔记 三标签抽屉
    const [outlineOpen, setOutlineOpen] = useState(false)
    const [drawerTab, setDrawerTab] = useState<'outline' | 'highlights' | 'docNote'>('outline')
    const [annotFilter, setAnnotFilter] = useState<'all' | 'notes' | 'highlights'>('all')
    const [docNoteDraft, setDocNoteDraft] = useState('')
    const [outlineItems, setOutlineItems] = useState<PdfOutlineEntry[]>([])
    const [copiedAllHl, setCopiedAllHl] = useState(false)

    // 同步当前文档的整篇笔记草稿
    useEffect(() => {
      setDocNoteDraft(annotations?.docNote || '')
    }, [docKey, annotations?.docNote])

    // 钉住的图表对照小窗列表（可拖拽、可缩放、可折叠）
    const [pinnedFigures, setPinnedFigures] = useState<PinnedFigureItem[]>([])

    // 跳页历史（一键返回/前进）
    const backStackRef = useRef<number[]>([])
    const forwardStackRef = useRef<number[]>([])
    const [canGoBack, setCanGoBack] = useState(false)
    const [canGoForward, setCanGoForward] = useState(false)

    // PDF 正文内搜索浮条
    const [searchOpen, setSearchOpen] = useState(false)
    const [searchQuery, setSearchQuery] = useState('')
    const [activeMatchIdx, setActiveMatchIdx] = useState(0)
    const searchInputRef = useRef<HTMLInputElement | null>(null)

    // 参考文献 [41] 悬浮预览卡片 & Fig./Table 悬浮看图卡片
    const [refPopover, setRefPopover] = useState<{
      x: number
      y: number
      items: Array<{ num: number; text: string; page: number }>
    } | null>(null)
    const [figPopover, setFigPopover] = useState<{
      x: number
      y: number
      entry: FigureTableEntry
      imageDataUrl: string | null
      expanded: boolean
    } | null>(null)
    const pagePreviewCacheRef = useRef<Map<number, string>>(new Map())
    const [copiedRefNum, setCopiedRefNum] = useState<number | null>(null)
    const refHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

    useEffect(() => {
      currentPageRef.current = currentPage
    }, [currentPage])

    // 0 Token 本地构建参考文献索引与图表 (Fig./Table/Scheme) 索引
    const refLookup = useMemo(() => extractReferencesMap(pagesText || []), [pagesText])
    const figTableMap = useMemo(() => extractFigureTableMap(pagesText || []), [pagesText])

    // 0 Token 提取 PDF 原生书签或启发式章节目录
    useEffect(() => {
      if (!pdfDoc) {
        setOutlineItems([])
        return
      }
      let cancelled = false
      void extractPdfOutline(pdfDoc, pagesText).then((list) => {
        if (!cancelled) setOutlineItems(list)
      })
      return () => {
        cancelled = true
      }
    }, [pdfDoc, pagesText])

    // 跨全页检索匹配列表（供第 X/Y 处计数与上下跳转）
    const searchMatches = useMemo(() => {
      const q = searchQuery.trim()
      if (!q || !pagesText || pagesText.length === 0) return []
      const re = new RegExp(escapeRegExp(q), 'gi')
      const out: Array<{ page: number; occInPage: number }> = []
      for (const p of pagesText) {
        re.lastIndex = 0
        let occ = 0
        while (re.exec(p.text) !== null) {
          out.push({ page: p.page, occInPage: occ })
          occ += 1
          if (out.length >= 600) return out
        }
      }
      return out
    }, [searchQuery, pagesText])

    useEffect(() => {
      setActiveMatchIdx(0)
    }, [searchQuery, pdfDoc])

    // 停手稳定 260ms 后（且平滑缩放动画已到位）再触发后台双缓冲高清矢量重绘，滚轮连续滚动期间 0 卡顿
    useEffect(() => {
      scaleRef.current = scale
      if (Math.abs(targetScaleRef.current - scale) > 0.0025) return
      const timer = setTimeout(() => {
        setRenderScale(scale)
      }, 260)
      return () => clearTimeout(timer)
    }, [scale])

    useEffect(() => {
      return () => {
        if (zoomRafRef.current !== null) {
          cancelAnimationFrame(zoomRafRef.current)
        }
      }
    }, [])

    // 在浏览器真正绘制到屏幕前同步锚定鼠标焦点所在的精确页面相对位置，消除 1 帧上下跳动闪烁
    useLayoutEffect(() => {
      if (!pendingAnchorSyncRef.current) return
      pendingAnchorSyncRef.current = false
      const container = scrollContainerRef.current
      const anchor = zoomAnchorRef.current
      if (!container || !anchor) return

      const pageEl = container.querySelector<HTMLElement>(
        `[data-page-number="${anchor.pageNo}"]`
      )
      if (!pageEl) return

      const contRect = container.getBoundingClientRect()
      const pageRect = pageEl.getBoundingClientRect()

      const currentPointY = pageRect.top - contRect.top + anchor.relY * pageRect.height
      container.scrollTop += currentPointY - anchor.viewportOffsetY

      if (container.scrollWidth > container.clientWidth) {
        const currentPointX = pageRect.left - contRect.left + anchor.relX * pageRect.width
        container.scrollLeft += currentPointX - anchor.viewportOffsetX
      } else {
        container.scrollLeft = 0
      }
    }, [scale])

    // 捕获鼠标（或视口中心）当前指向的具体页码与页内归一化坐标
    const captureZoomAnchor = useCallback(
      (focalClientX?: number, focalClientY?: number, reuseIfSteady = false) => {
        const container = scrollContainerRef.current
        if (!container) return
        const contRect = container.getBoundingClientRect()
        const clientX = focalClientX ?? contRect.left + contRect.width / 2
        const clientY = focalClientY ?? contRect.top + contRect.height / 2

        if (
          reuseIfSteady &&
          zoomAnchorRef.current &&
          Math.abs(zoomAnchorRef.current.lastClientX - clientX) <= 6 &&
          Math.abs(zoomAnchorRef.current.lastClientY - clientY) <= 6
        ) {
          return
        }

        const pageNodes = container.querySelectorAll<HTMLElement>('[data-page-number]')
        let bestEl: HTMLElement | null = null
        let bestDist = Infinity

        pageNodes.forEach((el) => {
          const r = el.getBoundingClientRect()
          const dist = clientY < r.top ? r.top - clientY : clientY > r.bottom ? clientY - r.bottom : 0
          if (dist < bestDist) {
            bestDist = dist
            bestEl = el
          }
        })

        if (!bestEl) {
          zoomAnchorRef.current = null
          return
        }

        const targetEl = bestEl as HTMLElement
        const pRect = targetEl.getBoundingClientRect()
        const pageNo = Number(targetEl.dataset.pageNumber) || currentPage

        zoomAnchorRef.current = {
          pageNo,
          relX: pRect.width > 0 ? (clientX - pRect.left) / pRect.width : 0.5,
          relY: pRect.height > 0 ? (clientY - pRect.top) / pRect.height : 0.5,
          viewportOffsetX: clientX - contRect.left,
          viewportOffsetY: clientY - contRect.top,
          lastClientX: clientX,
          lastClientY: clientY
        }
      },
      [currentPage]
    )

    const startSmoothZoomAnimation = useCallback(() => {
      if (zoomRafRef.current !== null) return
      const step = () => {
        const cur = scaleRef.current
        const target = targetScaleRef.current
        const diff = target - cur
        if (Math.abs(diff) <= 0.0018) {
          zoomRafRef.current = null
          if (Math.abs(diff) > 0.0001) {
            scaleRef.current = target
            pendingAnchorSyncRef.current = true
            setScale(target)
          }
          zoomAnchorRef.current = null
          return
        }
        const next = cur + diff * 0.36
        scaleRef.current = next
        pendingAnchorSyncRef.current = true
        setScale(next)
        zoomRafRef.current = requestAnimationFrame(step)
      }
      zoomRafRef.current = requestAnimationFrame(step)
    }, [])

    // 以指定中心点（鼠标坐标或视口中心）60fps 丝滑插值缩放
    const applyZoom = useCallback(
      (
        nextScaleRaw: number,
        focalClientX?: number,
        focalClientY?: number,
        immediate = false
      ) => {
        const nextTarget = clampScale(nextScaleRaw)
        if (Math.abs(nextTarget - targetScaleRef.current) < 0.0015) return

        saveReadingScale(docKeyRef.current, nextTarget)
        setQuotePill(null)
        captureZoomAnchor(focalClientX, focalClientY, zoomRafRef.current !== null)
        targetScaleRef.current = nextTarget

        if (immediate || !scrollContainerRef.current) {
          if (zoomRafRef.current !== null) {
            cancelAnimationFrame(zoomRafRef.current)
            zoomRafRef.current = null
          }
          scaleRef.current = nextTarget
          pendingAnchorSyncRef.current = true
          setScale(nextTarget)
          return
        }

        startSmoothZoomAnimation()
      },
      [captureZoomAnchor, startSmoothZoomAnimation]
    )

    const fitToWidth = useCallback(
      (pagePointWidth?: number, clearSavedScale = false) => {
        const container = scrollContainerRef.current
        const w = pagePointWidth || baseSize.w
        if (!container || !w) return
        if (zoomRafRef.current !== null) {
          cancelAnimationFrame(zoomRafRef.current)
          zoomRafRef.current = null
        }
        zoomAnchorRef.current = null
        const available = Math.max(360, container.clientWidth - 44)
        const ideal = clampScale(available / w)
        scaleRef.current = ideal
        targetScaleRef.current = ideal
        setScale(ideal)
        setRenderScale(ideal)
        if (clearSavedScale) {
          saveReadingScale(docKeyRef.current, null)
        }
      },
      [baseSize.w]
    )

    const fitToWidthRef = useRef(fitToWidth)
    fitToWidthRef.current = fitToWidth
    const isRestoringProgressRef = useRef(false)
    const suppressProgressSaveUntilRef = useRef(0)
    const scrollSaveTimerRef = useRef<number | null>(null)

    useEffect(() => {
      if (!pdfDoc) return
      let cancelled = false
      const timers: number[] = []
      const rafIds: number[] = []

      // 切换文档期间锁定进度写入，避免第 1 页的 IntersectionObserver 把原阅读位置覆盖成第 1 页
      isRestoringProgressRef.current = true
      suppressProgressSaveUntilRef.current = Date.now() + 900
      suppressAutoHistoryUntilRef.current = Date.now() + 900

      setDocEpoch((n) => n + 1)
      backStackRef.current = []
      forwardStackRef.current = []
      setCanGoBack(false)
      setCanGoForward(false)
      setQuotePill(null)
      setRefPopover(null)
      setFigPopover(null)
      pagePreviewCacheRef.current.clear()

      const savedPos = loadReadingProgress(docKey)
      const savedPage = Math.min(pdfDoc.numPages, Math.max(1, savedPos.page))
      const savedOffset = savedPos.offsetRatio
      currentPageRef.current = savedPage
      setCurrentPage(savedPage)
      setPageInput(String(savedPage))
      onPageChange?.(savedPage)

      const applySavedScroll = () => {
        if (cancelled) return
        const scroller = scrollContainerRef.current
        if (!scroller) return
        if (savedPage > 1 || savedOffset > 0.005) {
          const el = scroller.querySelector<HTMLElement>(`[data-page-number="${savedPage}"]`)
          if (el) {
            const cRect = scroller.getBoundingClientRect()
            const eRect = el.getBoundingClientRect()
            const targetTop = Math.max(
              0,
              scroller.scrollTop + (eRect.top - cRect.top) + eRect.height * savedOffset - 14
            )
            scroller.scrollTo({ top: targetTop, behavior: 'auto' })
          }
        } else {
          scroller.scrollTo({ top: 0, behavior: 'auto' })
        }
      }

      pdfDoc
        .getPage(1)
        .then((p) => {
          if (cancelled) return
          const vp = p.getViewport({ scale: 1 })
          setBaseSize({ w: vp.width, h: vp.height })
          // 每个 PDF 文件（含同一条目下的原文 / 双语 / SI）独立记忆缩放比例；未手动缩放过的文件自动适应宽度
          if (typeof savedPos.scale === 'number') {
            if (zoomRafRef.current !== null) {
              cancelAnimationFrame(zoomRafRef.current)
              zoomRafRef.current = null
            }
            zoomAnchorRef.current = null
            const restoredScale = clampScale(savedPos.scale)
            scaleRef.current = restoredScale
            targetScaleRef.current = restoredScale
            setScale(restoredScale)
            setRenderScale(restoredScale)
          } else {
            fitToWidthRef.current(vp.width, false)
          }
          // 等 React 提交新页高后再精准恢复上次阅读页码与页内滚动位置
          rafIds.push(
            requestAnimationFrame(() => {
              rafIds.push(
                requestAnimationFrame(() => {
                  applySavedScroll()
                })
              )
            })
          )
          timers.push(
            window.setTimeout(() => {
              applySavedScroll()
            }, 120)
          )
          timers.push(
            window.setTimeout(() => {
              if (!cancelled) {
                isRestoringProgressRef.current = false
                suppressProgressSaveUntilRef.current = 0
              }
            }, 280)
          )
        })
        .catch(() => {
          if (!cancelled) {
            isRestoringProgressRef.current = false
            suppressProgressSaveUntilRef.current = 0
          }
        })

      return () => {
        cancelled = true
        timers.forEach((id) => window.clearTimeout(id))
        rafIds.forEach((id) => cancelAnimationFrame(id))
      }
    }, [pdfDoc, docKey])

    // 持续记录精确阅读位置（页码 + 页内相对偏移），切走文献前立刻落盘
    useEffect(() => {
      if (!pdfDoc || !docKey) return
      const container = scrollContainerRef.current
      if (!container) return

      const onScroll = () => {
        if (isRestoringProgressRef.current || Date.now() < suppressProgressSaveUntilRef.current) {
          return
        }
        if (scrollSaveTimerRef.current !== null) {
          window.clearTimeout(scrollSaveTimerRef.current)
        }
        scrollSaveTimerRef.current = window.setTimeout(() => {
          scrollSaveTimerRef.current = null
          if (isRestoringProgressRef.current || Date.now() < suppressProgressSaveUntilRef.current) {
            return
          }
          saveReadingProgress(
            docKey,
            captureCurrentReadingProgress(scrollContainerRef.current, currentPageRef.current)
          )
        }, 120)
      }

      container.addEventListener('scroll', onScroll, { passive: true })
      return () => {
        container.removeEventListener('scroll', onScroll)
        if (scrollSaveTimerRef.current !== null) {
          window.clearTimeout(scrollSaveTimerRef.current)
          scrollSaveTimerRef.current = null
        }
        if (!isRestoringProgressRef.current && Date.now() >= suppressProgressSaveUntilRef.current) {
          saveReadingProgress(
            docKey,
            captureCurrentReadingProgress(container, currentPageRef.current)
          )
        }
      }
    }, [pdfDoc, docKey])

    // 监听 Ctrl + 鼠标滚轮 放大缩小（鼠标离散滚轮走 60fps 阻尼插值，触控板微步进走直驱）
    useEffect(() => {
      const container = scrollContainerRef.current
      if (!container) return

      const onWheel = (e: WheelEvent) => {
        if (!e.ctrlKey && !e.metaKey) return
        e.preventDefault()
        e.stopPropagation()
        if (!pdfDoc) return

        const isTrackpadMicroPinch = Math.abs(e.deltaY) < 28 && e.deltaMode === 0
        const factor = isTrackpadMicroPinch
          ? Math.exp(-e.deltaY * 0.01)
          : e.deltaY < 0
            ? 1.12
            : 1 / 1.12

        applyZoom(targetScaleRef.current * factor, e.clientX, e.clientY, isTrackpadMicroPinch)
      }

      container.addEventListener('wheel', onWheel, { passive: false })
      return () => container.removeEventListener('wheel', onWheel)
    }, [pdfDoc, applyZoom])

    const suppressAutoHistoryUntilRef = useRef<number>(0)

    const jumpToPage = useCallback(
      (targetPage: number, recordHistory = true) => {
        if (!pdfDoc) return
        const clamped = Math.max(1, Math.min(pdfDoc.numPages, targetPage))
        const container = scrollContainerRef.current
        if (!container) return

        const prevPage = currentPageRef.current
        setFigPopover(null)
        setRefPopover(null)
        if (recordHistory && prevPage !== clamped) {
          if (backStackRef.current[backStackRef.current.length - 1] !== prevPage) {
            backStackRef.current.push(prevPage)
            if (backStackRef.current.length > 40) backStackRef.current.shift()
          }
          forwardStackRef.current = []
          setCanGoBack(backStackRef.current.length > 0)
          setCanGoForward(false)
        }

        // 抑制平滑滚动期间 IntersectionObserver 触发的误压栈，并取消可能仍在排队的初始恢复锁
        isRestoringProgressRef.current = false
        suppressAutoHistoryUntilRef.current = Date.now() + 950

        const el = container.querySelector<HTMLElement>(`[data-page-number="${clamped}"]`)
        if (el) {
          const cRect = container.getBoundingClientRect()
          const eRect = el.getBoundingClientRect()
          container.scrollTo({
            top: Math.max(0, container.scrollTop + (eRect.top - cRect.top) - 14),
            behavior: 'smooth'
          })
          currentPageRef.current = clamped
          setCurrentPage(clamped)
          setPageInput(String(clamped))
          saveReadingProgress(docKey, { page: clamped, offsetRatio: 0 })
          setHighlightedPage(clamped)
          setTimeout(() => {
            setHighlightedPage((cur) => (cur === clamped ? null : cur))
          }, 1600)
        }
      },
      [pdfDoc, docKey]
    )

    const handleNavBack = useCallback(() => {
      let target: number | undefined
      while (backStackRef.current.length > 0) {
        const candidate = backStackRef.current.pop()!
        if (candidate !== currentPageRef.current) {
          target = candidate
          break
        }
      }
      setCanGoBack(backStackRef.current.length > 0)
      if (target === undefined) return
      if (forwardStackRef.current[forwardStackRef.current.length - 1] !== currentPageRef.current) {
        forwardStackRef.current.push(currentPageRef.current)
      }
      setCanGoForward(true)
      jumpToPage(target, false)
    }, [jumpToPage])

    const handleNavForward = useCallback(() => {
      let target: number | undefined
      while (forwardStackRef.current.length > 0) {
        const candidate = forwardStackRef.current.pop()!
        if (candidate !== currentPageRef.current) {
          target = candidate
          break
        }
      }
      setCanGoForward(forwardStackRef.current.length > 0)
      if (target === undefined) return
      if (backStackRef.current[backStackRef.current.length - 1] !== currentPageRef.current) {
        backStackRef.current.push(currentPageRef.current)
      }
      setCanGoBack(true)
      jumpToPage(target, false)
    }, [jumpToPage])

    // 支持键盘 Ctrl+S 保存批注、Ctrl+Shift+S 另存为、Ctrl+F 打开正文搜索、Alt+←/→ 跳转返回前进、Ctrl+'+'/'-'/'0' 缩放
    useEffect(() => {
      const onKeyDown = (e: KeyboardEvent) => {
        if (!pdfDoc) return
        if (e.key === 'Escape' && toolMode !== 'select') {
          setToolMode('select')
          return
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          e.preventDefault()
          if (e.shiftKey) {
            onRequestSaveAs?.()
          } else {
            onRequestSave?.()
          }
          return
        }
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'f') {
          e.preventDefault()
          setSearchOpen(true)
          setTimeout(() => {
            searchInputRef.current?.focus()
            searchInputRef.current?.select()
          }, 20)
          return
        }
        if (e.altKey && e.key === 'ArrowLeft') {
          e.preventDefault()
          handleNavBack()
          return
        }
        if (e.altKey && e.key === 'ArrowRight') {
          e.preventDefault()
          handleNavForward()
          return
        }
        if (!e.ctrlKey && !e.metaKey) return
        const tag = (e.target as HTMLElement | null)?.tagName
        if (tag === 'INPUT' || tag === 'TEXTAREA') return

        if (e.key === '=' || e.key === '+') {
          e.preventDefault()
          applyZoom(targetScaleRef.current * 1.15)
        } else if (e.key === '-') {
          e.preventDefault()
          applyZoom(targetScaleRef.current / 1.15)
        } else if (e.key === '0') {
          e.preventDefault()
          fitToWidth(undefined, true)
        }
      }
      window.addEventListener('keydown', onKeyDown)
      return () => window.removeEventListener('keydown', onKeyDown)
    }, [
      pdfDoc,
      toolMode,
      applyZoom,
      fitToWidth,
      handleNavBack,
      handleNavForward,
      onRequestSave,
      onRequestSaveAs
    ])

    const stepSearchMatch = useCallback(
      (delta: number) => {
        if (searchMatches.length === 0) return
        setActiveMatchIdx((prev) => {
          const next = (prev + delta + searchMatches.length) % searchMatches.length
          const hit = searchMatches[next]
          if (hit && hit.page !== currentPageRef.current) {
            jumpToPage(hit.page, true)
          }
          return next
        })
      },
      [searchMatches, jumpToPage]
    )

    // 搜索词变更后自动跳到第一个命中页
    useEffect(() => {
      if (!searchOpen || searchMatches.length === 0) return
      const firstHit = searchMatches[0]
      if (firstHit && firstHit.page !== currentPageRef.current) {
        jumpToPage(firstHit.page, false)
      }
    }, [searchMatches, searchOpen]) // eslint-disable-line react-hooks/exhaustive-deps

    const addPinnedFigure = useCallback(
      (dataUrl: string, page: number) => {
        setPinnedFigures((prev) => {
          const offset = (prev.length % 4) * 24
          return [
            ...prev,
            {
              id: `pin-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
              dataUrl,
              page,
              docLabel,
              x: 24 + offset,
              y: 18 + offset,
              width: 390,
              collapsed: false
            }
          ]
        })
      },
      [docLabel]
    )

    useImperativeHandle(ref, () => ({
      scrollToPage: (p: number) => jumpToPage(p, true),
      pinExternalImage: (img: string, p: number) => addPinnedFigure(img, p)
    }))

    const handleVisiblePage = useCallback(
      (page: number) => {
        if (isRestoringProgressRef.current || Date.now() < suppressProgressSaveUntilRef.current) {
          return
        }
        const prev = currentPageRef.current
        // 仅在非程序跳页期间，用户手动大幅拖动滚动条跨度 >= 4 页时才压入返回栈
        if (
          Date.now() > suppressAutoHistoryUntilRef.current &&
          prev > 0 &&
          Math.abs(page - prev) >= 4
        ) {
          const stack = backStackRef.current
          if (stack[stack.length - 1] !== prev) {
            stack.push(prev)
            if (stack.length > 30) stack.shift()
            forwardStackRef.current = []
            setCanGoBack(true)
            setCanGoForward(false)
          }
        }
        currentPageRef.current = page
        setCurrentPage(page)
        setPageInput(String(page))
        saveReadingProgress(
          docKey,
          captureCurrentReadingProgress(scrollContainerRef.current, page)
        )
        onPageChange?.(page)
      },
      [docKey, onPageChange]
    )

    // 鼠标悬停正文中的 [41] / [8–10] 或 Fig. 3 / Table 1 时，跨相邻 span 拼接同行文字并 0 Token 悬浮预览
    const handleStageMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
      if (toolMode !== 'select') return
      if (refLookup.entries.size === 0 && figTableMap.size === 0) return
      const target = e.target as HTMLElement | null
      if (!target) return
      if (target.closest('.ref-hover-popover') || target.closest('.fig-hover-popover')) {
        if (refHideTimerRef.current) {
          clearTimeout(refHideTimerRef.current)
          refHideTimerRef.current = null
        }
        return
      }

      // 若悬停在蓝色 PDF 内部链接（如 [8–10]）上，透过位置拾取底下的 textLayer span
      let spanEl: HTMLElement | null = null
      if (target.tagName === 'SPAN' && target.closest('.textLayer')) {
        spanEl = target
      } else if (target.classList.contains('pdf-annot-link')) {
        const pageShell = target.closest('.pdf-page-shell')
        const linkRect = target.getBoundingClientRect()
        const cx = linkRect.left + linkRect.width / 2
        const cy = linkRect.top + linkRect.height / 2
        if (pageShell) {
          const spans = pageShell.querySelectorAll<HTMLElement>('.textLayer span')
          for (const sp of Array.from(spans)) {
            const r = sp.getBoundingClientRect()
            if (cx >= r.left - 4 && cx <= r.right + 4 && cy >= r.top - 4 && cy <= r.bottom + 4) {
              spanEl = sp
              break
            }
          }
        }
      }

      if (spanEl) {
        // 把同行左右各最多 4 个相邻 span 拼在一起，彻底解决 PDF.js 把 [8–10] 拆成 "[", "8", "–", "10", "]" 五个独立 span 的问题
        const baseRect = spanEl.getBoundingClientRect()
        const lineSpans: HTMLElement[] = [spanEl]
        let cur: Element | null = spanEl.previousElementSibling
        for (let i = 0; i < 4 && cur; i++) {
          if (cur instanceof HTMLElement && cur.tagName === 'SPAN') {
            const r = cur.getBoundingClientRect()
            if (Math.abs(r.top - baseRect.top) < 8) {
              lineSpans.unshift(cur)
            } else break
          }
          cur = cur.previousElementSibling
        }
        cur = spanEl.nextElementSibling
        for (let i = 0; i < 4 && cur; i++) {
          if (cur instanceof HTMLElement && cur.tagName === 'SPAN') {
            const r = cur.getBoundingClientRect()
            if (Math.abs(r.top - baseRect.top) < 8) {
              lineSpans.push(cur)
            } else break
          }
          cur = cur.nextElementSibling
        }

        let targetOffsetStart = 0
        let targetOffsetEnd = 0
        let combined = ''
        for (const sp of lineSpans) {
          const t = sp.textContent || ''
          if (sp === spanEl) {
            targetOffsetStart = combined.length
            targetOffsetEnd = combined.length + t.length
          }
          combined += t
        }

        const bracketRe = /\[(\d{1,3}(?:\s*[,–—−\-]\s*\d{1,3})*)\]/g
        let matchedInside: string | null = null
        let m: RegExpExecArray | null
        while ((m = bracketRe.exec(combined)) !== null) {
          const mStart = m.index
          const mEnd = m.index + m[0].length
          if (targetOffsetEnd > mStart && targetOffsetStart < mEnd) {
            matchedInside = m[1]
            break
          }
        }

        if (matchedInside) {
          const nums: number[] = []
          for (const part of matchedInside.split(',')) {
            const range = part.trim().split(/[–—−\-]/)
            if (range.length === 2) {
              const a = parseInt(range[0].trim(), 10)
              const b = parseInt(range[1].trim(), 10)
              if (!Number.isNaN(a) && !Number.isNaN(b) && b >= a && b - a <= 6) {
                for (let k = a; k <= b; k++) nums.push(k)
              }
            } else {
              const n = parseInt(part.trim(), 10)
              if (!Number.isNaN(n)) nums.push(n)
            }
          }
          const found = nums
            .slice(0, 4)
            .map((n) => {
              const entry = refLookup.entries.get(n)
              return entry ? { num: n, text: entry.text, page: entry.page } : null
            })
            .filter((x): x is { num: number; text: string; page: number } => Boolean(x))

          if (found.length > 0 && scrollContainerRef.current) {
            if (refHideTimerRef.current) {
              clearTimeout(refHideTimerRef.current)
              refHideTimerRef.current = null
            }
            const stageRect = scrollContainerRef.current.getBoundingClientRect()
            const x = Math.max(12, Math.min(stageRect.width - 370, baseRect.left - stageRect.left))
            const preferTop = baseRect.top - stageRect.top - 12
            const y = preferTop > 130 ? preferTop : baseRect.bottom - stageRect.top + 8
            setFigPopover(null)
            setRefPopover({ x, y, items: found })
            return
          }
        }

        // 检查是否悬停在 Fig. 3 / Figure 2 / Table 1 / Scheme 1 上（sioyek / pdf-scholar 同款悬浮看图）
        if (figTableMap.size > 0 && pdfDoc) {
          const figRe = /\b(Fig(?:ure)?\.?|Table|Scheme)\s*(S?\d+)(?:[a-z]|\([a-z]\))?/gi
          let fm: RegExpExecArray | null
          let hitEntry: FigureTableEntry | null = null
          while ((fm = figRe.exec(combined)) !== null) {
            const mStart = fm.index
            const mEnd = fm.index + fm[0].length
            if (targetOffsetEnd > mStart && targetOffsetStart < mEnd) {
              const rk = fm[1].toLowerCase()
              const kind = rk.startsWith('fig') ? 'fig' : rk.startsWith('tab') ? 'table' : 'scheme'
              const key = `${kind}:${fm[2].toUpperCase()}`
              hitEntry = figTableMap.get(key) || null
              break
            }
          }

          if (hitEntry && scrollContainerRef.current) {
            // 如果已经在同一页且正在看图注本身则不必遮挡；跨页或引用处悬停时立即弹出高清预览
            const hoveredPageEl = spanEl.closest<HTMLElement>('[data-page-number]')
            const hoveredPageNo = Number(hoveredPageEl?.dataset.pageNumber) || currentPageRef.current
            if (hitEntry.page !== hoveredPageNo || !combined.trim().startsWith(hitEntry.label)) {
              if (refHideTimerRef.current) {
                clearTimeout(refHideTimerRef.current)
                refHideTimerRef.current = null
              }
              const stageRect = scrollContainerRef.current.getBoundingClientRect()
              const x = Math.max(12, Math.min(stageRect.width - 280, baseRect.left - stageRect.left))
              const y = Math.max(10, Math.min(stageRect.height - 46, baseRect.bottom - stageRect.top + 8))
              const cachedImg = pagePreviewCacheRef.current.get(hitEntry.page) || null
              const entrySnap = hitEntry
              setRefPopover(null)
              setFigPopover((prev) =>
                prev && prev.entry.key === entrySnap.key
                  ? prev
                  : { x, y, entry: entrySnap, imageDataUrl: cachedImg, expanded: false }
              )
              return
            }
          }
        }
      }

      if ((refPopover || figPopover) && !refHideTimerRef.current) {
        refHideTimerRef.current = setTimeout(() => {
          setRefPopover(null)
          setFigPopover(null)
          refHideTimerRef.current = null
        }, 240)
      }
    }

    const handleContainerMouseUp = () => {
      if (toolMode !== 'select') return
      setTimeout(() => {
        const sel = window.getSelection()
        if (!sel || sel.isCollapsed) {
          setQuotePill(null)
          return
        }
        const raw = sel.toString()
        if (!raw || raw.trim().length < 2) {
          setQuotePill(null)
          return
        }

        const anchorNode = sel.anchorNode
        if (
          anchorNode &&
          scrollContainerRef.current &&
          !scrollContainerRef.current.contains(anchorNode)
        ) {
          return
        }

        const cleaned = cleanPdfSelection(raw, cleanLineBreaks)
        if (!cleaned) return

        let selPage = currentPage
        let pageEl: HTMLElement | null = null
        let node: Node | null = anchorNode
        while (node && node !== scrollContainerRef.current) {
          if (node instanceof HTMLElement && node.dataset.pageNumber) {
            selPage = Number(node.dataset.pageNumber) || currentPage
            pageEl = node
            break
          }
          node = node.parentNode
        }

        // 计算选区在该页内的归一化百分比矩形，供荧光笔高亮一键落盘
        const normRects: PdfHighlightRect[] = []
        if (sel.rangeCount > 0 && pageEl) {
          const range = sel.getRangeAt(0)
          const pageRect = pageEl.getBoundingClientRect()
          if (pageRect.width > 0 && pageRect.height > 0) {
            const clientRects = Array.from(range.getClientRects())
            for (const r of clientRects) {
              if (r.width < 2 || r.height < 2) continue
              // 过滤跨页溢出矩形
              if (r.bottom < pageRect.top || r.top > pageRect.bottom) continue
              const leftPct = Math.max(0, Math.min(100, ((r.left - pageRect.left) / pageRect.width) * 100))
              const topPct = Math.max(0, Math.min(100, ((r.top - pageRect.top) / pageRect.height) * 100))
              const widthPct = Math.max(0.5, Math.min(100 - leftPct, (r.width / pageRect.width) * 100))
              const heightPct = Math.max(0.5, Math.min(100 - topPct, (r.height / pageRect.height) * 100))
              normRects.push({ leftPct, topPct, widthPct, heightPct })
            }
          }
        }

        // 在选区右上角偏上方定位极小巧的「4色荧光笔 + ❝ 引用提问」浮动条
        if (sel.rangeCount > 0 && scrollContainerRef.current) {
          const rangeRect = sel.getRangeAt(0).getBoundingClientRect()
          const contRect = scrollContainerRef.current.getBoundingClientRect()
          if (rangeRect.width > 0 || rangeRect.height > 0) {
            const x = Math.max(12, Math.min(contRect.width - 210, rangeRect.right - contRect.left - 110))
            const y = Math.max(6, rangeRect.top - contRect.top - 34)
            setQuotePill({ x, y, text: cleaned, page: selPage, rects: normRects })
          }
        }

        if (cleaned === lastSelectionRef.current) return
        lastSelectionRef.current = cleaned
        onTextSelected(cleaned, selPage)
      }, 20)
    }

    const handlePageCaptured = useCallback(
      (dataUrl: string, p: number) => {
        if (toolMode === 'pin') {
          addPinnedFigure(dataUrl, p)
          setToolMode('select')
          return
        }
        setToolMode('select')
        onRegionCaptured(dataUrl, p)
      },
      [toolMode, addPinnedFigure, onRegionCaptured]
    )

    const handleAddStroke = useCallback(
      (st: PdfStrokeItem) => {
        onCommitAnnotations?.((prev) => ({ ...prev, strokes: [...prev.strokes, st] }), true)
      },
      [onCommitAnnotations]
    )

    const handleDeleteStroke = useCallback(
      (id: string) => {
        onCommitAnnotations?.(
          (prev) => ({ ...prev, strokes: prev.strokes.filter((s) => s.id !== id) }),
          true
        )
      },
      [onCommitAnnotations]
    )

    const handleDeleteStrokes = useCallback(
      (ids: string[]) => {
        if (ids.length === 0) return
        const idSet = new Set(ids)
        onCommitAnnotations?.(
          (prev) => ({ ...prev, strokes: prev.strokes.filter((s) => !idSet.has(s.id)) }),
          true
        )
      },
      [onCommitAnnotations]
    )

    const handleClearAllStrokes = useCallback(() => {
      if (strokes.length === 0) return
      onCommitAnnotations?.((prev) => ({ ...prev, strokes: [] }), true)
      setConfirmClearStrokes(false)
    }, [onCommitAnnotations, strokes.length])

    const handleCommitDocNote = useCallback(
      (nextText: string) => {
        if (nextText === (annotations?.docNote || '')) return
        onCommitAnnotations?.((prev) => ({ ...prev, docNote: nextText }), true)
      },
      [onCommitAnnotations, annotations?.docNote]
    )

    const handleAddNote = useCallback(
      (nt: PdfNoteItem) => {
        onCommitAnnotations?.((prev) => ({ ...prev, notes: [...prev.notes, nt] }), true)
        setToolMode('select')
      },
      [onCommitAnnotations]
    )

    const handleUpdateNote = useCallback(
      (id: string, patch: Partial<PdfNoteItem>, recordHistory = true) => {
        onCommitAnnotations?.(
          (prev) => ({
            ...prev,
            notes: prev.notes.map((n) => (n.id === id ? { ...n, ...patch } : n))
          }),
          recordHistory
        )
      },
      [onCommitAnnotations]
    )

    const handleDeleteNote = useCallback(
      (id: string) => {
        onCommitAnnotations?.(
          (prev) => ({ ...prev, notes: prev.notes.filter((n) => n.id !== id) }),
          true
        )
      },
      [onCommitAnnotations]
    )

    const strokesByPage = useMemo(() => {
      const map = new Map<number, PdfStrokeItem[]>()
      for (const s of strokes) {
        const list = map.get(s.page) || []
        list.push(s)
        map.set(s.page, list)
      }
      return map
    }, [strokes])

    const { notesByPage, noteIndexById } = useMemo(() => {
      const map = new Map<number, PdfNoteItem[]>()
      const sorted = [...notes].sort((a, b) => a.page - b.page || a.createdAt - b.createdAt)
      const idxMap = new Map<string, number>()
      sorted.forEach((n, idx) => {
        idxMap.set(n.id, idx + 1)
        const list = map.get(n.page) || []
        list.push(n)
        map.set(n.page, list)
      })
      return { notesByPage: map, noteIndexById: idxMap }
    }, [notes])

    const handleStartDragPinned = (id: string, e: React.MouseEvent) => {
      e.preventDefault()
      const target = pinnedFigures.find((f) => f.id === id)
      if (!target) return
      const startX = e.clientX
      const startY = e.clientY
      const origX = target.x
      const origY = target.y

      const onMove = (ev: MouseEvent) => {
        const nx = Math.max(6, origX + (ev.clientX - startX))
        const ny = Math.max(6, origY + (ev.clientY - startY))
        setPinnedFigures((prev) => prev.map((f) => (f.id === id ? { ...f, x: nx, y: ny } : f)))
      }
      const onUp = () => {
        window.removeEventListener('mousemove', onMove)
        window.removeEventListener('mouseup', onUp)
      }
      window.addEventListener('mousemove', onMove)
      window.addEventListener('mouseup', onUp)
    }

    const handleStartResizePinned = (id: string, e: React.MouseEvent) => {
      e.preventDefault()
      e.stopPropagation()
      const target = pinnedFigures.find((f) => f.id === id)
      if (!target) return
      const startX = e.clientX
      const origWidth = target.width
      const maxWidth = Math.min(
        960,
        Math.max(420, (scrollContainerRef.current?.clientWidth || 1000) - 24)
      )

      const onMove = (ev: MouseEvent) => {
        const nextWidth = Math.max(220, Math.min(maxWidth, Math.round(origWidth + (ev.clientX - startX))))
        setPinnedFigures((prev) => prev.map((f) => (f.id === id ? { ...f, width: nextWidth } : f)))
      }
      const onUp = () => {
        window.removeEventListener('mousemove', onMove)
        window.removeEventListener('mouseup', onUp)
      }
      window.addEventListener('mousemove', onMove)
      window.addEventListener('mouseup', onUp)
    }

    const highlightsByPage = useMemo(() => {
      const map = new Map<number, PdfHighlightItem[]>()
      for (const hl of highlights) {
        const list = map.get(hl.page) || []
        list.push(hl)
        map.set(hl.page, list)
      }
      return map
    }, [highlights])

    const handleCopyAllHighlights = async () => {
      if (highlights.length === 0 && notes.length === 0) return
      const parts: string[] = []
      if (highlights.length > 0) {
        const sorted = [...highlights].sort((a, b) => a.page - b.page || a.createdAt - b.createdAt)
        parts.push(
          ...sorted.map((h) => `- **[${h.docLabel} P.${h.page}]** ${h.text}`)
        )
      }
      if (notes.length > 0) {
        const sortedN = [...notes]
          .filter((n) => n.text.trim())
          .sort((a, b) => a.page - b.page || a.createdAt - b.createdAt)
        parts.push(...sortedN.map((n) => `- **[笔记 P.${n.page}]** ${n.text.trim()}`))
      }
      await navigator.clipboard.writeText(parts.join('\n'))
      setCopiedAllHl(true)
      setTimeout(() => setCopiedAllHl(false), 1500)
    }

    const totalAnnotCount = highlights.length + notes.length
    const numPages = pdfDoc?.numPages || 0
    const activeMatch = searchMatches[activeMatchIdx] || null

    return (
      <div className="pdf-viewer-root">
        {/* 精简主工具栏：仅在打开 PDF 后显示，窄屏自动换行避免工具箱被截断 */}
        {pdfDoc && (
        <div className="pdf-toolbar">
          <div className="pdf-toolbar-group">
            <button
              className={`icon-btn hl-toolbar-btn ${outlineOpen ? 'panel-toggle-on' : ''}`}
              disabled={!pdfDoc}
              onClick={() => setOutlineOpen((v) => !v)}
              title={`展开/收起「目录 · 批注 · 整篇笔记」抽屉（目录 ${outlineItems.length} 项 / 批注 ${totalAnnotCount} 条）`}
            >
              <ListTree size={15} />
              {totalAnnotCount > 0 && <span className="hl-count-dot">{totalAnnotCount}</span>}
            </button>
            <div className="nav-jump-pills">
              <button
                type="button"
                className={`jump-back-pill ${canGoBack ? 'ready' : 'idle'}`}
                disabled={!pdfDoc || !canGoBack}
                onClick={handleNavBack}
                title="返回上一浏览位置 (Alt + ←)"
              >
                <ArrowLeft size={12} />
                <span>返回</span>
              </button>
              <button
                type="button"
                className={`jump-back-pill ${canGoForward ? 'ready' : 'idle'}`}
                disabled={!pdfDoc || !canGoForward}
                onClick={handleNavForward}
                title="前进到下一浏览位置 (Alt + →)"
              >
                <span>前进</span>
                <ArrowRight size={12} />
              </button>
            </div>

            <span className="pdf-doc-pill">{docLabel}</span>
            <button
              className="icon-btn"
              disabled={!pdfDoc || currentPage <= 1}
              onClick={() => jumpToPage(currentPage - 1, false)}
              title="上一页"
            >
              <ChevronLeft size={16} />
            </button>
            <div className="page-indicator">
              <input
                type="text"
                value={pageInput}
                disabled={!pdfDoc}
                onChange={(e) => setPageInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    const n = parseInt(pageInput, 10)
                    if (!Number.isNaN(n)) jumpToPage(n, true)
                  }
                }}
              />
              <span>/ {numPages || '-'}</span>
            </div>
            <button
              className="icon-btn"
              disabled={!pdfDoc || currentPage >= numPages}
              onClick={() => jumpToPage(currentPage + 1, false)}
              title="下一页"
            >
              <ChevronRight size={16} />
            </button>
          </div>

          <div className="pdf-toolbar-group">
            <button
              className="icon-btn"
              disabled={!pdfDoc}
              onClick={() => applyZoom(targetScaleRef.current / 1.15)}
              title="缩小 (Ctrl + 滚轮下 / Ctrl + -)"
            >
              <ZoomOut size={15} />
            </button>
            <button
              type="button"
              className="zoom-label zoom-reset-btn"
              disabled={!pdfDoc}
              onClick={() => applyZoom(1.4)}
              title="点击重置缩放为 140%（按住 Ctrl + 滚轮可自由无级缩放）"
            >
              {Math.round(scale * 100)}%
            </button>
            <button
              className="icon-btn"
              disabled={!pdfDoc}
              onClick={() => applyZoom(targetScaleRef.current * 1.15)}
              title="放大 (Ctrl + 滚轮上 / Ctrl + +)"
            >
              <ZoomIn size={15} />
            </button>
            <button
              className="icon-btn"
              disabled={!pdfDoc}
              onClick={() => fitToWidth(undefined, true)}
              title="适应阅读区页宽 (Ctrl + 0)"
            >
              <Maximize2 size={14} />
            </button>
            <button
              className={`icon-btn ${searchOpen ? 'panel-toggle-on' : ''}`}
              disabled={!pdfDoc}
              onClick={() => {
                setSearchOpen((v) => !v)
                setTimeout(() => {
                  searchInputRef.current?.focus()
                  searchInputRef.current?.select()
                }, 20)
              }}
              title="PDF 正文内搜索关键词 (Ctrl + F)"
            >
              <Search size={15} />
            </button>

            <div className="toolbar-divider" />

            <button
              type="button"
              className={`tool-pill-btn toolbox-trigger-btn ${toolboxOpen || toolMode !== 'select' ? 'active' : ''}`}
              disabled={!pdfDoc}
              onClick={() => setToolboxOpen((v) => !v)}
              title="展开/收起阅读工具箱（画笔、页内笔记、整篇笔记、橡皮、撤销/重做、钉图、框选问图）"
            >
              <Wrench size={13} />
              <span>工具箱</span>
              {toolMode !== 'select' && <span className="toolbox-active-dot" />}
            </button>
          </div>
        </div>
        )}

        {/* 折叠式「工具箱」收纳条：把画笔、写笔记、橡皮、Word式撤销/重做、钉图、框选问图、护眼全部收纳于此 */}
        {toolboxOpen && pdfDoc && (
          <div className="pdf-toolbox-bar">
            <div className="toolbox-group">
              <button
                type="button"
                className={`tb-btn ${toolMode === 'select' ? 'active' : ''}`}
                onClick={() => setToolMode('select')}
                title="正常划词翻译、点击链接与选择文字 (Esc)"
              >
                <MousePointer2 size={13} />
                <span>指针</span>
              </button>
              <button
                type="button"
                className={`tb-btn ${toolMode === 'pen' ? 'active' : ''}`}
                onClick={() => setToolMode((m) => (m === 'pen' ? 'select' : 'pen'))}
                title="自由画笔：直接在 PDF 上手写圈画（不改原文件）"
              >
                <PenTool size={13} />
                <span>画笔</span>
              </button>
              {toolMode === 'pen' && (
                <div className="tb-pen-options">
                  {activePenColors.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      className={`tb-color-dot ${penColor.toLowerCase() === hex.toLowerCase() ? 'selected' : ''}`}
                      style={{ background: hex }}
                      onClick={() => setPenColor(hex)}
                      title={`画笔颜色 ${hex}`}
                    />
                  ))}
                  {onOpenPenColorSettings && (
                    <button
                      type="button"
                      className="tb-color-gear-btn"
                      onClick={onOpenPenColorSettings}
                      title="在设置中增删或自定义画笔颜色"
                    >
                      <SlidersHorizontal size={11} />
                    </button>
                  )}
                  {PEN_WIDTHS.map((w) => (
                    <button
                      key={w.val}
                      type="button"
                      className={`tb-size-btn ${penWidth === w.val ? 'selected' : ''}`}
                      onClick={() => setPenWidth(w.val)}
                    >
                      {w.label}
                    </button>
                  ))}
                </div>
              )}
              <button
                type="button"
                className={`tb-btn ${toolMode === 'note' ? 'active' : ''}`}
                onClick={() => setToolMode((m) => (m === 'note' ? 'select' : 'note'))}
                title="页内便签：点击 PDF 任意位置写笔记，写完自动折叠为小标签"
              >
                <StickyNote size={13} />
                <span>页内笔记</span>
              </button>
              <button
                type="button"
                className={`tb-btn ${outlineOpen && drawerTab === 'docNote' ? 'active' : ''}`}
                onClick={() => {
                  if (outlineOpen && drawerTab === 'docNote') {
                    setOutlineOpen(false)
                  } else {
                    setDrawerTab('docNote')
                    setOutlineOpen(true)
                  }
                }}
                title="整篇笔记：针对当前文献整体写总结与想法，不标画在 PDF 页面上"
              >
                <NotebookPen size={13} />
                <span>整篇笔记</span>
              </button>
              <button
                type="button"
                className={`tb-btn ${toolMode === 'eraser' ? 'active' : ''}`}
                onClick={() => {
                  setToolMode((m) => (m === 'eraser' ? 'select' : 'eraser'))
                  setConfirmClearStrokes(false)
                }}
                title="画笔橡皮：仅擦除画笔笔迹，支持手动擦除、框选擦除与全部擦除"
              >
                <Eraser size={13} />
                <span>橡皮</span>
              </button>
              {toolMode === 'eraser' && (
                <div className="tb-eraser-options">
                  <button
                    type="button"
                    className={`tb-size-btn ${eraserMode === 'manual' ? 'selected' : ''}`}
                    onClick={() => {
                      setEraserMode('manual')
                      setConfirmClearStrokes(false)
                    }}
                    title="手动涂抹擦除画笔（圆环范围与判定完全一致）"
                  >
                    手动擦除
                  </button>
                  {eraserMode === 'manual' &&
                    ERASER_SIZES.map((sz) => (
                      <button
                        key={sz.val}
                        type="button"
                        className={`tb-size-btn ${eraserRadius === sz.val ? 'selected' : ''}`}
                        onClick={() => setEraserRadius(sz.val)}
                        title={`手动橡皮半径：${sz.val}px（直径 ${sz.val * 2}px）`}
                      >
                        {sz.label}
                      </button>
                    ))}
                  <button
                    type="button"
                    className={`tb-size-btn ${eraserMode === 'box' ? 'selected' : ''}`}
                    onClick={() => {
                      setEraserMode('box')
                      setConfirmClearStrokes(false)
                    }}
                    title="框选一块区域，松手擦除框内全部画笔（Ctrl+Z 可一键撤回）"
                  >
                    <SquareDashedMousePointer size={11} />
                    <span>框选擦除</span>
                  </button>
                  <button
                    type="button"
                    className={`tb-size-btn danger ${confirmClearStrokes ? 'confirming' : ''}`}
                    disabled={strokes.length === 0}
                    onClick={() => {
                      if (confirmClearStrokes) {
                        handleClearAllStrokes()
                      } else {
                        setConfirmClearStrokes(true)
                        setTimeout(() => setConfirmClearStrokes(false), 3500)
                      }
                    }}
                    title="清空当前文档全部画笔笔迹（不影响便签与荧光笔，Ctrl+Z 可撤回）"
                  >
                    {confirmClearStrokes ? `确认清空(${strokes.length})` : '全部擦除'}
                  </button>
                </div>
              )}
            </div>

            <div className="toolbar-divider" />

            <div className="toolbox-group">
              <button
                type="button"
                className={`tb-btn ${toolMode === 'pin' ? 'active' : ''}`}
                onClick={() => setToolMode((m) => (m === 'pin' ? 'select' : 'pin'))}
                title="框选任意 Fig./Table 钉在角落悬浮对照阅读"
              >
                <Pin size={13} />
                <span>钉图</span>
              </button>
              <button
                type="button"
                className={`tb-btn ${toolMode === 'ask' ? 'active' : ''}`}
                onClick={() => setToolMode((m) => (m === 'ask' ? 'select' : 'ask'))}
                title="框选图表或公式发给 AI 解读 / 一键转 LaTeX"
              >
                <Crop size={13} />
                <span>框选问图</span>
              </button>
            </div>

            {(onUndo || onRedo) && (
              <>
                <div className="toolbar-divider" />
                <div className="toolbox-group">
                  <button
                    type="button"
                    className="tb-btn"
                    disabled={!canUndo}
                    onClick={onUndo}
                    title="撤销上一步批注/画笔/笔记操作 (Ctrl + Z)"
                  >
                    <Undo2 size={13} />
                    <span>撤销</span>
                  </button>
                  <button
                    type="button"
                    className="tb-btn"
                    disabled={!canRedo}
                    onClick={onRedo}
                    title="重做下一步批注操作 (Ctrl + Y)"
                  >
                    <Redo2 size={13} />
                    <span>重做</span>
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        <div className="pdf-viewport-stage" onMouseMove={handleStageMouseMove}>
          {/* 章节目录 / 批注 / 整篇笔记 三标签抽屉 */}
          {outlineOpen && pdfDoc && (
            <aside className={`pdf-outline-drawer ${drawerTab === 'docNote' ? 'wide-note' : ''}`}>
              <div className="pdf-outline-header">
                <div className="drawer-tabs">
                  <button
                    type="button"
                    className={`drawer-tab-btn ${drawerTab === 'outline' ? 'active' : ''}`}
                    onClick={() => setDrawerTab('outline')}
                  >
                    目录
                  </button>
                  <button
                    type="button"
                    className={`drawer-tab-btn ${drawerTab === 'highlights' ? 'active' : ''}`}
                    onClick={() => setDrawerTab('highlights')}
                  >
                    批注 ({totalAnnotCount})
                  </button>
                  <button
                    type="button"
                    className={`drawer-tab-btn ${drawerTab === 'docNote' ? 'active' : ''}`}
                    onClick={() => setDrawerTab('docNote')}
                  >
                    整篇笔记
                  </button>
                </div>
                <button
                  type="button"
                  className="icon-btn mini-collapse-btn"
                  onClick={() => setOutlineOpen(false)}
                >
                  <X size={13} />
                </button>
              </div>

              {drawerTab === 'docNote' ? (
                <div className="doc-note-panel">
                  <div className="doc-note-subbar">
                    <span>针对本篇文献的整体笔记（不在 PDF 页面上标画）</span>
                    <span className="doc-note-count">{docNoteDraft.length} 字</span>
                  </div>
                  <textarea
                    className="doc-note-textarea"
                    placeholder="在这里记录对这篇文献的整体总结、研究思路启发、与自己实验的对比、待查问题等（支持 Markdown，失焦自动保存）..."
                    value={docNoteDraft}
                    onChange={(e) => setDocNoteDraft(e.target.value)}
                    onBlur={() => handleCommitDocNote(docNoteDraft)}
                  />
                </div>
              ) : drawerTab === 'outline' ? (
                <div className="pdf-outline-list">
                  {outlineItems.length === 0 ? (
                    <div className="pdf-outline-empty">
                      正在提取章节标题，或该 PDF 未含标准目录结构
                    </div>
                  ) : (
                    outlineItems.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className={`pdf-outline-item level-${item.level} ${
                          currentPage === item.page ? 'active' : ''
                        }`}
                        onClick={() => jumpToPage(item.page, true)}
                        title={`${item.title} (P.${item.page})`}
                      >
                        <span className="ol-title">{item.title}</span>
                        <span className="ol-page">P.{item.page}</span>
                      </button>
                    ))
                  )}
                </div>
              ) : (
                <div className="pdf-highlights-panel">
                  {totalAnnotCount > 0 && (
                    <>
                      <div className="hl-panel-toolbar">
                        <span>仅存本机，不修改原 PDF</span>
                        <button
                          type="button"
                          className="uqp-text-btn"
                          onClick={handleCopyAllHighlights}
                        >
                          {copiedAllHl ? <Check size={10} /> : <Copy size={10} />}
                          <span>{copiedAllHl ? '已复制 MD' : '复制全部'}</span>
                        </button>
                      </div>
                      <div className="annot-filter-bar">
                        <button
                          type="button"
                          className={`annot-filter-pill ${annotFilter === 'all' ? 'active' : ''}`}
                          onClick={() => setAnnotFilter('all')}
                        >
                          全部 ({notes.length + highlights.length})
                        </button>
                        <button
                          type="button"
                          className={`annot-filter-pill ${annotFilter === 'notes' ? 'active' : ''}`}
                          onClick={() => setAnnotFilter('notes')}
                        >
                          笔记 ({notes.length})
                        </button>
                        <button
                          type="button"
                          className={`annot-filter-pill ${annotFilter === 'highlights' ? 'active' : ''}`}
                          onClick={() => setAnnotFilter('highlights')}
                        >
                          高亮 ({highlights.length})
                        </button>
                      </div>
                    </>
                  )}
                  <div className="pdf-outline-list">
                    {totalAnnotCount === 0 ? (
                      <div className="pdf-outline-empty">
                        划选文字点彩色圆点可高亮，或在「工具箱 → 写笔记」中直接往页面写批注。
                      </div>
                    ) : (
                      <>
                        {(annotFilter === 'all' || annotFilter === 'notes') &&
                          [...notes]
                            .sort((a, b) => a.page - b.page || a.createdAt - b.createdAt)
                            .map((nt) => (
                              <div key={nt.id} className="hl-drawer-card hl-border-yellow">
                                <div
                                  className="hl-drawer-body"
                                  onClick={() => {
                                    handleUpdateNote(nt.id, { collapsed: false }, false)
                                    jumpToPage(nt.page, true)
                                  }}
                                  title="点击跳回该笔记所在页并展开"
                                >
                                  <div className="hl-drawer-meta">
                                    <span>📝 笔记 {noteIndexById.get(nt.id) || ''} · P.{nt.page}</span>
                                  </div>
                                  <div className="hl-drawer-text">
                                    {nt.text.trim() || '（空白笔记）'}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  className="uqp-row-btn danger"
                                  onClick={() => handleDeleteNote(nt.id)}
                                  title="删除此笔记"
                                >
                                  <Trash2 size={11} />
                                </button>
                              </div>
                            ))}
                        {(annotFilter === 'all' || annotFilter === 'highlights') &&
                          [...highlights]
                            .sort((a, b) => a.page - b.page || a.createdAt - b.createdAt)
                            .map((hl) => (
                              <div key={hl.id} className={`hl-drawer-card hl-border-${hl.color}`}>
                                <div
                                  className="hl-drawer-body"
                                  onClick={() => jumpToPage(hl.page, true)}
                                  title="点击跳回该高亮所在页"
                                >
                                  <div className="hl-drawer-meta">
                                    <span>
                                      {hl.docLabel} P.{hl.page}
                                    </span>
                                  </div>
                                  <div className="hl-drawer-text">“{hl.text}”</div>
                                </div>
                                <button
                                  type="button"
                                  className="uqp-row-btn danger"
                                  onClick={() => onDeleteHighlight?.(hl.id)}
                                  title="删除此条高亮"
                                >
                                  <Trash2 size={11} />
                                </button>
                              </div>
                            ))}
                      </>
                    )}
                  </div>
                </div>
              )}
            </aside>
          )}

          {/* PDF 正文内搜索浮条 */}
          {searchOpen && pdfDoc && (
            <div className="pdf-search-bar">
              <Search size={13} className="pdf-search-icon" />
              <input
                ref={searchInputRef}
                type="text"
                placeholder="搜索本文关键词 (Enter 下一个 / Esc 关闭)"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    stepSearchMatch(e.shiftKey ? -1 : 1)
                  } else if (e.key === 'Escape') {
                    setSearchOpen(false)
                    setSearchQuery('')
                  }
                }}
              />
              <span className="pdf-search-count">
                {searchQuery.trim()
                  ? searchMatches.length > 0
                    ? `${activeMatchIdx + 1} / ${searchMatches.length}`
                    : '0 / 0'
                  : ''}
              </span>
              <button
                type="button"
                className="icon-btn mini-collapse-btn"
                disabled={searchMatches.length === 0}
                onClick={() => stepSearchMatch(-1)}
                title="上一个匹配 (Shift + Enter)"
              >
                <ChevronUp size={14} />
              </button>
              <button
                type="button"
                className="icon-btn mini-collapse-btn"
                disabled={searchMatches.length === 0}
                onClick={() => stepSearchMatch(1)}
                title="下一个匹配 (Enter)"
              >
                <ChevronDown size={14} />
              </button>
              <button
                type="button"
                className="icon-btn mini-collapse-btn"
                onClick={() => {
                  setSearchOpen(false)
                  setSearchQuery('')
                }}
                title="关闭搜索 (Esc)"
              >
                <X size={13} />
              </button>
            </div>
          )}

          {/* 参考文献 [41] 悬浮预览浮卡 */}
          {refPopover && (
            <div
              className="ref-hover-popover"
              style={{ left: refPopover.x, top: refPopover.y }}
              onMouseEnter={() => {
                if (refHideTimerRef.current) {
                  clearTimeout(refHideTimerRef.current)
                  refHideTimerRef.current = null
                }
              }}
              onMouseLeave={() => setRefPopover(null)}
            >
              {refPopover.items.map((item) => (
                <div key={item.num} className="ref-hover-item">
                  <div className="ref-hover-head">
                    <span className="ref-hover-num">参考文献 [{item.num}]</span>
                    <div className="ref-hover-actions">
                      <button
                        type="button"
                        className="uqp-text-btn"
                        onClick={async () => {
                          await navigator.clipboard.writeText(`[${item.num}] ${item.text}`)
                          setCopiedRefNum(item.num)
                          setTimeout(() => setCopiedRefNum(null), 1300)
                        }}
                      >
                        {copiedRefNum === item.num ? <Check size={10} /> : <Copy size={10} />}
                        <span>{copiedRefNum === item.num ? '已复制' : '复制'}</span>
                      </button>
                      <button
                        type="button"
                        className="uqp-text-btn"
                        onClick={() => {
                          setRefPopover(null)
                          jumpToPage(item.page, true)
                        }}
                      >
                        跳至 P.{item.page}
                      </button>
                    </div>
                  </div>
                  <div className="ref-hover-text">{item.text}</div>
                </div>
              ))}
            </div>
          )}

          {/* Fig. 3 / Table 1 可折叠看图浮卡（默认紧凑折叠条，不遮挡正文，按需展开预览） */}
          {figPopover && (
            <div
              className={`fig-hover-popover ${figPopover.expanded ? '' : 'collapsed'}`}
              style={{ left: figPopover.x, top: figPopover.y }}
              onMouseEnter={() => {
                if (refHideTimerRef.current) {
                  clearTimeout(refHideTimerRef.current)
                  refHideTimerRef.current = null
                }
              }}
              onMouseLeave={() => setFigPopover(null)}
            >
              <div className="ref-hover-head">
                <span className="ref-hover-num">
                  {figPopover.entry.label}（P.{figPopover.entry.page}）
                </span>
                <div className="ref-hover-actions">
                  <button
                    type="button"
                    className="uqp-text-btn"
                    onClick={() => {
                      const nextExpanded = !figPopover.expanded
                      const entrySnap = figPopover.entry
                      const stageRect = scrollContainerRef.current?.getBoundingClientRect()
                      setFigPopover((prev) => {
                        if (!prev || prev.entry.key !== entrySnap.key) return prev
                        let nextX = prev.x
                        let nextY = prev.y
                        if (nextExpanded && stageRect) {
                          nextX = Math.max(12, Math.min(stageRect.width - 390, prev.x))
                          nextY = Math.max(10, Math.min(stageRect.height - 340, prev.y))
                        }
                        return { ...prev, x: nextX, y: nextY, expanded: nextExpanded }
                      })
                      if (nextExpanded && !figPopover.imageDataUrl && pdfDoc) {
                        void renderPagePreviewDataUrl(pdfDoc, entrySnap.page, 1.15).then((imgUrl) => {
                          if (!imgUrl) return
                          pagePreviewCacheRef.current.set(entrySnap.page, imgUrl)
                          setFigPopover((prev) =>
                            prev && prev.entry.key === entrySnap.key
                              ? { ...prev, imageDataUrl: imgUrl }
                              : prev
                          )
                        })
                      }
                    }}
                    title={figPopover.expanded ? '收起图表预览' : '展开查看图表预览'}
                  >
                    {figPopover.expanded ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
                    <span>{figPopover.expanded ? '收起' : '展开预览'}</span>
                  </button>
                  {figPopover.expanded && figPopover.imageDataUrl && (
                    <button
                      type="button"
                      className="uqp-text-btn"
                      onClick={() => {
                        if (figPopover.imageDataUrl) {
                          addPinnedFigure(figPopover.imageDataUrl, figPopover.entry.page)
                          setFigPopover(null)
                        }
                      }}
                    >
                      <Pin size={10} />
                      <span>钉住对照</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="uqp-text-btn"
                    onClick={() => {
                      const p = figPopover.entry.page
                      setFigPopover(null)
                      jumpToPage(p, true)
                    }}
                  >
                    跳至 P.{figPopover.entry.page}
                  </button>
                </div>
              </div>
              {figPopover.expanded && (
                <>
                  <div className="fig-hover-caption">{figPopover.entry.caption}</div>
                  <div className="fig-hover-img-wrap">
                    {figPopover.imageDataUrl ? (
                      <img src={figPopover.imageDataUrl} alt={figPopover.entry.label} />
                    ) : (
                      <div className="fig-hover-loading">正在渲染第 {figPopover.entry.page} 页预览...</div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {/* 钉住的图表悬浮对照小窗（可拖拽、右下角/右边沿自由拉伸、Ctrl+滚轮缩放、折叠、一键问AI或转LaTeX） */}
          {pinnedFigures.map((fig) => (
            <div
              key={fig.id}
              className={`pinned-figure-window ${fig.collapsed ? 'collapsed' : ''}`}
              style={{
                left: fig.x,
                top: fig.y,
                width: fig.collapsed ? 210 : fig.width
              }}
              onWheel={(e) => {
                if (fig.collapsed || !e.ctrlKey) return
                e.preventDefault()
                e.stopPropagation()
                const delta = e.deltaY < 0 ? 40 : -40
                const maxWidth = Math.min(
                  960,
                  Math.max(420, (scrollContainerRef.current?.clientWidth || 1000) - 24)
                )
                setPinnedFigures((prev) =>
                  prev.map((f) =>
                    f.id === fig.id
                      ? { ...f, width: Math.max(220, Math.min(maxWidth, f.width + delta)) }
                      : f
                  )
                )
              }}
            >
              <div
                className="pinned-fig-header"
                onMouseDown={(e) => handleStartDragPinned(fig.id, e)}
                onDoubleClick={() =>
                  setPinnedFigures((prev) =>
                    prev.map((f) => (f.id === fig.id ? { ...f, collapsed: !f.collapsed } : f))
                  )
                }
                title="按住拖动位置 · 双击折叠/展开 · 拖动右下角或 Ctrl+滚轮自由缩放"
              >
                <span className="pinned-fig-title">
                  <Pin size={11} />
                  <span>
                    {fig.docLabel} P.{fig.page}
                  </span>
                </span>
                <div
                  className="pinned-fig-actions"
                  onMouseDown={(e) => e.stopPropagation()}
                >
                  {!fig.collapsed && (
                    <>
                      <button
                        type="button"
                        className="pinned-act-btn"
                        onClick={() => onRegionCaptured(fig.dataUrl, fig.page)}
                        title="把此图发给右侧 AI 解读"
                      >
                        <Sparkles size={11} />
                      </button>
                      {onAskLatexFromImage && (
                        <button
                          type="button"
                          className="pinned-act-btn"
                          onClick={() => onAskLatexFromImage(fig.dataUrl, fig.page)}
                          title="识别此图公式转为可复制 LaTeX"
                        >
                          <Sigma size={11} />
                        </button>
                      )}
                    </>
                  )}
                  <button
                    type="button"
                    className="pinned-act-btn"
                    onClick={() =>
                      setPinnedFigures((prev) =>
                        prev.map((f) => (f.id === fig.id ? { ...f, collapsed: !f.collapsed } : f))
                      )
                    }
                    title={fig.collapsed ? '展开图表' : '折叠为标题条'}
                  >
                    <Minimize2 size={11} />
                  </button>
                  <button
                    type="button"
                    className="pinned-act-btn danger"
                    onClick={() =>
                      setPinnedFigures((prev) => prev.filter((f) => f.id !== fig.id))
                    }
                    title="关闭此对照窗"
                  >
                    <X size={11} />
                  </button>
                </div>
              </div>
              {!fig.collapsed && (
                <>
                  <div className="pinned-fig-body">
                    <img src={fig.dataUrl} alt="钉住的图表" draggable={false} />
                  </div>
                  <div
                    className="pinned-fig-resize-edge"
                    onMouseDown={(e) => handleStartResizePinned(fig.id, e)}
                    title="拖动右边沿自由调整大小"
                  />
                  <div
                    className="pinned-fig-resize-handle"
                    onMouseDown={(e) => handleStartResizePinned(fig.id, e)}
                    onDoubleClick={(e) => {
                      e.stopPropagation()
                      setPinnedFigures((prev) =>
                        prev.map((f) => (f.id === fig.id ? { ...f, width: 360 } : f))
                      )
                    }}
                    title="拖动自由缩放大小 · 双击恢复默认尺寸"
                  />
                </>
              )}
            </div>
          ))}

          {/* 划词微型浮动条：4色本地荧光笔 + 引用提问 */}
          {quotePill && (
            <div
              className="floating-selection-bar"
              style={{ left: quotePill.x, top: quotePill.y }}
              onMouseDown={(e) => e.preventDefault()}
            >
              {onAddHighlight && quotePill.rects.length > 0 && docKey && (
                <div className="floating-hl-dots">
                  {HIGHLIGHT_COLORS.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className="hl-color-dot"
                      style={{ background: c.hex }}
                      title={`荧光笔高亮：${c.label}`}
                      onClick={() => {
                        onAddHighlight({
                          id: `hl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                          docKey,
                          docLabel,
                          page: quotePill.page,
                          color: c.id,
                          text: quotePill.text,
                          createdAt: Date.now(),
                          rects: quotePill.rects
                        })
                        window.getSelection()?.removeAllRanges()
                        setQuotePill(null)
                      }}
                    />
                  ))}
                </div>
              )}
              {onQuoteSelection && (
                <button
                  type="button"
                  className="floating-quote-btn"
                  onClick={() => {
                    onQuoteSelection(quotePill.text, quotePill.page)
                    setQuotePill(null)
                  }}
                  title="将这段划选文字引用到右侧 AI 问答框进行提问 (Ctrl + Q)"
                >
                  <Quote size={11} />
                  <span>引用提问</span>
                </button>
              )}
            </div>
          )}

          <div
            ref={scrollContainerRef}
            className={`pdf-scroll-area ${
              toolMode === 'ask' || toolMode === 'pin'
                ? 'crop-cursor'
                : toolMode === 'pen'
                  ? 'pen-cursor'
                  : toolMode === 'eraser'
                    ? 'eraser-cursor'
                    : toolMode === 'note'
                      ? 'note-cursor'
                      : ''
            }`}
            onMouseUp={handleContainerMouseUp}
            onScroll={() => {
              if (quotePill) setQuotePill(null)
              if (refPopover) setRefPopover(null)
              if (figPopover) setFigPopover(null)
            }}
          >
            {!pdfDoc ? (
              <div className="pdf-empty-state">
                <div className="pdf-empty-card">
                  <h3>从左侧 Zotero 书库点选文献，或直接将 PDF 拖入窗口</h3>
                  <p>
                    支持自动关联同一条目下的 <strong>原文 + SI 补充材料</strong>，按住{' '}
                    <code>Ctrl + 滚轮</code> 无级高清缩放，<code>Ctrl + F</code> 正文内高亮搜索，
                    点工具栏 <strong>🧰 工具箱</strong> 使用画笔、页内笔记、橡皮与撤销/重做。
                  </p>
                </div>
              </div>
            ) : (
              <div className="pdf-pages-track">
                {Array.from({ length: numPages }, (_, i) => i + 1).map((pageNo) => (
                  <PdfPageView
                    key={`${docEpoch}-${pageNo}`}
                    pdfDoc={pdfDoc}
                    pageNumber={pageNo}
                    displayScale={scale}
                    renderScale={renderScale}
                    isPriorityPage={Math.abs(pageNo - currentPage) <= 0}
                    defaultWidth={baseSize.w}
                    defaultHeight={baseSize.h}
                    highlighted={highlightedPage === pageNo}
                    toolMode={toolMode}
                    eraserMode={eraserMode}
                    eraserRadius={eraserRadius}
                    penColor={penColor}
                    penWidth={penWidth}
                    pageHighlights={highlightsByPage.get(pageNo) || []}
                    pageStrokes={strokesByPage.get(pageNo) || []}
                    pageNotes={notesByPage.get(pageNo) || []}
                    noteIndexById={noteIndexById}
                    searchQuery={searchOpen ? searchQuery : ''}
                    activeSearchOccOnPage={
                      searchOpen && activeMatch && activeMatch.page === pageNo
                        ? activeMatch.occInPage
                        : -1
                    }
                    onVisible={handleVisiblePage}
                    onCaptured={handlePageCaptured}
                    onJumpToPage={(p) => jumpToPage(p, true)}
                    onDeleteHighlight={onDeleteHighlight}
                    onAddStroke={handleAddStroke}
                    onDeleteStroke={handleDeleteStroke}
                    onDeleteStrokes={handleDeleteStrokes}
                    onAddNote={handleAddNote}
                    onUpdateNote={handleUpdateNote}
                    onDeleteNote={handleDeleteNote}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    )
  }
)
PdfViewer.displayName = 'PdfViewer'
