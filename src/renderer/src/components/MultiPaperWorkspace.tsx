import React, { useEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import {
  Check,
  Copy,
  Download,
  Send,
  Sparkles,
  Square,
  Trash2,
  ChevronDown,
  ChevronUp,
  SlidersHorizontal
} from 'lucide-react'
import { AppSettings, ChatMessage, QuickPromptItem } from '@shared/types'

const FALLBACK_MULTI_PROMPTS: QuickPromptItem[] = [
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

interface MultiPaperWorkspaceProps {
  titles: Array<{ itemId: number; tag: string; title: string; year: string }>
  settings: AppSettings
  messages: ChatMessage[]
  asking: boolean
  onSelectAiProfile: (profileId: string) => void
  onRunCustomMultiPrompt: (item: QuickPromptItem) => void
  onOpenMultiPromptsSettings: () => void
  onAskQuestion: (question: string) => void
  onStopAsk: () => void
  onClearChat: () => void
  onRemovePaper: (itemId: number) => void
  onAdjustPapers: () => void
  onExit: () => void
  onUpdateNotice: (msg: string) => void
}

export const MultiPaperWorkspace: React.FC<MultiPaperWorkspaceProps> = ({
  titles,
  settings,
  messages,
  asking,
  onSelectAiProfile,
  onRunCustomMultiPrompt,
  onOpenMultiPromptsSettings,
  onAskQuestion,
  onStopAsk,
  onClearChat,
  onRemovePaper,
  onAdjustPapers,
  onExit,
  onUpdateNotice
}) => {
  const [input, setInput] = useState('')
  const [papersExpanded, setPapersExpanded] = useState(true)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [copiedAll, setCopiedAll] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const [confirmExit, setConfirmExit] = useState(false)
  const [exported, setExported] = useState(false)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  useEffect(() => {
    const el = scrollRef.current
    if (el) {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
    }
  }, [messages, asking])

  const aiProfiles = settings.aiProfiles || []
  const activeProfileId = settings.activeAiProfileId || aiProfiles[0]?.id || ''
  const multiPrompts =
    Array.isArray(settings.multiQuickPrompts) && settings.multiQuickPrompts.length > 0
      ? settings.multiQuickPrompts
      : FALLBACK_MULTI_PROMPTS

  const handleSend = () => {
    const q = input.trim()
    if (!q || asking) return
    setInput('')
    onAskQuestion(q)
  }

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedId(id)
      setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1500)
    } catch {
      // ignore
    }
  }

  const handleCopyAll = async () => {
    if (messages.length === 0) return
    const lines: string[] = [
      `# 多篇文献联合研读（${titles.length} 篇）`,
      '',
      ...titles.map((t) => `- **${t.tag}**：${t.title}${t.year ? ` (${t.year})` : ''}`),
      '',
      '---',
      ''
    ]
    let round = 0
    for (const m of messages) {
      if (m.role === 'user') {
        round += 1
        lines.push(`**Q${round}**：${m.content}`, '')
      } else {
        lines.push(m.content || '（空）', '', '---', '')
      }
    }
    try {
      await navigator.clipboard.writeText(lines.join('\n'))
      setCopiedAll(true)
      onUpdateNotice('已复制全部多篇问答记录到剪贴板')
      setTimeout(() => setCopiedAll(false), 1800)
    } catch {
      // ignore
    }
  }

  const handleExport = async () => {
    if (messages.length === 0) return
    const nowStr = new Date().toLocaleString('zh-CN', { hour12: false })
    const lines: string[] = [
      `# 多篇文献联合研读（${titles.length} 篇）`,
      '',
      `- **导出时间**：${nowStr}`,
      '',
      '## 纳入研读文献',
      '',
      ...titles.map((t) => `- **${t.tag}**：${t.title}${t.year ? ` (${t.year})` : ''}`),
      '',
      '---',
      ''
    ]
    let round = 0
    for (const m of messages) {
      if (m.role === 'user') {
        round += 1
        lines.push(`## Q${round}`, '', m.content, '')
      } else {
        if (m.modelLabel) lines.push(`*${m.modelLabel}*`, '')
        lines.push(m.content || '（空）', '', '---', '')
      }
    }
    const saved = await window.paperApi.saveMarkdown(
      `多篇联合研读-${titles.length}篇`,
      lines.join('\n')
    )
    if (saved) {
      setExported(true)
      onUpdateNotice(`已导出多篇研读纪要：${saved.split(/[\\/]/).pop()}`)
      setTimeout(() => setExported(false), 1800)
    }
  }

  return (
    <div className="mp-workspace-root">
      {/* 顶部清爽工作栏 */}
      <div className="mp-ws-header">
        <div className="mp-ws-header-left">
          <div className="mp-ws-title">
            <Sparkles size={15} className="accent-icon" />
            <span>多篇联合研读（{titles.length} 篇）</span>
          </div>
          <button
            type="button"
            className="uqp-toggle-btn"
            onClick={() => setPapersExpanded((v) => !v)}
          >
            {papersExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            <span>{papersExpanded ? '收起文献列表' : '展开文献列表'}</span>
          </button>
        </div>

        <div className="mp-ws-header-right">
          {aiProfiles.length > 0 && (
            <select
              className="qa-model-select"
              value={activeProfileId}
              onChange={(e) => onSelectAiProfile(e.target.value)}
              title="切换当前使用的 AI 模型"
            >
              {aiProfiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name || p.model}
                </option>
              ))}
            </select>
          )}
          {messages.length > 0 && (
            <>
              <button
                type="button"
                className="mini-btn"
                disabled={asking}
                onClick={handleCopyAll}
                title="一键复制当前全部多篇对比与问答记录，方便直接粘贴分享"
              >
                {copiedAll ? <Check size={12} /> : <Copy size={12} />}
                <span>{copiedAll ? '已复制' : '复制全部'}</span>
              </button>
              <button
                type="button"
                className="mini-btn"
                disabled={asking}
                onClick={handleExport}
                title="将当前多篇对比表与全部问答保存为 Markdown"
              >
                {exported ? <Check size={12} /> : <Download size={12} />}
                <span>{exported ? '已保存' : '保存结果'}</span>
              </button>
              <button
                type="button"
                className={`mini-btn ${confirmClear ? 'danger confirming' : ''}`}
                disabled={asking}
                onClick={() => {
                  if (confirmClear) {
                    setConfirmClear(false)
                    onClearChat()
                  } else {
                    setConfirmClear(true)
                    setTimeout(() => setConfirmClear(false), 3500)
                  }
                }}
                title="清空当前多篇对话"
              >
                <Trash2 size={12} />
                {confirmClear && <span>确认清空?</span>}
              </button>
            </>
          )}
          <button
            type="button"
            className={`mp-exit-btn ${confirmExit ? 'confirming' : ''}`}
            onClick={() => {
              if (confirmExit) {
                setConfirmExit(false)
                onExit()
              } else {
                setConfirmExit(true)
                setTimeout(() => setConfirmExit(false), 3500)
              }
            }}
            title={
              confirmExit
                ? '再次点击确认退出多篇联合研读（将清空本次多篇选择与对话）'
                : '退出多篇联合研读（需二次点击确认，防止误删）'
            }
          >
            {confirmExit ? '确认退出?' : '退出多篇'}
          </button>
        </div>
      </div>

      {/* 可折叠文献清单 + 一键分析模式栏 */}
      {papersExpanded && (
        <div className="mp-ws-papers-strip">
          <div className="mp-ws-pills">
            {titles.map((p) => (
              <span key={p.itemId} className="mp-paper-pill" title={`${p.title} (${p.year})`}>
                <strong>{p.tag}</strong>
                <span>
                  {p.title.slice(0, 26)}
                  {p.title.length > 26 ? '…' : ''}
                </span>
              </span>
            ))}
          </div>
          <div className="mp-ws-mode-row">
            <span className="mp-ws-mode-label">多篇快捷词：</span>
            {multiPrompts.map((qp) => (
              <button
                key={qp.id}
                type="button"
                className="mp-quick-btn"
                disabled={asking}
                onClick={() => onRunCustomMultiPrompt(qp)}
                title={qp.prompt}
              >
                {qp.label}
              </button>
            ))}
            <button
              type="button"
              className="uqp-add-btn"
              onClick={onOpenMultiPromptsSettings}
              title="在「设置 → 快捷词 → 多篇对比快捷词」中自由增删修改"
            >
              <SlidersHorizontal size={10} />
              <span>管理</span>
            </button>
          </div>
        </div>
      )}

      {/* 宽屏结果展示与对话区 */}
      <div ref={scrollRef} className="mp-ws-messages">
        {messages.length === 0 ? (
          <div className="mp-ws-empty">
            <h3>已载入 {titles.length} 篇文献，随时开始多篇联合研读</h3>
            <p>
              点上方快捷词一键生成宽屏对比结果，也可以直接在下方输入框自由追问这{' '}
              {titles.length} 篇文献。点左侧「解锁勾选」可随时增删文献。
            </p>
          </div>
        ) : (
          <div className="mp-ws-stream">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`mp-msg-card ${msg.role} ${msg.error ? 'is-error' : ''}`}
              >
                {msg.role === 'user' ? (
                  <div className="mp-msg-user-text">{msg.content}</div>
                ) : (
                  <div className="mp-msg-assistant-body">
                    <div className="mp-msg-meta-row">
                      <span>{msg.modelLabel || 'AI 分析'}</span>
                      {msg.content && (
                        <button
                          type="button"
                          className="uqp-text-btn"
                          onClick={() => handleCopy(msg.id, msg.content)}
                        >
                          {copiedId === msg.id ? <Check size={11} /> : <Copy size={11} />}
                          <span>{copiedId === msg.id ? '已复制' : '复制全文'}</span>
                        </button>
                      )}
                    </div>
                    <div className="markdown-body mp-wide-markdown">
                      <ReactMarkdown
                        remarkPlugins={[remarkGfm, remarkMath]}
                        rehypePlugins={[rehypeKatex]}
                      >
                        {msg.content || (asking ? '正在综合分析多篇文献，请稍候...' : '')}
                      </ReactMarkdown>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 底部宽屏自由提问栏 */}
      <div className="mp-ws-composer">
        <textarea
          ref={textareaRef}
          rows={2}
          placeholder={`针对当前 ${titles.length} 篇文献自由提问（如：对比文献1与文献3的制备温度与性能差异、哪篇最容易复现...），Enter 发送`}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              handleSend()
            }
          }}
        />
        {asking ? (
          <button type="button" className="send-btn stop" onClick={onStopAsk} title="停止生成">
            <Square size={14} />
          </button>
        ) : (
          <button
            type="button"
            className="send-btn"
            disabled={!input.trim()}
            onClick={handleSend}
            title="发送提问 (Enter)"
          >
            <Send size={14} />
          </button>
        )}
      </div>
    </div>
  )
}
