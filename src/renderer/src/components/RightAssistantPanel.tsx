import React, { useMemo, useRef, useState, useEffect, forwardRef, useImperativeHandle } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import {
  Copy,
  Check,
  Send,
  Square,
  Trash2,
  Sparkles,
  Languages,
  Plus,
  X,
  ChevronDown,
  ChevronUp,
  Quote,
  FileText,
  SlidersHorizontal,
  BookmarkPlus,
  Download,
  Pin,
  Sigma
} from 'lucide-react'
import {
  AppSettings,
  ChatMessage,
  PaperDoc,
  PdfHighlightItem,
  PdfNoteItem,
  QuickPromptItem,
  QuoteItem,
  TranslateProvider
} from '@shared/types'

export interface RightAssistantHandle {
  focusAskInput: () => void
}

interface RightAssistantPanelProps {
  paperTitle: string
  settings: AppSettings
  onUpdateSettings: (partial: Partial<AppSettings>) => void
  onOpenSettingsModal: () => void
  onOpenTranslateSettings?: () => void
  onOpenPromptsSettings?: () => void
  // 划词翻译状态
  sourceText: string
  sourceLocation: string
  translatedText: string
  glossaryHits: Array<{ source: string; target: string }>
  translating: boolean
  translateError: string | null
  onChangeSourceText: (txt: string) => void
  onTriggerTranslate: (txt?: string) => void
  onStopTranslate: () => void
  // 原文 + SI 联合问答与引用提问状态
  docs: PaperDoc[]
  highlights?: PdfHighlightItem[]
  notes?: PdfNoteItem[]
  extractedPageCountByDoc: Record<string, number>
  onToggleDocContext: (docId: string) => void
  onAttachSiFiles: () => void
  messages: ChatMessage[]
  asking: boolean
  pendingQuotes: QuoteItem[]
  pendingImage: string | null
  onAddSelectionAsQuote: () => void
  onRemovePendingQuote: (quoteId: string) => void
  onClearPendingQuotes: () => void
  onClearPendingImage: () => void
  onPinPendingImage?: () => void
  onConvertPendingImageToLatex?: () => void
  onAskQuestion: (question: string) => void
  onStopAsk: () => void
  onClearChat: () => void
  onJumpToCitation: (docLabel: string, page: number) => void
  multiPaperActive?: boolean
  multiPaperSelectedCount?: number
  multiPaperTitles?: Array<{ itemId: number; tag: string; title: string; year: string }>
  onMultiPaperQuickPrompt?: (item: QuickPromptItem) => void
  onOpenMultiPromptsSettings?: () => void
  onJumpToMultiPaper?: (itemId: number) => void
  onExpandMultiPaper?: () => void
  onAdjustMultiPaper?: () => void
  onRemoveMultiPaper?: (itemId: number) => void
  onExitMultiPaper?: () => void
}

