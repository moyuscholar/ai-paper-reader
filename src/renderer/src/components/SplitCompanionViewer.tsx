import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Copy, Languages, RefreshCw, Square, X, ZoomIn, ZoomOut } from 'lucide-react'
import { PaperDoc } from '@shared/types'
import { PDFDocumentProxy } from '../utils/pdfService'

export const SPLIT_TRANSLATE_ID = '__live_page_translate__'

interface SplitCompanionViewerProps {
  docs: PaperDoc[]
  splitDocId: string | null
  pdfDoc: PDFDocumentProxy | null
  activeDocId: string | null
  activeDocLabel: string
  activePage: number
  activePageText: string
  paperTitle: string
  onChangeSplitDoc: (docId: string) => void
  onClose: () => void
}

const SplitPageCanvas: React.FC<{
  pdfDoc: PDFDocumentProxy
  pageNumber: number
  scale: number
}> = ({ pdfDoc, pageNumber, scale }) => {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [visible, setVisible] = useState(pageNumber <= 3)
  const [size, setSize] = useState({ w: 520, h: 680 })

  useEffect(() => {
    const el = hostRef.current
    if (!el) return
    const obs = new IntersectionObserver(
      (entries) => {
        for (const en of entries) {
          if (en.isIntersecting) setVisible(true)
        }
      },
      { rootMargin: '700px 0px' }
    )
    obs.observe(el)
    return () => obs.disconnect()
  }, [])

  useEffect(() => {
    if (!visible) return
    let cancelled = false
    let task: { cancel: () => void; promise: Promise<unknown> } | null = null

    ;(async () => {
      try {
        const page = await pdfDoc.getPage(pageNumber)
        if (cancelled) return
        const vp = page.getViewport({ scale })
        const cssW = Math.max(1, Math.round(vp.width))
        const cssH = Math.max(1, Math.round(vp.height))
        setSize({ w: cssW, h: cssH })

        const dpr = window.devicePixelRatio || 1
        const pxW = Math.max(1, Math.round(cssW * dpr))
        const pxH = Math.max(1, Math.round(cssH * dpr))

        const canvas = canvasRef.current
        if (!canvas) return
        canvas.width = pxW
        canvas.height = pxH
        const ctx = canvas.getContext('2d', { alpha: false })
        if (!ctx) return
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, pxW, pxH)

        const sx = pxW / vp.width
        const sy = pxH / vp.height
        task = page.render({
          canvasContext: ctx,
          viewport: vp,
          transform: Math.abs(sx - 1) > 0.001 || Math.abs(sy - 1) > 0.001 ? [sx, 0, 0, sy, 0, 0] : undefined
        })
        await task.promise
      } catch {
        // ignore cancel
      }
    })()

    return () => {
      cancelled = true
      try {
        task?.cancel()
      } catch {
        // ignore
      }
    }
  }, [pdfDoc, pageNumber, scale, visible])

  return (
    <div
      ref={hostRef}
      className="pdf-page-shell split-page-shell"
      style={{ width: size.w, height: size.h }}
    >
      {visible ? (
        <canvas
          ref={canvasRef}
          className="pdf-canvas pdf-canvas-layer"
          style={{ opacity: 1, zIndex: 1 }}
        />
      ) : (
        <div className="pdf-page-placeholder">P.{pageNumber}</div>
      )}
      <div className="pdf-page-badge">P.{pageNumber}</div>
    </div>
  )
}

function normalizePageTextForTranslation(raw: string): string {
  const cleaned = raw
    .replace(/\r\n/g, '\n')
    .replace(/([a-zA-Z])-\n([a-zA-Z])/g, '$1$2')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  if (cleaned.length <= 5500) return cleaned
  return `${cleaned.slice(0, 5500)}\n\n[本页剩余字符较长，已截断前 5500 字符]`
}

