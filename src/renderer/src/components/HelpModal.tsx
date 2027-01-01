import React, { useEffect, useState } from 'react'
import { X, Keyboard, Sparkles, Share2, Check, ExternalLink, MessageSquarePlus } from 'lucide-react'

interface HelpModalProps {
  open: boolean
  onClose: () => void
}

const REPO_URL = 'https://github.com/moyuscholar/PaperCrane'
const ISSUES_URL = 'https://github.com/moyuscholar/PaperCrane/issues'
const SHARE_TEXT = `推荐一款免费开源的科研文献伴读器「纸鹤研读 · PaperCrane」（作者：Moyu Scholar）：直连本机 Zotero、内置三档免 Ollama 离线划词翻译、8 大标准学科 7,400+ 术语词库、主文 + SI 跨文档溯源 AI 问答，保护未发表手稿隐私！开源地址：${REPO_URL}`

const SHORTCUTS: Array<{ keys: string[]; desc: string }> = [
  { keys: ['Ctrl', 'F'], desc: 'PDF 正文页内搜索关键词' },
  { keys: ['Ctrl', 'Shift', 'F'], desc: '搜索当前文件夹内文献' },
  { keys: ['Ctrl', '滚轮'], desc: '缩放 PDF 页面（或缩放钉住的图表窗）' },
  { keys: ['Alt', '← / →'], desc: '跳页后一键返回原阅读位置 / 前进' },
  { keys: ['Ctrl', 'Q'], desc: '将选中段落引用到右侧 AI 问答' },
  { keys: ['Ctrl', 'S'], desc: '保存当前批注与笔记到原条目目录' },
  { keys: ['Ctrl', 'Shift', 'S'], desc: '另存为批注与笔记到指定目录' },
  { keys: ['Ctrl', 'Z / Y'], desc: '撤销 / 重做画笔、荧光笔与便签' },
  { keys: ['Esc'], desc: '退出当前画笔/橡皮/钉图工具，恢复文字选择' },
  { keys: ['Ctrl', 'B'], desc: '展开或收起左侧文献库栏' },
  { keys: ['Ctrl', '\\'], desc: '展开或收起右侧翻译与问答栏' },
  { keys: ['F1'], desc: '随时打开或关闭本说明窗口' }
]

const TIPS: Array<{ title: string; detail: string }> = [
  {
    title: '划词即译（内置三档离线模型 + 8 大学科词库）',
    detail:
      '拖动选中英文段落即可实时翻译；在「设置 → 翻译与词库」可一键下载内置离线翻译模型（免装 Ollama，断网可用）或连接本机 Ollama，并可多选 8 大标准学科词库与在线编辑个人词条。'
  },
  {
    title: '框选图表钉住对照（自由拖拽缩放）',
    detail:
      '点击工具栏「钉图」框选任意图表/公式钉在角落；拖动标题栏移动、拖动右下角/右边沿或 Ctrl+滚轮自由调大小，双击标题栏折叠。'
  },
  {
    title: '悬停 Fig. / [41] 折叠预览',
    detail:
      '鼠标移到正文中的 Fig. / Table 引用处会弹出紧凑胶囊条，点「展开预览」可看大图或钉住对照，点「跳至 P.x」直达目标页。'
  },
  {
    title: '目录 / 批注 / 整篇笔记三合一抽屉',
    detail:
      '点 PDF 左上角抽屉图标可切换目录、批注与整篇笔记；有批注时支持按「全部 / 笔记 / 高亮」筛选，点击任意一条直接跳回对应页码。'
  },
  {
    title: '独立分色标签与无损保存',
    detail:
      '同一文献的原文（蓝）/ 双语（绿）/ SI（琥珀）可在上方同时展开并横向拖动调序，各自独立记忆页码与缩放；点击顶栏「保存」直接写入 Zotero 原条目目录（绝不改动 Zotero 数据库）。'
  }
]

export const HelpModal: React.FC<HelpModalProps> = ({ open, onClose }) => {
  const [copiedShare, setCopiedShare] = useState(false)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  const handleCopyShare = async () => {
    try {
      await navigator.clipboard.writeText(SHARE_TEXT)
      setCopiedShare(true)
      window.setTimeout(() => setCopiedShare(false), 2200)
    } catch {
      // ignore
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card help-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="help-modal-title-row">
            <Keyboard size={16} />
            <h3>纸鹤研读（PaperCrane）· 快捷键与使用说明</h3>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} title="关闭 (Esc)">
            <X size={16} />
          </button>
        </div>

        <div className="help-modal-body">
          <section className="help-section">
            <div className="help-section-title">
              <Keyboard size={14} />
              <span>常用快捷键</span>
            </div>
            <div className="help-shortcut-list">
              {SHORTCUTS.map((item) => (
                <div key={item.desc} className="help-shortcut-row">
                  <span className="help-shortcut-desc">{item.desc}</span>
                  <span className="help-kbd-group">
                    {item.keys.map((k, idx) => (
                      <React.Fragment key={k}>
                        {idx > 0 && <span className="help-kbd-plus">+</span>}
                        <kbd className="help-kbd">{k}</kbd>
                      </React.Fragment>
                    ))}
                  </span>
                </div>
              ))}
            </div>
          </section>

          <section className="help-section">
            <div className="help-section-title">
              <Sparkles size={14} />
              <span>核心功能与高效玩法</span>
            </div>
            <div className="help-tips-list">
              {TIPS.map((tip) => (
                <div key={tip.title} className="help-tip-card">
                  <div className="help-tip-title">{tip.title}</div>
                  <div className="help-tip-detail">{tip.detail}</div>
                </div>
              ))}
            </div>
          </section>
        </div>

        <div className="modal-footer help-modal-footer">
          <div className="help-about-author">
            <span>作者：<strong>Moyu Scholar</strong> · MIT-NC 开源</span>
            <span className="help-about-sep">·</span>
            <span className="help-footer-hint">按 F1 随时呼出</span>
          </div>
          <div className="help-footer-actions">
            <button
              type="button"
              className="secondary-btn"
              onClick={() => void handleCopyShare()}
              title="一键复制软件推荐文案与开源地址，发给他人"
            >
              {copiedShare ? <Check size={13} /> : <Share2 size={13} />}
              <span>{copiedShare ? '已复制分享文案' : '分享本软件'}</span>
            </button>
            <button
              type="button"
              className="secondary-btn"
              onClick={() => void window.paperApi.openExternalUrl(ISSUES_URL)}
              title="前往 GitHub Issues 反馈 Bug 或提出新功能建议"
            >
              <MessageSquarePlus size={13} />
              <span>反馈建议</span>
            </button>
            <button
              type="button"
              className="primary-btn"
              onClick={() => void window.paperApi.openExternalUrl(REPO_URL)}
              title="打开纸鹤研读（PaperCrane）GitHub 开源主页"
            >
              <ExternalLink size={13} />
              <span>GitHub</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