function transformCitationsToLinks(markdown: string, defaultLabel = '原文'): string {
  if (!markdown) return ''
  const parts = markdown.split(/(```[\s\S]*?```)/g)
  return parts
    .map((segment, index) => {
      if (index % 2 === 1) return segment
      let out = segment.replace(
        /\[([^\[\]\n]{1,18}?)[,\s]+(?:P\.?|p\.?|Page\s*|第)\s*(\d{1,4})\s*页?\]/g,
        (_m, rawLabel: string, pageStr: string) => {
          const cleanLabel = rawLabel.trim()
          return `[${cleanLabel} P.${pageStr}](#cite:${encodeURIComponent(cleanLabel)}:${pageStr})`
        }
      )
      out = out.replace(
        /\[(?:P\.?|p\.?|Page\s*)\s*(\d{1,4})\](?!\()/g,
        (_m, pageStr: string) => {
          return `[${defaultLabel} P.${pageStr}](#cite:${encodeURIComponent(defaultLabel)}:${pageStr})`
        }
      )
      return out
    })
    .join('')
}

const FALLBACK_QUICK_PROMPTS: QuickPromptItem[] = [
  {
    id: 'qp-tldr',
    label: '三分钟速览',
    prompt:
      '用「研究痛点 → 核心思路 → 最优指标 → 关键结论」四段极简结构速览全文，每条限 2 句，附关键数值与精确页码。'
  },
  {
    id: 'qp-repro',
    label: '实验复现清单',
    prompt:
      '按「原料配比 / 制备步骤 / 温度时间气氛 / 性能测试条件与对照样」整理可直接照做的实验复现清单（联合核查原文与 SI，原文未写明处标“未提及”，附页码）。'
  },
  {
    id: 'qp-mech-chain',
    label: '机理与证据链',
    prompt:
      '逐条对应「作者主张的核心机理 ↔ 支撑该主张的关键表征/计算证据（Fig./Table/SI）」；区分哪些是直接实证、哪些仅属合理推测（附页码）。'
  },
  {
    id: 'qp-critique',
    label: '审稿人挑刺',
    prompt:
      '站在顶刊审稿人视角，指出本文最值得质疑的 3~5 个薄弱点（对照实验、表征闭环、稳定性/重复性、数据口径或外推过度），并说明应补什么实验验证。'
  },
  {
    id: 'qp-quote',
    label: '精讲引用段落',
    prompt:
      '针对当前引用的段落/公式，结合前后文与 SI 通俗拆解：作者为何写这一句、背后的物理/化学含义是什么、与全文主线如何衔接。'
  },
  {
    id: 'qp-slides',
    label: '组会汇报提纲',
    prompt:
      '将本文整理为 5 页组会 PPT 汇报提纲（每页给出标题、核心讲稿要点、建议展示的原图/SI 图编号），最后附 2 个可借鉴到自己课题的具体点子。'
  }
]

export const RightAssistantPanel = forwardRef<RightAssistantHandle, RightAssistantPanelProps>(
  (
    {
      paperTitle,
      settings,
      onUpdateSettings,
      onOpenSettingsModal,
      onOpenTranslateSettings,
      onOpenPromptsSettings,
      sourceText,
      sourceLocation,
      translatedText,
      glossaryHits,
      translating,
      translateError,
      onChangeSourceText,
      onTriggerTranslate,
      onStopTranslate,
      docs,
      highlights = [],
      notes = [],
      extractedPageCountByDoc,
      onToggleDocContext,
      onAttachSiFiles,
      messages,
      asking,
      pendingQuotes,
      pendingImage,
      onAddSelectionAsQuote,
      onRemovePendingQuote,
      onClearPendingQuotes,
      onClearPendingImage,
      onPinPendingImage,
      onConvertPendingImageToLatex,
      onAskQuestion,
      onStopAsk,
      onClearChat,
      onJumpToCitation,
      multiPaperActive = false,
      multiPaperSelectedCount = 0,
      multiPaperTitles,
      onMultiPaperQuickPrompt,
      onOpenMultiPromptsSettings,
      onJumpToMultiPaper,
      onExpandMultiPaper,
      onAdjustMultiPaper,
      onRemoveMultiPaper,
      onExitMultiPaper
    },
    ref
  ) => {
    const [showSourceBox, setShowSourceBox] = useState(false)
    const [showGlossaryHits, setShowGlossaryHits] = useState(false)
    const [copiedTrans, setCopiedTrans] = useState(false)
    const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null)
    const [copiedAllChat, setCopiedAllChat] = useState(false)
    const [exportedNotice, setExportedNotice] = useState(false)
    const [questionInput, setQuestionInput] = useState('')
    const [topPaneRatio, setTopPaneRatio] = useState(0.36)

    // 快捷提示词展示与一键保存状态（完整增删改收纳在「设置 → 快捷词」）
    const [showQuickPrompts, setShowQuickPrompts] = useState(true)
    const [savedPromptTick, setSavedPromptTick] = useState(false)
    const [confirmClearChat, setConfirmClearChat] = useState(false)
    const [engineMenuOpen, setEngineMenuOpen] = useState(false)
    const engineMenuRef = useRef<HTMLDivElement | null>(null)

    useEffect(() => {
      if (!engineMenuOpen) return
      const onDown = (ev: MouseEvent) => {
        if (engineMenuRef.current && !engineMenuRef.current.contains(ev.target as Node)) {
          setEngineMenuOpen(false)
        }
      }
      window.addEventListener('mousedown', onDown)
      return () => window.removeEventListener('mousedown', onDown)
    }, [engineMenuOpen])

    const panelRef = useRef<HTMLDivElement | null>(null)
    const chatBottomRef = useRef<HTMLDivElement | null>(null)
    const askTextareaRef = useRef<HTMLTextAreaElement | null>(null)

    useImperativeHandle(ref, () => ({
      focusAskInput: () => {
        askTextareaRef.current?.focus()
      }
    }))

    useEffect(() => {
      const parent = chatBottomRef.current?.parentElement
      if (parent) {
        parent.scrollTo({ top: parent.scrollHeight, behavior: 'smooth' })
      }
    }, [messages, asking])

    const handleDividerDrag = (e: React.MouseEvent) => {
      e.preventDefault()
      const panel = panelRef.current
      if (!panel) return
      const rect = panel.getBoundingClientRect()

      const onMove = (ev: MouseEvent) => {
        const rel = (ev.clientY - rect.top) / rect.height
        setTopPaneRatio(Math.max(0.2, Math.min(0.7, rel)))
      }
      const onUp = () => {
        window.removeEventListener('mousemove', onMove)
        window.removeEventListener('mouseup', onUp)
      }
      window.addEventListener('mousemove', onMove)
      window.addEventListener('mouseup', onUp)
    }

    const copyText = async (text: string, id?: string) => {
      if (!text) return
      await navigator.clipboard.writeText(text)
      if (id) {
        setCopiedMsgId(id)
        setTimeout(() => setCopiedMsgId((cur) => (cur === id ? null : cur)), 1500)
      } else {
        setCopiedTrans(true)
        setTimeout(() => setCopiedTrans(false), 1500)
      }
    }

    const handleSend = () => {
      const q = questionInput.trim()
      if (!q && !pendingImage && pendingQuotes.length === 0) return
      if (isMultiMode && multiCount < 2) {
        onAskQuestion(q)
        return
      }
      onAskQuestion(q)
      setQuestionInput('')
    }

    const handleCopyAllChat = async () => {
      if (messages.length === 0) return
      const lines: string[] = [
        isMultiMode
          ? `# 多篇文献联合问答（${multiCount} 篇）`
          : `# ${paperTitle || '文献'} — AI 问答记录`,
        ''
      ]
      let round = 0
      for (const m of messages) {
        if (m.role === 'user') {
          round += 1
          lines.push(`**Q${round}**：${m.content}`)
          if (m.quotes && m.quotes.length > 0) {
            for (const qt of m.quotes) {
              lines.push(`> [${qt.docLabel} P.${qt.page}] ${qt.text}`)
            }
          }
          lines.push('')
        } else {
          lines.push(m.content || '（空）', '', '---', '')
        }
      }
      await navigator.clipboard.writeText(lines.join('\n'))
      setCopiedAllChat(true)
      setTimeout(() => setCopiedAllChat(false), 1800)
    }

    const handleExportMarkdown = async () => {
      if (messages.length === 0 && highlights.length === 0 && notes.length === 0) return
      const nowStr = new Date().toLocaleString('zh-CN', { hour12: false })
      const docList = docs
        .filter((d) => d.includeInContext && d.exists)
        .map((d) => `${d.label}（${d.title}）`)
        .join('、')

      const lines: string[] = [
        `# ${paperTitle || '未命名文献'} — AI 精读纪要`,
        '',
        `- **导出时间**：${nowStr}`,
        `- **关联文档**：${docList || '无'}`,
        '',
        '---',
        ''
      ]

      if (highlights.length > 0) {
        lines.push('## 荧光笔高亮摘录', '')
        const sortedHl = [...highlights].sort((a, b) => a.page - b.page || a.createdAt - b.createdAt)
        for (const h of sortedHl) {
          lines.push(`- **[${h.docLabel} P.${h.page}]** ${h.text}`)
        }
        lines.push('', '---', '')
      }

      if (notes.length > 0) {
        lines.push('## 页面手写批注笔记', '')
        const sortedNotes = [...notes]
          .filter((n) => n.text.trim())
          .sort((a, b) => a.page - b.page || a.createdAt - b.createdAt)
        for (const n of sortedNotes) {
          lines.push(`- **[P.${n.page}]** ${n.text.trim().replace(/\n+/g, ' / ')}`)
        }
        lines.push('', '---', '')
      }

      let round = 0
      for (const m of messages) {
        if (m.role === 'user') {
          round += 1
          lines.push(`## Q${round}：${m.content}`)
          if (m.quotes && m.quotes.length > 0) {
            lines.push('')
            for (const qt of m.quotes) {
              lines.push(`> **[${qt.docLabel} P.${qt.page}]** ${qt.text}`)
            }
          }
          lines.push('')
        } else {
          if (m.modelLabel || m.contextSummary) {
            lines.push(
              `*${[m.modelLabel, m.contextSummary].filter(Boolean).join(' · ')}*`
            )
            lines.push('')
          }
          lines.push(m.content || '（空）')
          lines.push('')
          lines.push('---')
          lines.push('')
        }
      }

      const saved = await window.paperApi.saveMarkdown(
        `${paperTitle || '文献'}-精读纪要`,
        lines.join('\n')
      )
      if (saved) {
        setExportedNotice(true)
        setTimeout(() => setExportedNotice(false), 1800)
      }
    }

    const providerBadge = useMemo(() => {
      if (settings.translateProvider === 'builtin') {
        const tier = settings.builtinOfflineTier || 'hy-mt3-q4'
        if (tier === 'opus-mt-lite') return '内置离线 · OPUS-MT'
        if (tier === 'hy-mt3-q8') return '内置离线 · Hy-MT3 Q8'
        return '内置离线 · Hy-MT3 Q4'
      }
      if (settings.translateProvider === 'ollama') {
        return `本地: ${settings.ollamaTranslateModel.replace(/:latest$/, '') || 'Ollama'}`
      }
      if (settings.translateProvider === 'free') {
        return '免 Key 在线体验'
      }
      return `API: ${settings.aiModel || '未配置'}`
    }, [settings])

    const aiProfiles = settings.aiProfiles || []
    const activeProfileId = settings.activeAiProfileId || aiProfiles[0]?.id || ''
    const isMultiMode = Boolean(multiPaperActive || (multiPaperTitles && multiPaperTitles.length > 0))
    const multiCount = multiPaperTitles ? multiPaperTitles.length : multiPaperSelectedCount
    const quickPrompts = isMultiMode
      ? Array.isArray(settings.multiQuickPrompts) && settings.multiQuickPrompts.length > 0
        ? settings.multiQuickPrompts
        : [
            {
              id: 'mqp-data',
              label: '核心数据对比',
              prompt:
                '用 Markdown 表格对比所选文献的核心指标、测试条件与优缺点，指出测试口径差异，每项标注 [文献N P.x]，原文未写明标“未提及”。'
            },
            {
              id: 'mqp-method',
              label: '实验方法对比',
              prompt:
                '用 Markdown 表格对比所选文献的原料/方案、关键实验步骤、核心参数与对照设置，并总结 2~3 条影响结果的关键差异，标注 [文献N P.x]。'
            },
            {
              id: 'mqp-diff',
              label: '观点分歧点',
              prompt:
                '找出所选文献在机理、结论或数据解释上不一致甚至矛盾的地方，分别列出各篇观点与主要依据 [文献N P.x]，并简析可能原因。'
            },
            {
              id: 'mqp-trend',
              label: '研究脉络与空白',
              prompt:
                '按思路梳理这几篇文献的演进关系，列出它们暴露出的共性短板和 2~3 个可以借鉴或进一步研究的方向，标注 [文献N P.x]。'
            },
            {
              id: 'mqp-cite',
              label: '中英综述素材',
              prompt:
                '整理 3~4 组可直接参考写进论文引言或讨论的中英文对比句式（概括前人做法、局限与差异），严格按原文标注 [文献N P.x]，严禁编造数据。'
            }
          ]
      : Array.isArray(settings.quickPrompts)
        ? settings.quickPrompts
        : FALLBACK_QUICK_PROMPTS

    const handleQuickSaveInputAsPrompt = () => {
      const cleanPrompt = questionInput.trim()
      if (!cleanPrompt) return
      const cleanLabel = cleanPrompt.slice(0, 10)
      const nextList: QuickPromptItem[] = [
        ...quickPrompts,
        {
          id: `qp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          label: cleanLabel,
          prompt: cleanPrompt
        }
      ]
      if (isMultiMode) {
        onUpdateSettings({ multiQuickPrompts: nextList })
      } else {
        onUpdateSettings({ quickPrompts: nextList })
      }
      setShowQuickPrompts(true)
      setSavedPromptTick(true)
      setTimeout(() => setSavedPromptTick(false), 1600)
    }

    const handleRestoreDefaultPrompts = () => {
      onUpdateSettings({ quickPrompts: FALLBACK_QUICK_PROMPTS })
    }

    const handleTriggerQuickPrompt = (item: QuickPromptItem, fillOnly: boolean) => {
      if (fillOnly || (!isMultiMode && docs.length === 0)) {
        setQuestionInput(item.prompt)
        askTextareaRef.current?.focus()
        return
      }
      if (isMultiMode && onMultiPaperQuickPrompt) {
        if (!asking) onMultiPaperQuickPrompt(item)
        return
      }
      if (!asking) {
        onAskQuestion(item.prompt)
      }
    }

    return (
      <div ref={panelRef} className="right-assistant-panel">
        {/* ================= 上半区：知云式划词实时翻译 ================= */}
        <section className="translate-pane" style={{ height: `${Math.round(topPaneRatio * 100)}%` }}>
          <div className="pane-header">
            <div className="pane-title-group">
              <Languages size={15} className="accent-icon" />
              <span className="pane-title">划词翻译</span>
              {sourceLocation && <span className="loc-tag">{sourceLocation}</span>}
            </div>

            <div className="pane-actions">
              <div className="engine-picker-wrap" ref={engineMenuRef}>
                <button
                  type="button"
                  className={`engine-picker-trigger ${engineMenuOpen ? 'open' : ''}`}
                  onClick={() => setEngineMenuOpen((v) => !v)}
                  title="切换划词翻译引擎"
                >
                  <span className={`engine-dot provider-${settings.translateProvider}`} />
                  <span>
                    {settings.translateProvider === 'builtin'
                      ? '内置离线'
                      : settings.translateProvider === 'ollama'
                        ? 'Ollama'
                        : settings.translateProvider === 'free'
                          ? '在线体验'
                          : 'AI 精翻'}
                  </span>
                  <ChevronDown size={12} />
                </button>

                {engineMenuOpen && (
                  <div className="engine-picker-menu">
                    {(
                      [
                        {
                          id: 'builtin' as TranslateProvider,
                          label: '内置离线翻译',
                          desc: '免装 Ollama · 断网无限用'
                        },
                        {
                          id: 'ollama' as TranslateProvider,
                          label: '本机 Ollama',
                          desc: settings.ollamaTranslateModel.split(':')[0] || '连接本机模型'
                        },
                        {
                          id: 'free' as TranslateProvider,
                          label: '免 Key 在线体验',
                          desc: 'MyMemory · 仅建议公开文献'
                        },
                        {
                          id: 'openai' as TranslateProvider,
                          label: 'AI 语境精翻',
                          desc: '复用当前问答大模型'
                        }
                      ] as const
                    ).map((opt) => {
                      const active = settings.translateProvider === opt.id
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          className={`engine-picker-item ${active ? 'active' : ''}`}
                          onClick={() => {
                            onUpdateSettings({ translateProvider: opt.id })
                            setEngineMenuOpen(false)
                          }}
                        >
                          <span className={`engine-dot provider-${opt.id}`} />
                          <span className="epi-body">
                            <span className="epi-label">{opt.label}</span>
                            <span className="epi-desc">{opt.desc}</span>
                          </span>
                          {active && <Check size={13} className="epi-check" />}
                        </button>
                      )
                    })}
                    <div className="engine-picker-divider" />
                    <button
                      type="button"
                      className="engine-picker-footer-btn"
                      onClick={() => {
                        setEngineMenuOpen(false)
                        ;(onOpenTranslateSettings || onOpenSettingsModal)()
                      }}
                    >
                      <SlidersHorizontal size={12} />
                      <span>翻译模型与 8 大学科词库设置…</span>
                    </button>
                  </div>
                )}
              </div>

              <button
                type="button"
                className={`mini-chip-toggle ${settings.autoTranslateOnSelect ? 'active' : ''}`}
                onClick={() =>
                  onUpdateSettings({ autoTranslateOnSelect: !settings.autoTranslateOnSelect })
                }
                title="鼠标在左侧 PDF 划选松开后自动翻译"
              >
                自动
              </button>

              <button
                type="button"
                className={`mini-chip-toggle ${settings.cleanPdfLineBreaks ? 'active' : ''}`}
                onClick={() =>
                  onUpdateSettings({ cleanPdfLineBreaks: !settings.cleanPdfLineBreaks })
                }
                title="自动去换行并修复双栏英文连字符断词"
              >
                拼断行
              </button>
            </div>
          </div>

          <div className="translate-subbar">
            <button
              className="text-link-btn"
              onClick={() => setShowSourceBox((v) => !v)}
              title="查看或手动编辑清洗后的英文原文"
            >
              {showSourceBox ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
              <span>原文 ({sourceText ? `${sourceText.length} 字符` : '未划选'})</span>
            </button>

            <div className="subbar-right">
              <span
                className="engine-hint"
                onClick={onOpenTranslateSettings || onOpenSettingsModal}
                title="点击打开「翻译与词库」设置"
              >
                {providerBadge}
              </span>

              {translating ? (
                <button className="mini-btn danger" onClick={onStopTranslate}>
                  <Square size={11} />
                  <span>停止</span>
                </button>
              ) : (
                <button
                  className="mini-btn"
                  disabled={!sourceText.trim()}
                  onClick={() => onTriggerTranslate()}
                >
                  重翻
                </button>
              )}

              <button
                className="mini-btn"
                disabled={!translatedText}
                onClick={() => copyText(translatedText)}
                title="复制译文"
              >
                {copiedTrans ? <Check size={12} /> : <Copy size={12} />}
              </button>

              <button
                className="mini-btn accent"
                disabled={!sourceText.trim()}
                onClick={() => {
                  onAddSelectionAsQuote()
                  askTextareaRef.current?.focus()
                }}
                title="将当前划选段落引用到下方问答区提问 (Ctrl + Q)"
              >
                <Quote size={11} />
                <span>引用提问</span>
              </button>
            </div>
          </div>

          {showSourceBox && (
            <textarea
              className="source-editor"
              rows={3}
              placeholder="在左侧 PDF 划选文字自动填入，也可在此直接粘贴英文段落后点「重翻」..."
              value={sourceText}
              onChange={(e) => onChangeSourceText(e.target.value)}
            />
          )}

          <div className="translate-result-area">
            {glossaryHits.length > 0 && (
              <div className="glossary-hits-box">
                <button
                  type="button"
                  className="glossary-toggle-row"
                  onClick={() => setShowGlossaryHits((v) => !v)}
                  title="点击展开或收起本次命中的材料学词库术语"
                >
                  <span className="glossary-label">
                    {showGlossaryHits ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                    <span>词库命中 ({glossaryHits.length} 条)</span>
                  </span>
                  {!showGlossaryHits && (
                    <span className="glossary-preview-inline">
                      {glossaryHits
                        .slice(0, 3)
                        .map((g) => g.target)
                        .join(' · ')}
                      {glossaryHits.length > 3 ? ' ...' : ''}
                    </span>
                  )}
                </button>
                {showGlossaryHits && (
                  <div className="glossary-hits-list">
                    {glossaryHits.map((g) => (
                      <span key={g.source} className="glossary-chip">
                        {g.source} → {g.target}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            {translateError ? (
              <div className="inline-error">{translateError}</div>
            ) : translatedText ? (
              <div className="translated-prose">
                {translatedText}
                {translating && <span className="streaming-cursor" />}
              </div>
            ) : translating ? (
              <div className="translate-placeholder">正在调用 {providerBadge} 翻译...</div>
            ) : (
              <div className="translate-placeholder">
                在左侧 PDF 用鼠标划选任意词句，此处自动实时显示译文（不遮挡正文阅读）。
              </div>
            )}
          </div>
        </section>

        {/* 可上下拖拽的分栏手柄 */}
        <div className="horizontal-resizer" onMouseDown={handleDividerDrag} title="上下拖拽调整比例" />

        {/* ================= 下半区：自定义模型切换 + 引用与全文联合问答 ================= */}
        <section className="qa-pane" style={{ height: `${Math.round((1 - topPaneRatio) * 100)}%` }}>
          <div className="pane-header">
            <div className="pane-title-group">
              <Sparkles size={15} className="accent-icon" />
              <span className="pane-title">
                {isMultiMode ? `AI 多文献问答 (${multiCount} 篇)` : 'AI 问答'}
              </span>
            </div>

            <div className="pane-actions">
              {/* 自定义问答模型一键下拉切换器 */}
              <select
                className="qa-model-select"
                value={activeProfileId}
                onChange={(e) => onUpdateSettings({ activeAiProfileId: e.target.value })}
                title="随时切换已配置的自定义问答大模型"
              >
                {aiProfiles.map((prof) => (
                  <option key={prof.id} value={prof.id}>
                    {prof.name || prof.model}
                  </option>
                ))}
              </select>

              <button
                type="button"
                className="mini-btn"
                onClick={onOpenSettingsModal}
                title="添加或管理自定义问答模型"
              >
                <SlidersHorizontal size={11} />
                <span>模型</span>
              </button>

              {messages.length > 0 && (
                <button
                  className="mini-btn"
                  onClick={handleCopyAllChat}
                  disabled={asking}
                  title="一键复制当前全部问答记录，可直接粘贴分享给他人或继续追问"
                >
                  {copiedAllChat ? <Check size={12} /> : <Copy size={12} />}
                  <span>{copiedAllChat ? '已复制' : '复制全部'}</span>
                </button>
              )}

              {(messages.length > 0 || highlights.length > 0 || notes.length > 0) && (
                <button
                  className="mini-btn"
                  onClick={handleExportMarkdown}
                  disabled={asking}
                  title="将本篇荧光笔高亮、页面笔记与 AI 问答纪要一键导出为 Markdown 文件"
                >
                  {exportedNotice ? <Check size={12} /> : <Download size={12} />}
                  <span>{exportedNotice ? '已导出' : '导出'}</span>
                </button>
              )}

              {messages.length > 0 && (
                <button
                  className={`mini-btn ${confirmClearChat ? 'danger confirming' : ''}`}
                  onClick={() => {
                    if (confirmClearChat) {
                      setConfirmClearChat(false)
                      onClearChat()
                    } else {
                      setConfirmClearChat(true)
                      setTimeout(() => setConfirmClearChat(false), 3500)
                    }
                  }}
                  disabled={asking}
                  title="清空当前对话（需再次点击确认，防止误删）"
                >
                  <Trash2 size={12} />
                  {confirmClearChat && <span>确认清空?</span>}
                </button>
              )}
            </div>
          </div>

          {/* 单篇阅读时显示原文 + SI 上下文开关条；多篇模式下左侧已绿色标出，此处留白给对话区 */}
          {!isMultiMode && (
            <div className="context-docs-bar">
              <span className="ctx-bar-label">依据：</span>
              {docs.length === 0 ? (
                <span className="ctx-empty">未打开文献</span>
              ) : (
                docs.map((doc) => {
                  const pCount = extractedPageCountByDoc[doc.id]
                  return (
                    <button
                      key={doc.id}
                      type="button"
                      className={`ctx-doc-chip ${doc.includeInContext ? 'active' : ''} role-${doc.role}`}
                      onClick={() => onToggleDocContext(doc.id)}
                      title={`${doc.title}\n点击切换是否将该文档纳入 AI 联合问答上下文`}
                    >
                      <FileText size={11} />
                      <span>
                        {doc.includeInContext ? '✓ ' : ''}
                        {doc.label}
                        {pCount ? ` (${pCount}p)` : doc.exists ? '' : ' (缺失)'}
                      </span>
                    </button>
                  )
                })
              )}
            </div>
          )}

          {/* 消息流 */}
          <div className="qa-messages-area">
            {messages.length === 0 ? (
              <div className="qa-welcome">
                {isMultiMode ? (
                  <p className="qa-welcome-desc">
                    {multiCount < 2 ? (
                      <>
                        已切换为<strong>多文献问答</strong>模式。请在左侧文献库中勾选{' '}
                        <strong>2~10 篇</strong>文献，选满 2 篇后即可直接点击下方多篇快捷词或自由提问。
                      </>
                    ) : (
                      <>
                        当前已载入 <strong>{multiCount} 篇文献</strong>，可直接点击下方
                        <strong>多篇快捷词</strong>生成横向对比表、综述段落，或自由追问；点击{' '}
                        <span className="demo-chip">[文献1 P.x]</span> 可对照核查，也可随时在左侧点开任意 PDF。
                      </>
                    )}
                  </p>
                ) : (
                  <p className="qa-welcome-desc">
                    在 PDF 划选段落后点 <strong>❝ 引用提问</strong>（或按 <code>Ctrl+Q</code>）即可针对具体句子在侧边提问；也可直接自由追问{' '}
                    <strong>原文 + SI</strong> 全文，或点击下方<strong>快捷提示词</strong>一键发问，点击{' '}
                    <span className="demo-chip">[原文 P.x]</span>{' '}
                    <span className="demo-chip si">[SI P.y]</span> 自动跳转。
                  </p>
                )}
              </div>
            ) : (
              messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`chat-bubble ${msg.role} ${msg.error ? 'is-error' : ''}`}
                >
                  {msg.role === 'user' ? (
                    <div className="user-msg-body">
                      {msg.quotes && msg.quotes.length > 0 && (
                        <div className="user-quotes-stack">
                          {msg.quotes.map((qt, idx) => (
                            <div
                              key={qt.id}
                              className="msg-quote-card"
                              onClick={() => onJumpToCitation(qt.docLabel, qt.page)}
                              title={`点击跳回 ${qt.docLabel} 第 ${qt.page} 页`}
                            >
                              <span className="msg-quote-index">#{idx + 1}</span>
                              <span className="msg-quote-badge">
                                [{qt.docLabel} P.{qt.page}]
                              </span>
                              <span className="msg-quote-text">“{qt.text}”</span>
                            </div>
                          ))}
                        </div>
                      )}
                      {!msg.quotes?.length && msg.selectedQuote && (
                        <div className="msg-quote-preview">“{msg.selectedQuote.slice(0, 140)}...”</div>
                      )}
                      {msg.imageDataUrl && (
                        <img src={msg.imageDataUrl} alt="框选图表" className="msg-captured-img" />
                      )}
                      <div>{msg.content}</div>
                    </div>
                  ) : (
                    <div className="assistant-msg-body">
                      <div className="assistant-msg-toolbar">
                        <span className="ctx-meta-tag">
                          {[msg.modelLabel, msg.contextSummary || '全文溯源回答']
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                        <button
                          className="copy-msg-btn"
                          onClick={() => copyText(msg.content, msg.id)}
                          title="复制此条回答（Markdown）"
                        >
                          {copiedMsgId === msg.id ? <Check size={12} /> : <Copy size={12} />}
                          <span>{copiedMsgId === msg.id ? '已复制' : '复制'}</span>
                        </button>
                      </div>

                      <div className="markdown-body">
                        <ReactMarkdown
                          remarkPlugins={[remarkGfm, remarkMath]}
                          rehypePlugins={[rehypeKatex]}
                          components={{
                            a: ({ href, children }) => {
                              if (href && href.startsWith('#cite:')) {
                                const [, rawLabel, rawPage] = href.split(':')
                                const docLabel = decodeURIComponent(rawLabel || '原文')
                                const pageNum = parseInt(rawPage || '1', 10) || 1
                                const isSi = /si|supp|附件/i.test(docLabel)
                                return (
                                  <button
                                    type="button"
                                    className={`cite-chip ${isSi ? 'cite-chip-si' : 'cite-chip-main'}`}
                                    onClick={() => onJumpToCitation(docLabel, pageNum)}
                                    title={`点击切换并跳转到 ${docLabel} 第 ${pageNum} 页`}
                                  >
                                    {children}
                                  </button>
                                )
                              }
                              return (
                                <a href={href} target="_blank" rel="noreferrer">
                                  {children}
                                </a>
                              )
                            }
                          }}
                        >
                          {transformCitationsToLinks(msg.content)}
                        </ReactMarkdown>
                      </div>
                    </div>
                  )}
                </div>
              ))
            )}
            <div ref={chatBottomRef} />
          </div>

          {/* 侧边引用卡片槽 & 附图预览 */}
          {(pendingQuotes.length > 0 || pendingImage) && (
            <div className="pending-quotes-tray">
              {pendingQuotes.length > 0 && (
                <>
                  <div className="quotes-tray-header">
                    <span>
                      已引用 {pendingQuotes.length} 处原文片段（可直接点下方快捷词或输入问题）
                    </span>
                    <button
                      type="button"
                      className="quote-clear-all"
                      onClick={onClearPendingQuotes}
                    >
                      清空引用
                    </button>
                  </div>

                  <div className="quotes-cards-list">
                    {pendingQuotes.map((qt, idx) => (
                      <div key={qt.id} className="pending-quote-card">
                        <span className="pq-index-badge" title={`引用 ${idx + 1}（提问时可直接说“对比引用 ${idx + 1}”）`}>
                          #{idx + 1}
                        </span>
                        <button
                          type="button"
                          className="pq-loc-badge"
                          onClick={() => onJumpToCitation(qt.docLabel, qt.page)}
                          title="点击跳回该引用所在页"
                        >
                          {qt.docLabel} P.{qt.page}
                        </button>
                        <span className="pq-text" title={qt.text}>
                          “{qt.text}”
                        </span>
                        <button
                          type="button"
                          className="pending-close"
                          onClick={() => onRemovePendingQuote(qt.id)}
                          title="移除此条引用"
                        >
                          <X size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {pendingImage && (
                <div className="pending-item">
                  <img src={pendingImage} alt="框选预览" className="pending-thumb" />
                  <div className="pending-img-info">
                    <span className="pending-text">已附框选截图（需视觉模型如 Gemini/Qwen-VL）</span>
                    <div className="pending-img-actions">
                      {onConvertPendingImageToLatex && (
                        <button
                          type="button"
                          className="quote-action-pill"
                          disabled={asking}
                          onClick={onConvertPendingImageToLatex}
                          title="调用当前视觉大模型将截图公式一键识别为可复制 LaTeX 源码"
                        >
                          <Sigma size={10} />
                          <span>转 LaTeX 公式</span>
                        </button>
                      )}
                      {onPinPendingImage && (
                        <button
                          type="button"
                          className="quote-action-pill"
                          onClick={onPinPendingImage}
                          title="将此截图钉在 PDF 角落悬浮对照阅读"
                        >
                          <Pin size={10} />
                          <span>钉住对照</span>
                        </button>
                      )}
                    </div>
                  </div>
                  <button onClick={onClearPendingImage} className="pending-close">
                    <X size={12} />
                  </button>
                </div>
              )}
            </div>
          )}

          {/* 合并后的可自定义快捷提示词 + 输入框 */}
          <div className="qa-composer-wrapper">
            <div className="qa-composer-toolbar">
              <div className="composer-right-tools" style={{ marginLeft: 'auto' }}>
                {questionInput.trim().length > 0 && (
                  <button
                    type="button"
                    className="uqp-save-input-btn"
                    onClick={handleQuickSaveInputAsPrompt}
                    title="将下方输入框里写好的问题一键保存为快捷提示词"
                  >
                    {savedPromptTick ? <Check size={11} /> : <BookmarkPlus size={11} />}
                    <span>{savedPromptTick ? '已存' : '存为快捷词'}</span>
                  </button>
                )}

                <button
                  type="button"
                  className="uqp-toggle-btn"
                  onClick={() => setShowQuickPrompts((v) => !v)}
                  title="展开或收起快捷提示词栏"
                >
                  {showQuickPrompts ? <ChevronDown size={11} /> : <ChevronUp size={11} />}
                  <span>快捷词 ({quickPrompts.length})</span>
                </button>

                <button
                  type="button"
                  className="uqp-add-btn"
                  onClick={() =>
                    isMultiMode && onOpenMultiPromptsSettings
                      ? onOpenMultiPromptsSettings()
                      : onOpenPromptsSettings
                        ? onOpenPromptsSettings()
                        : onOpenSettingsModal()
                  }
                  title={
                    isMultiMode
                      ? '在「设置 → 快捷词 → 多篇对比快捷词」中管理'
                      : '在「设置 → 快捷词」中新增、修改或删除快捷提示词'
                  }
                >
                  <SlidersHorizontal size={10} />
                  <span>管理</span>
                </button>
              </div>
            </div>

            {showQuickPrompts && (
              <div className="unified-quick-prompts-bar">
                {quickPrompts.length === 0 ? (
                  <div className="uqp-empty-row">
                    <span>暂无快捷提示词</span>
                    <button
                      type="button"
                      className="uqp-text-btn"
                      onClick={() =>
                        onOpenPromptsSettings ? onOpenPromptsSettings() : onOpenSettingsModal()
                      }
                    >
                      前往设置添加
                    </button>
                    <button
                      type="button"
                      className="uqp-text-btn"
                      onClick={handleRestoreDefaultPrompts}
                    >
                      恢复默认
                    </button>
                  </div>
                ) : (
                  <div className="unified-qp-chips">
                    {quickPrompts.map((qp) => (
                      <button
                        key={qp.id}
                        type="button"
                        className="uqp-clean-pill"
                        disabled={asking}
                        onClick={(e) => handleTriggerQuickPrompt(qp, e.shiftKey)}
                        title={`${qp.prompt}\n（左键直接提问 · Shift+左键填入输入框）`}
                      >
                        {qp.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="qa-input-bar">
              <textarea
                ref={askTextareaRef}
                rows={2}
                placeholder={
                  isMultiMode
                    ? multiCount < 2
                      ? `请先在左侧勾选至少 2 篇文献（当前已选 ${multiCount} 篇）...`
                      : `针对已选的 ${multiCount} 篇文献自由提问，或点击上方多篇快捷词一键生成...`
                    : docs.length === 0
                      ? '请先打开一篇文献...'
                      : pendingQuotes.length > 0
                        ? '输入针对上述引用段落的问题（直接按 Enter 可一键解读该引用）...'
                        : '针对原文与 SI 提问，或点上方「+ 引用当前划选」针对具体句子提问...'
                }
                value={questionInput}
                onChange={(e) => setQuestionInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    if (!asking) handleSend()
                  }
                }}
              />
              {asking ? (
                <button className="send-btn stop" onClick={onStopAsk} title="停止生成">
                  <Square size={15} />
                </button>
              ) : (
                <button
                  className="send-btn"
                  disabled={!questionInput.trim() && !pendingImage && pendingQuotes.length === 0}
                  onClick={handleSend}
                  title="发送提问"
                >
                  <Send size={15} />
                </button>
              )}
            </div>
          </div>
        </section>
      </div>
    )
  }
)
RightAssistantPanel.displayName = 'RightAssistantPanel'