export const SplitCompanionViewer: React.FC<SplitCompanionViewerProps> = ({
  docs,
  splitDocId,
  pdfDoc,
  activeDocId,
  activeDocLabel,
  activePage,
  activePageText,
  paperTitle,
  onChangeSplitDoc,
  onClose
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const [scale, setScale] = useState(0.95)
  const scaleRef = useRef(0.95)

  const isTranslateMode = splitDocId === SPLIT_TRANSLATE_ID
  const cacheRef = useRef<Map<string, string>>(new Map())
  const reqIdRef = useRef('')
  const accRef = useRef('')
  const activeKeyRef = useRef('')
  const [translatedText, setTranslatedText] = useState('')
  const [translating, setTranslating] = useState(false)
  const [translateError, setTranslateError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    scaleRef.current = scale
  }, [scale])

  // 订阅分屏实时译文独立流式通道（不干扰右侧划词翻译）
  useEffect(() => {
    const unsub = window.paperApi.onStreamChunk((payload) => {
      if (payload.requestId !== reqIdRef.current) return
      if (payload.delta) {
        accRef.current += payload.delta
        setTranslatedText(accRef.current)
      }
      if (payload.error) {
        setTranslateError(payload.error)
      }
      if (payload.done) {
        setTranslating(false)
        if (!payload.error && accRef.current.trim() && activeKeyRef.current) {
          cacheRef.current.set(activeKeyRef.current, accRef.current)
        }
      }
    })
    return unsub
  }, [])

  // 卸载时中止未完成的分屏翻译请求
  useEffect(() => {
    return () => {
      if (reqIdRef.current) {
        void window.paperApi.abortStream(reqIdRef.current)
      }
    }
  }, [])

  const runPageTranslate = useCallback(
    (force = false) => {
      if (!activeDocId) return
      const key = `${activeDocId}:${activePage}`
      activeKeyRef.current = key

      if (!force && cacheRef.current.has(key)) {
        setTranslateError(null)
        setTranslating(false)
        setTranslatedText(cacheRef.current.get(key) || '')
        return
      }

      const normalized = normalizePageTextForTranslation(activePageText || '')
      if (!normalized) {
        setTranslatedText('')
        setTranslateError(null)
        setTranslating(false)
        return
      }

      if (reqIdRef.current) {
        void window.paperApi.abortStream(reqIdRef.current)
      }
      const nextReqId = `split-tr-${Date.now()}`
      reqIdRef.current = nextReqId
      accRef.current = ''
      setTranslatedText('')
      setTranslateError(null)
      setTranslating(true)

      void window.paperApi.translate({
        requestId: nextReqId,
        text: normalized,
        contextTitle: paperTitle
      })
    },
    [activeDocId, activePage, activePageText, paperTitle]
  )

  // 翻页或切入「本页实时译文」时自动防抖翻译（已缓存页 0ms 秒出）
  useEffect(() => {
    if (!isTranslateMode) return
    const key = `${activeDocId || ''}:${activePage}`
    if (cacheRef.current.has(key)) {
      setTranslateError(null)
      setTranslating(false)
      setTranslatedText(cacheRef.current.get(key) || '')
      return
    }
    const timer = window.setTimeout(() => {
      runPageTranslate(false)
    }, 360)
    return () => window.clearTimeout(timer)
  }, [isTranslateMode, activeDocId, activePage, activePageText, runPageTranslate])

  const handleStopTranslate = () => {
    if (reqIdRef.current) {
      void window.paperApi.abortStream(reqIdRef.current)
      setTranslating(false)
    }
  }

  const handleCopyTranslation = async () => {
    if (!translatedText.trim()) return
    try {
      await navigator.clipboard.writeText(translatedText)
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    } catch {
      // ignore
    }
  }

  // 自动适应右侧分屏栏宽度
  useEffect(() => {
    if (isTranslateMode || !pdfDoc || !scrollRef.current) return
    pdfDoc
      .getPage(1)
      .then((p) => {
        const vp = p.getViewport({ scale: 1 })
        const avail = Math.max(260, (scrollRef.current?.clientWidth || 440) - 34)
        const ideal = Math.max(0.5, Math.min(2.5, Number((avail / vp.width).toFixed(2))))
        setScale(ideal)
      })
      .catch(() => {})
  }, [pdfDoc, isTranslateMode])

  // 支持 Ctrl + 滚轮缩放右侧分屏文档
  useEffect(() => {
    const el = scrollRef.current
    if (!el || isTranslateMode) return
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1
      setScale((s) => Math.max(0.45, Math.min(3.0, Number((s * factor).toFixed(2)))))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [isTranslateMode])

  const existingDocs = docs.filter((d) => d.exists)
  const numPages = pdfDoc?.numPages || 0

  return (
    <div className="split-companion-root">
      <div className="split-companion-toolbar">
        <div className="split-tb-left">
          <span className="split-badge">{isTranslateMode ? '同步译文' : '分屏对照'}</span>
          <select
            className="mini-select"
            value={splitDocId || SPLIT_TRANSLATE_ID}
            onChange={(e) => onChangeSplitDoc(e.target.value)}
            title="切换右侧对照内容：本页实时译文 / SI / 双语 / 批注"
          >
            <option value={SPLIT_TRANSLATE_ID}>本页实时译文（同步翻页）</option>
            {existingDocs.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label} · {d.title.slice(0, 26)}
              </option>
            ))}
          </select>
        </div>

        <div className="split-tb-right">
          {isTranslateMode ? (
            <>
              <span className="split-page-tag">
                {activeDocLabel} P.{activePage}
              </span>
              {translating ? (
                <button
                  type="button"
                  className="icon-btn mini-collapse-btn"
                  onClick={handleStopTranslate}
                  title="停止翻译"
                >
                  <Square size={12} />
                </button>
              ) : (
                <button
                  type="button"
                  className="icon-btn mini-collapse-btn"
                  onClick={() => runPageTranslate(true)}
                  title="重新翻译本页"
                >
                  <RefreshCw size={13} />
                </button>
              )}
              <button
                type="button"
                className="icon-btn mini-collapse-btn"
                onClick={handleCopyTranslation}
                disabled={!translatedText.trim()}
                title="复制本页译文"
              >
                {copied ? <Check size={13} /> : <Copy size={13} />}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="icon-btn mini-collapse-btn"
                onClick={() => setScale((s) => Math.max(0.45, Number((s / 1.12).toFixed(2))))}
                title="缩小分屏"
              >
                <ZoomOut size={13} />
              </button>
              <span className="split-zoom-pct">{Math.round(scale * 100)}%</span>
              <button
                type="button"
                className="icon-btn mini-collapse-btn"
                onClick={() => setScale((s) => Math.min(3.0, Number((s * 1.12).toFixed(2))))}
                title="放大分屏"
              >
                <ZoomIn size={13} />
              </button>
            </>
          )}
          <button
            type="button"
            className="icon-btn mini-collapse-btn"
            onClick={onClose}
            title="关闭分屏对照"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {isTranslateMode ? (
        <div className="split-translate-pane">
          <div className="split-translate-paper">
            <div className="split-translate-meta">
              <span className="split-translate-title">
                <Languages size={14} />
                <span>
                  {activeDocLabel} 第 {activePage} 页译文对照
                </span>
              </span>
              {translating && <span className="split-translate-status">正在流式翻译...</span>}
            </div>

            {translateError ? (
              <div className="split-translate-error">
                <p>翻译失败：{translateError}</p>
                <button
                  type="button"
                  className="secondary-btn"
                  onClick={() => runPageTranslate(true)}
                >
                  重试本页
                </button>
              </div>
            ) : !activePageText.trim() ? (
              <div className="split-translate-empty">
                当前页正在提取文本，或为纯图片扫描页（可使用工具箱「框选问图」解读）。
              </div>
            ) : translatedText ? (
              <div className="split-translate-body">
                {translatedText
                  .split(/\n{2,}/)
                  .map((para) => para.trim())
                  .filter(Boolean)
                  .map((para, idx) => (
                    <p key={idx}>{para}</p>
                  ))}
              </div>
            ) : (
              <div className="split-translate-empty">
                {translating ? '正在生成本页译文，请稍候...' : '等待翻译本页内容...'}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div ref={scrollRef} className="pdf-scroll-area split-scroll-area">
          {!pdfDoc ? (
            <div className="pdf-outline-empty">正在加载分屏文档...</div>
          ) : (
            <div className="pdf-pages-track">
              {Array.from({ length: numPages }, (_, i) => i + 1).map((pNo) => (
                <SplitPageCanvas key={pNo} pdfDoc={pdfDoc} pageNumber={pNo} scale={scale} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
