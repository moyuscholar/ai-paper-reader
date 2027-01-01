import React, { useEffect, useState } from 'react'
import {
  X,
  RefreshCw,
  FolderSearch,
  Plus,
  Trash2,
  RotateCcw,
  Languages,
  Sparkles,
  Palette,
  FolderOpen,
  Download,
  Upload,
  Copy,
  Check,
  Pipette,
  MessageSquareText,
  Pencil,
  MonitorCog
} from 'lucide-react'
import {
  AiModelProfile,
  AppSettings,
  BackupExportOptions,
  BuiltinOfflineTierId,
  CloseAction,
  GlossaryMode,
  GlossaryPackInfo,
  GlossaryTermItem,
  OfflineDownloadProgressPayload,
  OfflineTranslateStatusSnapshot,
  QuickPromptItem,
  TranslateProvider
} from '@shared/types'

export type SettingsTabId = 'general' | 'translate' | 'ai' | 'prompts' | 'multiPrompts' | 'pen' | 'library'

const DEFAULT_MULTI_SETTINGS_PROMPTS: QuickPromptItem[] = [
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

const DEFAULT_SETTINGS_PROMPTS: QuickPromptItem[] = [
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

const DEFAULT_PEN_PALETTE: string[] = [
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

const EXTENDED_COLOR_PRESETS: Array<{ hex: string; name: string }> = [
  { hex: '#dc2626', name: '深红' },
  { hex: '#f97316', name: '亮橙' },
  { hex: '#eab308', name: '姜黄' },
  { hex: '#84cc16', name: '草绿' },
  { hex: '#10b981', name: '翠绿' },
  { hex: '#06b6d4', name: '湖青' },
  { hex: '#0284c7', name: '天蓝' },
  { hex: '#4f46e5', name: '靛蓝' },
  { hex: '#9333ea', name: '深紫' },
  { hex: '#ec4899', name: '桃粉' },
  { hex: '#be123c', name: '酒红' },
  { hex: '#b45309', name: '赭石' },
  { hex: '#4d7c0f', name: '橄榄' },
  { hex: '#0f766e', name: '黛青' },
  { hex: '#334155', name: '墨灰' },
  { hex: '#94a3b8', name: '浅银' }
]

interface SettingsModalProps {
  open: boolean
  initialTab?: SettingsTabId
  settings: AppSettings
  appTheme?: 'light' | 'sepia' | 'dark'
  onChangeAppTheme?: (theme: 'light' | 'sepia' | 'dark') => void
  detectedZoteroDir: string
  onClose: () => void
  onSave: (next: AppSettings) => void
}

const PROVIDER_SERIES_PRESETS = [
  {
    label: 'DeepSeek（高性价比主力）',
    url: 'https://api.deepseek.com/v1',
    placeholderModel: 'deepseek-flash',
    examples: 'deepseek-flash（V4.1 高速主力/支持识图）、deepseek-v4-pro（旗舰深度版）'
  },
  {
    label: '智谱清言（含免费模型 / 识图）',
    url: 'https://open.bigmodel.cn/api/paas/v4',
    placeholderModel: 'glm-4-flash',
    examples: 'glm-4-flash（免费对话）、glm-4v-flash（免费识图/转公式）'
  },
  {
    label: '通义千问（长文本 / 识图强）',
    url: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    placeholderModel: 'qwen-plus',
    examples: 'qwen-plus（通用）、qwen-long（长文献）、qwen-vl-max（识图）'
  },
  {
    label: '豆包（火山方舟 · 低价大额）',
    url: 'https://ark.cn-beijing.volces.com/api/v3',
    placeholderModel: 'doubao-1-5-pro-32k-250115',
    examples: '在火山方舟控制台复制你的推理接入点 ID（如 ep-xxxx）或官方模型名'
  },
  {
    label: 'Kimi（长论文阅读）',
    url: 'https://api.moonshot.cn/v1',
    placeholderModel: 'moonshot-v1-auto',
    examples: 'moonshot-v1-auto（自动匹配长度）、moonshot-v1-128k（超长文献）'
  },
  {
    label: '腾讯混元（含免费模型）',
    url: 'https://api.hunyuan.cloud.tencent.com/v1',
    placeholderModel: 'hunyuan-lite',
    examples: 'hunyuan-lite（免费）、hunyuan-turbos-latest（高速主力）'
  },
  {
    label: '硅基流动（聚合开源模型）',
    url: 'https://api.siliconflow.cn/v1',
    placeholderModel: 'deepseek-ai/DeepSeek-V3',
    examples: 'deepseek-ai/DeepSeek-V3、Qwen/Qwen2.5-7B-Instruct（免费）'
  }
]

function normalizeProviderKey(url: string): string {
  return (url || '').trim().replace(/\/+$/, '').toLowerCase()
}

function getProviderDisplayName(url: string): string {
  const norm = normalizeProviderKey(url)
  const hit = PROVIDER_SERIES_PRESETS.find((p) => normalizeProviderKey(p.url) === norm)
  if (hit) return hit.label.split('（')[0].trim()
  if (!norm) return '自定义服务商'
  try {
    return new URL(norm).hostname
  } catch {
    return norm.slice(0, 22)
  }
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  initialTab = 'translate',
  settings,
  appTheme = 'light',
  onChangeAppTheme,
  detectedZoteroDir,
  onClose,
  onSave
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTabId>(initialTab)
  const [draft, setDraft] = useState<AppSettings>(settings)
  const [selectedProviderKey, setSelectedProviderKey] = useState<string>('')
  const [autoLaunch, setAutoLaunch] = useState<boolean>(false)
  const [exportModalOpen, setExportModalOpen] = useState(false)
  const [exportOpts, setExportOpts] = useState<BackupExportOptions>({
    includeBasicSettings: true,
    includeQuickPrompts: true,
    includePenPalette: true,
    includeGlossary: true,
    includeAiModels: true,
    includeApiKeys: false,
    includeAnnotations: true
  })
  const [ollamaModels, setOllamaModels] = useState<string[]>([])
  const [probingOllama, setProbingOllama] = useState(false)
  const [ollamaProbeMsg, setOllamaProbeMsg] = useState<string | null>(null)
  const [offlineStatus, setOfflineStatus] = useState<OfflineTranslateStatusSnapshot | null>(null)
  const [offlineProgress, setOfflineProgress] = useState<
    Record<string, OfflineDownloadProgressPayload>
  >({})
  const [offlineNotice, setOfflineNotice] = useState<string | null>(null)
  const [glossaryPacks, setGlossaryPacks] = useState<GlossaryPackInfo[]>([])
  const [newPackName, setNewPackName] = useState('')
  const [creatingPack, setCreatingPack] = useState(false)
  const [editorPack, setEditorPack] = useState<GlossaryPackInfo | null>(null)
  const [editorEntries, setEditorEntries] = useState<GlossaryTermItem[]>([])
  const [editorSearch, setEditorSearch] = useState('')
  const [editorNewSource, setEditorNewSource] = useState('')
  const [editorNewTarget, setEditorNewTarget] = useState('')
  const [editorLimit, setEditorLimit] = useState(120)
  const [savingEditor, setSavingEditor] = useState(false)
  const [newPenHex, setNewPenHex] = useState('#0284c7')
  const [aiDomainInput, setAiDomainInput] = useState('')
  const [generatingGlossary, setGeneratingGlossary] = useState(false)
  const [glossaryNotice, setGlossaryNotice] = useState<string | null>(null)
  const [copiedPrompt, setCopiedPrompt] = useState(false)
  const [editingQpId, setEditingQpId] = useState<string | null>(null)
  const [qpLabelDraft, setQpLabelDraft] = useState('')
  const [qpPromptDraft, setQpPromptDraft] = useState('')
  const [promptScope, setPromptScope] = useState<'single' | 'multi'>('single')
  const [confirmKey, setConfirmKey] = useState<string | null>(null)
  const [settingsFeedback, setSettingsFeedback] = useState<string | null>(null)

  const flashFeedback = (msg: string) => {
    setSettingsFeedback(msg)
    setTimeout(() => {
      setSettingsFeedback((cur) => (cur === msg ? null : cur))
    }, 3200)
  }

  const armConfirm = (key: string): boolean => {
    if (confirmKey === key) {
      setConfirmKey(null)
      return true
    }
    setConfirmKey(key)
    setTimeout(() => {
      setConfirmKey((cur) => (cur === key ? null : cur))
    }, 3500)
    return false
  }

  const activeGlossaryIds: string[] = Array.isArray(draft.activeGlossaryIds)
    ? draft.activeGlossaryIds
    : draft.glossaryMode === 'off'
      ? []
      : draft.glossaryMode === 'custom' && draft.glossaryPath?.trim()
        ? [`file:${draft.glossaryPath.trim()}`]
        : []

  const updateActiveGlossaryIds = (nextIds: string[]) => {
    const uniq = Array.from(new Set(nextIds))
    const firstFile = uniq.find((id) => id.startsWith('file:'))
    const nextMode: GlossaryMode =
      uniq.length === 0 ? 'off' : firstFile ? 'custom' : 'builtin'
    setDraft((d) => ({
      ...d,
      activeGlossaryIds: uniq,
      glossaryMode: nextMode,
      ...(firstFile ? { glossaryPath: firstFile.slice(5) } : {})
    }))
  }
  const singleQuickPrompts: QuickPromptItem[] = Array.isArray(draft.quickPrompts)
    ? draft.quickPrompts
    : DEFAULT_SETTINGS_PROMPTS
  const multiQuickPrompts: QuickPromptItem[] = Array.isArray(draft.multiQuickPrompts)
    ? draft.multiQuickPrompts
    : DEFAULT_MULTI_SETTINGS_PROMPTS
  const activeScopedPrompts = promptScope === 'single' ? singleQuickPrompts : multiQuickPrompts

  const handleSaveQuickPrompt = () => {
    const cleanPrompt = qpPromptDraft.trim()
    if (!cleanPrompt) return
    const cleanLabel = qpLabelDraft.trim() || cleanPrompt.slice(0, 10)
    const nextList = editingQpId
      ? activeScopedPrompts.map((item) =>
          item.id === editingQpId ? { ...item, label: cleanLabel, prompt: cleanPrompt } : item
        )
      : [
          ...activeScopedPrompts,
          {
            id: `${promptScope === 'single' ? 'qp' : 'mqp'}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            label: cleanLabel,
            prompt: cleanPrompt
          }
        ]
    setDraft((prev) =>
      promptScope === 'single'
        ? { ...prev, quickPrompts: nextList }
        : { ...prev, multiQuickPrompts: nextList }
    )
    flashFeedback(editingQpId ? `已更新快捷词「${cleanLabel}」` : `已添加快捷词「${cleanLabel}」`)
    setEditingQpId(null)
    setQpLabelDraft('')
    setQpPromptDraft('')
  }

  const handleDeleteQuickPrompt = (id: string) => {
    const target = activeScopedPrompts.find((item) => item.id === id)
    const filtered = activeScopedPrompts.filter((item) => item.id !== id)
    setDraft((prev) =>
      promptScope === 'single'
        ? { ...prev, quickPrompts: filtered }
        : { ...prev, multiQuickPrompts: filtered }
    )
    if (target) flashFeedback(`已移除快捷词「${target.label}」`)
    if (editingQpId === id) {
      setEditingQpId(null)
      setQpLabelDraft('')
      setQpPromptDraft('')
    }
  }

  const penPalette =
    Array.isArray(draft.penPalette) && draft.penPalette.length > 0
      ? draft.penPalette
      : DEFAULT_PEN_PALETTE

  const handleAddPenColor = (overrideHex?: string) => {
    const clean = (overrideHex ?? newPenHex).trim().toLowerCase()
    if (!/^#[0-9a-f]{6}$/.test(clean)) return
    if (penPalette.some((c) => c.toLowerCase() === clean)) {
      flashFeedback(`颜色 ${clean} 已在色板中`)
      return
    }
    setDraft((prev) => ({ ...prev, penPalette: [...penPalette, clean] }))
    flashFeedback(`已加入画笔颜色 ${clean}`)
  }

  const handleTogglePresetColor = (hex: string) => {
    const exists = penPalette.some((c) => c.toLowerCase() === hex.toLowerCase())
    if (exists) {
      handleRemovePenColor(hex)
    } else {
      handleAddPenColor(hex)
    }
  }

  const handlePickFromScreen = async () => {
    const EyeDropperCtor = (
      window as unknown as {
        EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> }
      }
    ).EyeDropper
    if (!EyeDropperCtor) return
    try {
      const res = await new EyeDropperCtor().open()
      if (res?.sRGBHex) {
        setNewPenHex(res.sRGBHex)
        handleAddPenColor(res.sRGBHex)
      }
    } catch {
      // user cancelled eyedropper
    }
  }

  const handleRemovePenColor = (hex: string) => {
    if (penPalette.length <= 1) return
    setDraft((prev) => ({
      ...prev,
      penPalette: penPalette.filter((c) => c.toLowerCase() !== hex.toLowerCase())
    }))
  }

  useEffect(() => {
    if (open) {
      if (initialTab === 'multiPrompts') {
        setActiveTab('prompts')
        setPromptScope('multi')
      } else {
        setActiveTab(initialTab)
        if (initialTab === 'prompts') setPromptScope('single')
      }
      setDraft(settings)
      setGlossaryNotice(null)
      setOllamaProbeMsg(null)
      setOfflineNotice(null)
      window.paperApi
        .getOfflineTranslateStatus()
        .then((st) => setOfflineStatus(st))
        .catch(() => {})
      const activeProf =
        settings.aiProfiles?.find((p) => p.id === settings.activeAiProfileId) ||
        settings.aiProfiles?.[0]
      setSelectedProviderKey(normalizeProviderKey(activeProf?.baseUrl || ''))
      void window.paperApi.getAutoLaunch().then(setAutoLaunch)
      void refreshOllama(settings.ollamaHost, false)
      void window.paperApi.listGlossaryPacks().then(setGlossaryPacks).catch(() => {})
      setEditorPack(null)
    }
  }, [open, initialTab, settings])

  const refreshOllama = async (host?: string, showFeedback = true) => {
    setProbingOllama(true)
    if (showFeedback) {
      setOllamaProbeMsg('正在探测本机 Ollama 模型...')
    }
    try {
      const list = await window.paperApi.listOllamaModels(host || draft.ollamaHost)
      setOllamaModels(list)
      if (list.length > 0 && !draft.ollamaTranslateModel) {
        setDraft((d) => ({ ...d, ollamaTranslateModel: list[0] }))
      }
      if (showFeedback) {
        setOllamaProbeMsg(
          list.length > 0
            ? `已探测到 ${list.length} 个模型：${list.join('、')}`
            : '未探测到可用模型（请确认 Ollama 服务地址正确且已下载模型）'
        )
      }
    } catch (err) {
      if (showFeedback) {
        setOllamaProbeMsg(`探测失败：${err instanceof Error ? err.message : String(err)}`)
      }
    } finally {
      setProbingOllama(false)
    }
  }

  const handlePickZotero = async () => {
    const dir = await window.paperApi.pickZoteroDir()
    if (dir) {
      setDraft((d) => ({ ...d, zoteroDataDir: dir }))
    }
  }

  const refreshGlossaryPacks = async () => {
    try {
      const list = await window.paperApi.listGlossaryPacks()
      setGlossaryPacks(list)
    } catch {
      // ignore
    }
  }

  const handleToggleGlossaryPack = (packId: string) => {
    if (activeGlossaryIds.includes(packId)) {
      updateActiveGlossaryIds(activeGlossaryIds.filter((id) => id !== packId))
    } else {
      updateActiveGlossaryIds([...activeGlossaryIds, packId])
    }
  }

  const handleImportGlossaryCsv = async () => {
    const created = await window.paperApi.importGlossaryCsv()
    if (!created) return
    await refreshGlossaryPacks()
    updateActiveGlossaryIds([...activeGlossaryIds, created.id])
    setGlossaryNotice(`已导入并勾选词库「${created.name}」（${created.count} 条），点击保存设置生效`)
  }

  const handleCreateGlossaryPack = async () => {
    const name = newPackName.trim() || '我的个人词库'
    const created = await window.paperApi.createGlossaryPack(name)
    setNewPackName('')
    setCreatingPack(false)
    await refreshGlossaryPacks()
    updateActiveGlossaryIds([...activeGlossaryIds, created.id])
    await handleOpenGlossaryEditor(created)
  }

  const handleDeleteGlossaryPack = async (pack: GlossaryPackInfo) => {
    if (pack.builtin) return
    if (!armConfirm(`del-gloss-${pack.id}`)) return
    const ok = await window.paperApi.deleteGlossaryPack(pack.id)
    if (ok) {
      updateActiveGlossaryIds(activeGlossaryIds.filter((id) => id !== pack.id))
      await refreshGlossaryPacks()
      setGlossaryNotice(`已删除词库「${pack.name}」`)
    }
  }

  const handleExportGlossaryPack = async (pack: GlossaryPackInfo) => {
    const saved = await window.paperApi.exportGlossaryCsv(pack.id, pack.name)
    if (saved) {
      setGlossaryNotice(`已导出「${pack.name}」到：${saved}`)
    }
  }

  const handleOpenGlossaryEditor = async (pack: GlossaryPackInfo) => {
    const res = await window.paperApi.readGlossaryEntries(pack.id)
    setEditorPack(pack)
    setEditorEntries(res.entries)
    setEditorSearch('')
    setEditorNewSource('')
    setEditorNewTarget('')
    setEditorLimit(120)
  }

  const handleAddEditorTerm = () => {
    const src = editorNewSource.trim()
    const tgt = editorNewTarget.trim()
    if (!src || !tgt) return
    const lower = src.toLowerCase()
    setEditorEntries((prev) => {
      const filtered = prev.filter((item) => item.source.toLowerCase() !== lower)
      return [{ source: src, target: tgt }, ...filtered]
    })
    setEditorNewSource('')
    setEditorNewTarget('')
  }

  const handleSaveGlossaryEditor = async () => {
    if (!editorPack || savingEditor) return
    setSavingEditor(true)
    try {
      const res = await window.paperApi.saveGlossaryEntries(editorPack.id, editorEntries)
      await refreshGlossaryPacks()
      if (res.forkedFromBuiltin) {
        const nextIds = activeGlossaryIds.filter((id) => id !== editorPack.id)
        updateActiveGlossaryIds([...nextIds, res.id])
        setGlossaryNotice(
          `已自动另存为「${res.name}」（${res.count} 条）并勾选启用，内置原版保持不变`
        )
      } else {
        setGlossaryNotice(`已保存「${res.name}」（共 ${res.count} 条）`)
      }
      setEditorPack(null)
    } catch (err) {
      setGlossaryNotice(`保存失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setSavingEditor(false)
    }
  }

  const handleCopyGlossaryPrompt = async () => {
    const topic = aiDomainInput.trim() || '你的研究方向（如：肿瘤免疫 / 多模态大模型 / 电力系统）'
    const promptText = `请为「${topic}」方向生成 300 条英文学术论文核心术语中英对照 CSV，第一行表头固定为 source,target，后面每行一条（仅输出纯 CSV 文本，不要代码块、序号或额外解释），全面覆盖核心概念、实验/算法方法、表征测试、关键指标、机理名词与高频缩写。`
    try {
      await navigator.clipboard.writeText(promptText)
      setCopiedPrompt(true)
      setGlossaryNotice('已复制 300 条词库生成提示词，可粘贴到网页版 DeepSeek/Kimi/豆包 生成后存为 .csv 导入')
      setTimeout(() => setCopiedPrompt(false), 1800)
    } catch {
      // ignore
    }
  }

  const handleGenerateGlossaryByAi = async () => {
    const topic = aiDomainInput.trim()
    if (!topic || generatingGlossary) return
    setGeneratingGlossary(true)
    setGlossaryNotice(`正在调用当前问答模型生成「${topic}」方向 300 条词库包（约 20~40 秒）...`)
    try {
      const res = await window.paperApi.generateGlossaryByAi(topic)
      const newId = `file:${res.filePath}`
      await refreshGlossaryPacks()
      updateActiveGlossaryIds([...activeGlossaryIds, newId])
      setAiDomainInput('')
      setGlossaryNotice(`已生成并勾选「${topic}」词库包（共 ${res.count} 条），点击「保存设置」生效`)
    } catch (err) {
      setGlossaryNotice(`生成失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setGeneratingGlossary(false)
    }
  }

  const profiles = draft.aiProfiles || []

  // 按 API Base URL 自动将同服务商模型归为一组（共享同一套 Base URL 与 API Key）
  const providerGroups = (() => {
    const map = new Map<
      string,
      { key: string; label: string; baseUrl: string; apiKey: string; models: AiModelProfile[] }
    >()
    for (const p of profiles) {
      const key = normalizeProviderKey(p.baseUrl)
      const existing = map.get(key)
      if (existing) {
        existing.models.push(p)
        if (!existing.apiKey && p.apiKey) existing.apiKey = p.apiKey
      } else {
        map.set(key, {
          key,
          label: getProviderDisplayName(p.baseUrl),
          baseUrl: p.baseUrl,
          apiKey: p.apiKey,
          models: [p]
        })
      }
    }
    return Array.from(map.values())
  })()

  const currentProviderGroup =
    providerGroups.find((g) => g.key === selectedProviderKey) || providerGroups[0] || null

  const updateProfileField = (id: string, patch: Partial<AiModelProfile>) => {
    setDraft((prev) => ({
      ...prev,
      aiProfiles: (prev.aiProfiles || []).map((p) => (p.id === id ? { ...p, ...patch } : p))
    }))
  }

  const updateProviderGroupField = (
    groupKey: string,
    patch: { baseUrl?: string; apiKey?: string }
  ) => {
    setDraft((prev) => ({
      ...prev,
      aiProfiles: (prev.aiProfiles || []).map((p) =>
        normalizeProviderKey(p.baseUrl) === groupKey ? { ...p, ...patch } : p
      )
    }))
    if (patch.baseUrl !== undefined) {
      setSelectedProviderKey(normalizeProviderKey(patch.baseUrl))
    }
  }

  const handleAddProviderSeries = (preset?: {
    label: string
    url: string
    placeholderModel: string
  }) => {
    const targetUrl = preset?.url ?? ''
    const targetKey = normalizeProviderKey(targetUrl)
    const existed = providerGroups.find((g) => g.key === targetKey && targetKey !== '')
    if (existed) {
      setSelectedProviderKey(existed.key)
      flashFeedback(`「${existed.label}」已在列表中，已切换至该服务商组`)
      return
    }
    const id = `prof-${Date.now()}`
    const newProf: AiModelProfile = {
      id,
      name: preset ? `${preset.label} 默认模型` : '自定义模型',
      baseUrl: targetUrl,
      apiKey: '',
      model: preset?.placeholderModel || ''
    }
    setDraft((prev) => ({
      ...prev,
      aiProfiles: [...(prev.aiProfiles || []), newProf]
    }))
    setSelectedProviderKey(targetKey)
    flashFeedback(
      preset ? `已添加「${preset.label}」服务商组，请填入 API Key 与具体模型` : '已添加自定义服务商组'
    )
  }

  const handleAddModelInGroup = (group: {
    key: string
    label: string
    baseUrl: string
    apiKey: string
    models: AiModelProfile[]
  }) => {
    const id = `prof-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`
    const newProf: AiModelProfile = {
      id,
      name: `${group.label} 模型 ${group.models.length + 1}`,
      baseUrl: group.baseUrl,
      apiKey: group.apiKey,
      model: ''
    }
    setDraft((prev) => ({
      ...prev,
      aiProfiles: [...(prev.aiProfiles || []), newProf]
    }))
  }

  const handleDeleteProfile = (id: string) => {
    if (profiles.length <= 1) return
    const target = profiles.find((p) => p.id === id)
    const nextList = profiles.filter((p) => p.id !== id)
    const nextActive =
      draft.activeAiProfileId === id ? nextList[0]?.id || '' : draft.activeAiProfileId
    setDraft((prev) => ({
      ...prev,
      aiProfiles: nextList,
      activeAiProfileId: nextActive
    }))
    flashFeedback(`已删除模型「${target?.name || target?.model || '未命名'}」（点保存设置生效）`)
  }

  const handleDeleteProviderGroup = (groupKey: string, groupLabel: string) => {
    const remain = profiles.filter((p) => normalizeProviderKey(p.baseUrl) !== groupKey)
    if (remain.length === 0) return
    const nextActive = remain.some((p) => p.id === draft.activeAiProfileId)
      ? draft.activeAiProfileId
      : remain[0].id
    setDraft((prev) => ({
      ...prev,
      aiProfiles: remain,
      activeAiProfileId: nextActive
    }))
    setSelectedProviderKey(normalizeProviderKey(remain[0].baseUrl))
    flashFeedback(`已删除服务商组「${groupLabel}」（点保存设置生效）`)
  }

  useEffect(() => {
    if (!open) return
    const unsub = window.paperApi.onOfflineDownloadProgress((payload) => {
      setOfflineProgress((prev) => ({ ...prev, [payload.tierId]: payload }))
      if (payload.stage === 'done' || payload.stage === 'error' || payload.stage === 'cancelled') {
        if (payload.message) setOfflineNotice(payload.message)
        window.paperApi
          .getOfflineTranslateStatus()
          .then((st) => setOfflineStatus(st))
          .catch(() => {})
      }
    })
    return () => unsub()
  }, [open])

  const handleDownloadOfflineTier = async (tierId: Exclude<BuiltinOfflineTierId, 'custom-gguf'>) => {
    setOfflineNotice(null)
    try {
      const next = await window.paperApi.downloadOfflineTier(tierId)
      setOfflineStatus(next)
      setDraft((prev) => ({
        ...prev,
        translateProvider: 'builtin',
        builtinOfflineTier: tierId
      }))
    } catch (err) {
      setOfflineNotice(err instanceof Error ? err.message : '下载失败，请检查网络连接后重试')
    }
  }

  const handleDeleteOfflineTier = async (tierId: Exclude<BuiltinOfflineTierId, 'custom-gguf'>) => {
    if (!armConfirm(`del-offline-${tierId}`)) return
    const next = await window.paperApi.deleteOfflineTier(tierId)
    setOfflineStatus(next)
    setOfflineNotice('已删除该离线模型并释放磁盘空间')
  }

  if (!open) return null

  const navItems: Array<{ id: SettingsTabId; label: string; icon: React.ReactNode }> = [
    { id: 'general', label: '常规设置', icon: <MonitorCog size={15} /> },
    { id: 'translate', label: '翻译与词库', icon: <Languages size={15} /> },
    { id: 'ai', label: 'AI 模型', icon: <Sparkles size={15} /> },
    { id: 'prompts', label: '快捷词', icon: <MessageSquareText size={15} /> },
    { id: 'pen', label: '画笔色板', icon: <Palette size={15} /> },
    { id: 'library', label: '文献库路径', icon: <FolderOpen size={15} /> }
  ]

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card settings-tabbed-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>设置</h3>
          <button className="icon-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="settings-split-body">
          <nav className="settings-nav-rail">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`settings-nav-item ${activeTab === item.id ? 'active' : ''}`}
                onClick={() => setActiveTab(item.id)}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
          </nav>

          <div className="settings-content-pane">
            {/* Tab 1: 翻译引擎与词库 */}
            {activeTab === 'translate' && (
              <>
                <div className="form-section">
                  <h4>划词翻译引擎</h4>
                  <div className="radio-cards">
                    {(
                      [
                        {
                          id: 'local',
                          title: '本地离线翻译（默认）',
                          desc: '内置三档模型一键下，或连接本机 Ollama，断网无限用'
                        },
                        {
                          id: 'free',
                          title: '免 Key 在线翻译',
                          desc: '官方免费接口（按本机 IP 每日限量），仅建议公开文献'
                        },
                        {
                          id: 'openai',
                          title: '复用当前 AI 模型',
                          desc: '携带论文语境，专治生僻长难句（消耗 AI 额度）'
                        }
                      ] as Array<{ id: 'local' | 'free' | 'openai'; title: string; desc: string }>
                    ).map((opt) => {
                      const isLocalSelected =
                        draft.translateProvider === 'builtin' || draft.translateProvider === 'ollama'
                      const isChecked =
                        opt.id === 'local' ? isLocalSelected : draft.translateProvider === opt.id
                      return (
                        <label
                          key={opt.id}
                          className={`radio-card ${isChecked ? 'selected' : ''}`}
                        >
                          <input
                            type="radio"
                            name="translateProvider"
                            checked={isChecked}
                            onChange={() => {
                              if (opt.id === 'local') {
                                setDraft((prev) => ({
                                  ...prev,
                                  translateProvider:
                                    prev.translateProvider === 'ollama' ? 'ollama' : 'builtin'
                                }))
                              } else {
                                setDraft({ ...draft, translateProvider: opt.id })
                              }
                            }}
                          />
                          <div>
                            <div className="rc-title">{opt.title}</div>
                            <div className="rc-desc">{opt.desc}</div>
                          </div>
                        </label>
                      )
                    })}
                  </div>

                  {(draft.translateProvider === 'builtin' ||
                    draft.translateProvider === 'ollama') && (
                    <div className="offline-tiers-box">
                      <div className="offline-tiers-head">
                        <div className="local-mode-switch">
                          <button
                            type="button"
                            className={`local-mode-pill ${draft.translateProvider === 'builtin' ? 'active' : ''}`}
                            onClick={() =>
                              setDraft((prev) => ({ ...prev, translateProvider: 'builtin' }))
                            }
                          >
                            内置三档模型（免装 Ollama）
                          </button>
                          <button
                            type="button"
                            className={`local-mode-pill ${draft.translateProvider === 'ollama' ? 'active' : ''}`}
                            onClick={() =>
                              setDraft((prev) => ({ ...prev, translateProvider: 'ollama' }))
                            }
                          >
                            连接本机 Ollama
                          </button>
                        </div>
                        {draft.translateProvider === 'builtin' && (
                          <button
                            type="button"
                            className="inline-refresh-btn"
                            onClick={() => void window.paperApi.openOfflineModelsDir()}
                            title="打开本地离线模型存储目录"
                          >
                            <FolderOpen size={12} />
                            <span>模型目录</span>
                          </button>
                        )}
                      </div>

                      {draft.translateProvider === 'builtin' ? (
                        <>
                          <div className="offline-tiers-list">
                            {(offlineStatus?.tiers || []).map((tier) => {
                              const prog = offlineProgress[tier.id]
                              const isDownloading =
                                tier.downloading ||
                                prog?.stage === 'downloading' ||
                                prog?.stage === 'extracting'
                              const pct = isDownloading
                                ? prog?.progressPct ?? tier.progressPct
                                : tier.progressPct
                              const dlMB = isDownloading
                                ? prog?.downloadedMB ?? tier.downloadedMB
                                : tier.downloadedMB
                              const totalMB = isDownloading
                                ? prog?.totalMB ?? tier.totalMB
                                : tier.totalMB
                              const isSelected =
                                (draft.builtinOfflineTier || 'hy-mt3-q4') === tier.id

                              return (
                                <div
                                  key={tier.id}
                                  className={`offline-tier-card ${isSelected ? 'selected' : ''}`}
                                  onClick={() =>
                                    setDraft((prev) => ({
                                      ...prev,
                                      builtinOfflineTier: tier.id
                                    }))
                                  }
                                >
                                  <div className="offline-tier-top">
                                    <div className="offline-tier-title-wrap">
                                      <input
                                        type="radio"
                                        name="builtinOfflineTier"
                                        checked={isSelected}
                                        onChange={() =>
                                          setDraft((prev) => ({
                                            ...prev,
                                            builtinOfflineTier: tier.id
                                          }))
                                        }
                                      />
                                      <span className="offline-tier-name">{tier.name}</span>
                                      <span className="offline-tier-badge">{tier.badge}</span>
                                      <span className="offline-tier-license">{tier.license}</span>
                                    </div>
                                    <div
                                      className="offline-tier-actions"
                                      onClick={(e) => e.stopPropagation()}
                                    >
                                      {isDownloading ? (
                                        <button
                                          type="button"
                                          className="secondary-btn mini-btn"
                                          onClick={() =>
                                            void window.paperApi.cancelOfflineDownload(tier.id)
                                          }
                                        >
                                          取消
                                        </button>
                                      ) : tier.downloaded ? (
                                        <>
                                          <span className="offline-ready-pill">
                                            <Check size={11} /> 已就绪
                                          </span>
                                          <button
                                            type="button"
                                            className={`icon-btn ${confirmKey === `del-offline-${tier.id}` ? 'danger-confirm' : ''}`}
                                            onClick={() =>
                                              void handleDeleteOfflineTier(
                                                tier.id as Exclude<
                                                  BuiltinOfflineTierId,
                                                  'custom-gguf'
                                                >
                                              )
                                            }
                                            title={
                                              confirmKey === `del-offline-${tier.id}`
                                                ? '再点一次确认删除释放磁盘空间'
                                                : '删除此模型释放空间'
                                            }
                                          >
                                            <Trash2 size={13} />
                                          </button>
                                        </>
                                      ) : (
                                        <button
                                          type="button"
                                          className="primary-btn mini-btn"
                                          onClick={() =>
                                            void handleDownloadOfflineTier(
                                              tier.id as Exclude<
                                                BuiltinOfflineTierId,
                                                'custom-gguf'
                                              >
                                            )
                                          }
                                        >
                                          <Download size={12} />
                                          <span>一键下载</span>
                                        </button>
                                      )}
                                    </div>
                                  </div>

                                  <div className="offline-tier-meta">
                                    <span>适用配置：{tier.hardwareHint}</span>
                                  </div>
                                  <div className="offline-tier-desc">{tier.desc}</div>

                                  {isDownloading && (
                                    <div className="offline-progress-wrap">
                                      <div className="offline-progress-bar">
                                        <div
                                          className="offline-progress-fill"
                                          style={{ width: `${Math.max(2, pct)}%` }}
                                        />
                                      </div>
                                      <div className="offline-progress-text">
                                        <span>{prog?.message || '正在下载...'}</span>
                                        <span>
                                          {pct}% ({dlMB} / {totalMB} MB)
                                        </span>
                                      </div>
                                    </div>
                                  )}
                                </div>
                              )
                            })}
                          </div>
                          {offlineNotice && <div className="offline-notice">{offlineNotice}</div>}
                        </>
                      ) : (
                        <div className="form-grid-2">
                          <div className="form-field">
                            <label title="本机 Ollama 未启动时会自动在后台静默唤醒">
                              Ollama 服务地址
                            </label>
                            <input
                              type="text"
                              value={draft.ollamaHost}
                              onChange={(e) => setDraft({ ...draft, ollamaHost: e.target.value })}
                              placeholder="http://127.0.0.1:11434"
                            />
                          </div>
                          <div className="form-field">
                            <label>
                              本地翻译模型名
                              <button
                                type="button"
                                className="inline-refresh-btn"
                                onClick={() => refreshOllama(draft.ollamaHost, true)}
                                disabled={probingOllama}
                              >
                                <RefreshCw size={12} className={probingOllama ? 'spin' : ''} />
                                <span>探测本机模型</span>
                              </button>
                            </label>
                            {ollamaModels.length > 0 ? (
                              <select
                                value={draft.ollamaTranslateModel}
                                onChange={(e) =>
                                  setDraft({ ...draft, ollamaTranslateModel: e.target.value })
                                }
                              >
                                {!ollamaModels.includes(draft.ollamaTranslateModel) &&
                                  draft.ollamaTranslateModel && (
                                    <option value={draft.ollamaTranslateModel}>
                                      {draft.ollamaTranslateModel}
                                    </option>
                                  )}
                                {ollamaModels.map((m) => (
                                  <option key={m} value={m}>
                                    {m}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <input
                                type="text"
                                value={draft.ollamaTranslateModel}
                                onChange={(e) =>
                                  setDraft({ ...draft, ollamaTranslateModel: e.target.value })
                                }
                                placeholder="hy-mt3-1.8b-gpu:latest"
                              />
                            )}
                            {ollamaProbeMsg && (
                              <div className="glossary-notice-text" style={{ marginTop: 4 }}>
                                {ollamaProbeMsg}
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="form-section">
                  <div className="glossary-section-head">
                    <h4>
                      专业翻译词库
                      {(() => {
                        const checkedPacks = glossaryPacks.filter((p) =>
                          activeGlossaryIds.includes(p.id)
                        )
                        const totalTerms = checkedPacks.reduce((s, p) => s + p.count, 0)
                        return checkedPacks.length === 0 ? (
                          <span className="glossary-count-badge muted">未启用</span>
                        ) : (
                          <span className="glossary-count-badge">
                            已选 {checkedPacks.length} 个 · {totalTerms} 条
                          </span>
                        )
                      })()}
                    </h4>
                    <div className="glossary-head-actions">
                      <button
                        type="button"
                        className="secondary-btn mini-btn"
                        onClick={() => setCreatingPack((v) => !v)}
                      >
                        <Plus size={12} />
                        <span>新建词库</span>
                      </button>
                      <button
                        type="button"
                        className="secondary-btn mini-btn"
                        onClick={() => void handleImportGlossaryCsv()}
                      >
                        <Upload size={12} />
                        <span>导入 CSV</span>
                      </button>
                    </div>
                  </div>

                  <p className="field-hint" style={{ marginTop: 0, marginBottom: 8 }}>
                    支持同时勾选多个学科词库（交叉学科友好）；自定义词库优先级高于内置词库，点「编辑」可直接在线增删改词条。
                  </p>

                  {creatingPack && (
                    <div className="glossary-create-row">
                      <input
                        type="text"
                        value={newPackName}
                        onChange={(e) => setNewPackName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void handleCreateGlossaryPack()
                        }}
                        placeholder="输入新词库名称，如：光催化个人词库、课题组缩写..."
                        autoFocus
                      />
                      <button
                        type="button"
                        className="primary-btn mini-btn"
                        onClick={() => void handleCreateGlossaryPack()}
                      >
                        创建并编辑
                      </button>
                      <button
                        type="button"
                        className="secondary-btn mini-btn"
                        onClick={() => {
                          setCreatingPack(false)
                          setNewPackName('')
                        }}
                      >
                        取消
                      </button>
                    </div>
                  )}

                  <div className="glossary-pack-grid">
                    {glossaryPacks.map((pack) => {
                      const checked = activeGlossaryIds.includes(pack.id)
                      const isConfirmDel = confirmKey === `del-gloss-${pack.id}`
                      return (
                        <div
                          key={pack.id}
                          className={`glossary-pack-card ${checked ? 'active' : ''}`}
                          onClick={() => handleToggleGlossaryPack(pack.id)}
                        >
                          <div className="gpc-left">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {}}
                              onClick={(e) => {
                                e.stopPropagation()
                                handleToggleGlossaryPack(pack.id)
                              }}
                            />
                            <div className="gpc-info">
                              <div className="gpc-title-row">
                                <span className="gpc-name" title={pack.name}>
                                  {pack.name}
                                </span>
                                <span className={`gpc-tag ${pack.builtin ? 'builtin' : 'custom'}`}>
                                  {pack.builtin ? '内置' : '自定义'}
                                </span>
                              </div>
                              <div className="gpc-meta">{pack.count} 条术语</div>
                            </div>
                          </div>

                          <div
                            className="gpc-actions"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              className="icon-btn gpc-icon-btn"
                              onClick={() => void handleOpenGlossaryEditor(pack)}
                              title="查看 / 在线增删改词条"
                            >
                              <Pencil size={12} />
                            </button>
                            <button
                              type="button"
                              className="icon-btn gpc-icon-btn"
                              onClick={() => void handleExportGlossaryPack(pack)}
                              title="导出为 CSV 文件"
                            >
                              <Download size={12} />
                            </button>
                            {!pack.builtin && (
                              <button
                                type="button"
                                className={`icon-btn gpc-icon-btn ${isConfirmDel ? 'danger-confirm' : ''}`}
                                onClick={() => void handleDeleteGlossaryPack(pack)}
                                title={isConfirmDel ? '再点一次确认删除' : '删除此自定义词库'}
                              >
                                <Trash2 size={12} />
                              </button>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>

                  {/* 其他专业专属：AI 一键生成新词库包 */}
                  <div className="glossary-ai-gen-box">
                    <div className="glossary-ai-gen-label">
                      没有你的细分方向？输入学科一键生成 300 条新词库包：
                    </div>
                    <div className="glossary-ai-gen-row">
                      <input
                        type="text"
                        value={aiDomainInput}
                        onChange={(e) => setAiDomainInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && aiDomainInput.trim() && !generatingGlossary) {
                            void handleGenerateGlossaryByAi()
                          }
                        }}
                        placeholder="如：钙钛矿太阳能、肿瘤免疫、多模态大模型..."
                      />
                      <button
                        type="button"
                        className="secondary-btn"
                        disabled={!aiDomainInput.trim() || generatingGlossary}
                        onClick={() => void handleGenerateGlossaryByAi()}
                        title="新建并生成约 300 条该方向核心词库包"
                      >
                        <Sparkles size={13} />
                        <span>{generatingGlossary ? '生成中...' : 'AI 生成词库'}</span>
                      </button>
                      <button
                        type="button"
                        className="secondary-btn"
                        onClick={handleCopyGlossaryPrompt}
                        title="没有 API Key？复制提示词去网页版 DeepSeek/豆包/Kimi 生成 CSV 后导入"
                      >
                        {copiedPrompt ? <Check size={13} /> : <Copy size={13} />}
                        <span>{copiedPrompt ? '已复制' : '复制提示词'}</span>
                      </button>
                    </div>
                    {glossaryNotice && <div className="glossary-notice-text">{glossaryNotice}</div>}
                  </div>
                </div>
              </>
            )}

            {/* Tab 2: 按服务商分组管理 AI 模型（同服务商共享 API Key） */}
            {activeTab === 'ai' && (
              <div className="form-section">
                <div className="pen-palette-section-head">
                  <h4>AI 服务商与模型</h4>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <select
                      className="mini-select"
                      value=""
                      onChange={(e) => {
                        const chosen = PROVIDER_SERIES_PRESETS.find((p) => p.label === e.target.value)
                        if (chosen) handleAddProviderSeries(chosen)
                      }}
                      title="按系列添加一个主流 AI 服务商，具体模型在组内自由配置"
                    >
                      <option value="" disabled>
                        + 添加服务商...
                      </option>
                      {PROVIDER_SERIES_PRESETS.map((p) => (
                        <option key={p.label} value={p.label}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="mini-btn"
                      onClick={() => handleAddProviderSeries()}
                      title="添加任意 OpenAI 兼容的自定义服务商"
                    >
                      <Plus size={12} />
                      <span>自定义服务商</span>
                    </button>
                  </div>
                </div>

                <p className="settings-section-tip">
                  同一服务商只需填写一次 API Key，组内可自由添加多个具体模型；绿点表示当前问答、多篇对比、词库生成与识图正在使用的模型。
                </p>

                <div className="profile-tabs-bar">
                  {providerGroups.map((group) => {
                    const isSelected = currentProviderGroup?.key === group.key
                    const hasActiveModel = group.models.some(
                      (m) => m.id === draft.activeAiProfileId
                    )
                    return (
                      <button
                        key={group.key || 'custom-empty'}
                        type="button"
                        className={`profile-tab-chip ${isSelected ? 'editing' : ''}`}
                        onClick={() => setSelectedProviderKey(group.key)}
                      >
                        {hasActiveModel && <span className="prof-active-dot" title="当前使用中" />}
                        <span>{group.label}</span>
                        <span className="provider-count-badge">{group.models.length}</span>
                      </button>
                    )
                  })}
                </div>

                {currentProviderGroup && (
                  <div className="profile-editor-card">
                    <div className="profile-editor-head">
                      <span>服务商：{currentProviderGroup.label}</span>
                      <div className="profile-editor-actions">
                        {providerGroups.length > 1 && (
                          <button
                            type="button"
                            className={`mini-btn danger ${confirmKey === `del-grp-${currentProviderGroup.key}` ? 'confirming' : ''}`}
                            onClick={() => {
                              if (armConfirm(`del-grp-${currentProviderGroup.key}`)) {
                                handleDeleteProviderGroup(
                                  currentProviderGroup.key,
                                  currentProviderGroup.label
                                )
                              }
                            }}
                          >
                            <Trash2 size={11} />
                            <span>
                              {confirmKey === `del-grp-${currentProviderGroup.key}`
                                ? '确认删除整组？'
                                : '删除服务商'}
                            </span>
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="form-grid-2">
                      <div className="form-field">
                        <label>API Base URL（组内共享）</label>
                        <input
                          type="text"
                          value={currentProviderGroup.baseUrl}
                          onChange={(e) =>
                            updateProviderGroupField(currentProviderGroup.key, {
                              baseUrl: e.target.value
                            })
                          }
                          placeholder="https://api.deepseek.com/v1"
                        />
                      </div>
                      <div className="form-field">
                        <label title="组内所有模型共享此 API Key，仅保存在本机">
                          API Key（组内共享）
                        </label>
                        <input
                          type="password"
                          value={currentProviderGroup.apiKey}
                          onChange={(e) =>
                            updateProviderGroupField(currentProviderGroup.key, {
                              apiKey: e.target.value
                            })
                          }
                          placeholder="sk-..."
                        />
                      </div>
                    </div>

                    <div className="provider-models-block">
                      <div className="provider-models-head">
                        <span>该服务商下的模型（{currentProviderGroup.models.length}）</span>
                        <button
                          type="button"
                          className="mini-btn accent"
                          onClick={() => handleAddModelInGroup(currentProviderGroup)}
                        >
                          <Plus size={11} />
                          <span>添加模型</span>
                        </button>
                      </div>

                      <div className="provider-models-cols-header">
                        <span className="col-radio">默认</span>
                        <span className="col-name">显示昵称（自己随便起）</span>
                        <span className="col-id">模型代码 Model ID（按厂商文档填）</span>
                        <span className="col-del" />
                      </div>

                      <div className="provider-models-list">
                        {currentProviderGroup.models.map((m) => {
                          const isActive = draft.activeAiProfileId === m.id
                          return (
                            <div
                              key={m.id}
                              className={`provider-model-row ${isActive ? 'is-active' : ''}`}
                            >
                              <button
                                type="button"
                                className={`model-active-radio ${isActive ? 'active' : ''}`}
                                onClick={() =>
                                  setDraft((d) => ({ ...d, activeAiProfileId: m.id }))
                                }
                                title={isActive ? '当前正在使用此模型' : '点击设为当前默认模型'}
                              >
                                <span className="radio-dot" />
                              </button>
                              <input
                                type="text"
                                className="model-row-input"
                                value={m.name}
                                onChange={(e) => updateProfileField(m.id, { name: e.target.value })}
                                placeholder="例如：日常问答 / 识图专用"
                              />
                              <input
                                type="text"
                                className="model-row-input mono"
                                value={m.model}
                                onChange={(e) =>
                                  updateProfileField(m.id, { model: e.target.value })
                                }
                                placeholder="例如：deepseek-flash"
                              />
                              {profiles.length > 1 && (
                                <button
                                  type="button"
                                  className="icon-btn model-row-del"
                                  onClick={() => handleDeleteProfile(m.id)}
                                  title="移除此模型"
                                >
                                  <Trash2 size={13} />
                                </button>
                              )}
                            </div>
                          )
                        })}
                      </div>

                      <div className="provider-models-hint">
                        {(() => {
                          const matched = PROVIDER_SERIES_PRESETS.find(
                            (p) => normalizeProviderKey(p.url) === currentProviderGroup.key
                          )
                          return matched ? (
                            <>
                              <strong>{currentProviderGroup.label} 常用模型代码：</strong>
                              {matched.examples}
                            </>
                          ) : (
                            <>
                              <strong>填写说明：</strong>左边「显示昵称」随便起名方便自己认；右边「模型代码」需填写该服务商 API 文档提供的英文模型 ID。
                            </>
                          )
                        })()}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Tab 3: 快捷提示词管理（分单篇阅读 & 多篇对比） */}
            {activeTab === 'prompts' && (
              <div className="form-section">
                <h4 className="pen-palette-section-head">
                  <span>快捷提示词管理</span>
                  <button
                    type="button"
                    className={`inline-refresh-btn ${confirmKey === `reset-prompts-${promptScope}` ? 'confirming-danger' : ''}`}
                    onClick={() => {
                      if (!armConfirm(`reset-prompts-${promptScope}`)) return
                      if (promptScope === 'single') {
                        setDraft((prev) => ({ ...prev, quickPrompts: DEFAULT_SETTINGS_PROMPTS }))
                        flashFeedback('已恢复默认 6 条单篇快捷词（点击「保存设置」生效）')
                      } else {
                        setDraft((prev) => ({
                          ...prev,
                          multiQuickPrompts: DEFAULT_MULTI_SETTINGS_PROMPTS
                        }))
                        flashFeedback('已恢复默认 4 条多篇快捷词（点击「保存设置」生效）')
                      }
                      setEditingQpId(null)
                      setQpLabelDraft('')
                      setQpPromptDraft('')
                    }}
                    title="重置当前分类的内置默认快捷词（需再次点击确认）"
                  >
                    <RotateCcw size={11} />
                    <span>
                      {confirmKey === `reset-prompts-${promptScope}`
                        ? '确认恢复默认？'
                        : promptScope === 'single'
                          ? '恢复默认 (6条)'
                          : '恢复默认 (5条)'}
                    </span>
                  </button>
                </h4>

                <div className="glossary-mode-pills" style={{ marginBottom: 10 }}>
                  <button
                    type="button"
                    className={`glossary-mode-pill ${promptScope === 'single' ? 'active' : ''}`}
                    onClick={() => {
                      setPromptScope('single')
                      setEditingQpId(null)
                      setQpLabelDraft('')
                      setQpPromptDraft('')
                    }}
                  >
                    单篇阅读快捷词 ({singleQuickPrompts.length})
                  </button>
                  <button
                    type="button"
                    className={`glossary-mode-pill ${promptScope === 'multi' ? 'active' : ''}`}
                    onClick={() => {
                      setPromptScope('multi')
                      setEditingQpId(null)
                      setQpLabelDraft('')
                      setQpPromptDraft('')
                    }}
                  >
                    多篇对比快捷词 ({multiQuickPrompts.length})
                  </button>
                </div>

                {activeScopedPrompts.length > 0 && (
                  <div className="uqp-manage-list" style={{ maxHeight: 168, marginBottom: 10 }}>
                    {activeScopedPrompts.map((qp) => (
                      <div
                        key={qp.id}
                        className={`uqp-manage-row ${editingQpId === qp.id ? 'is-editing' : ''}`}
                      >
                        <div
                          className="uqp-manage-info"
                          onClick={() => {
                            setEditingQpId(qp.id)
                            setQpLabelDraft(qp.label)
                            setQpPromptDraft(qp.prompt)
                          }}
                          title="点击载入下方表单修改"
                        >
                          <span className="uqp-manage-label">{qp.label}</span>
                          <span className="uqp-manage-preview">{qp.prompt}</span>
                        </div>
                        <div className="uqp-manage-actions">
                          <button
                            type="button"
                            className="uqp-row-btn"
                            onClick={() => {
                              setEditingQpId(qp.id)
                              setQpLabelDraft(qp.label)
                              setQpPromptDraft(qp.prompt)
                            }}
                            title="修改"
                          >
                            <Pencil size={11} />
                          </button>
                          <button
                            type="button"
                            className="uqp-row-btn danger"
                            onClick={() => handleDeleteQuickPrompt(qp.id)}
                            title={`删除「${qp.label}」`}
                          >
                            <Trash2 size={11} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="uqp-editor-card">
                  <div className="uqp-editor-head">
                    <span>
                      {editingQpId
                        ? `正在修改${promptScope === 'single' ? '单篇' : '多篇'}快捷词`
                        : `新增${promptScope === 'single' ? '单篇阅读' : '多篇对比'}快捷词`}
                    </span>
                    {editingQpId && (
                      <button
                        type="button"
                        className="uqp-text-btn"
                        onClick={() => {
                          setEditingQpId(null)
                          setQpLabelDraft('')
                          setQpPromptDraft('')
                        }}
                      >
                        切回新增
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    className="uqp-input"
                    placeholder={
                      promptScope === 'single'
                        ? '简称标签（如：核查 XPS 分峰 / 提炼表征结论）'
                        : '简称标签（如：机理路线对比 / 性能参数汇总表）'
                    }
                    value={qpLabelDraft}
                    onChange={(e) => setQpLabelDraft(e.target.value)}
                  />
                  <textarea
                    rows={3}
                    className="uqp-textarea"
                    placeholder="输入完整提示词内容..."
                    value={qpPromptDraft}
                    onChange={(e) => setQpPromptDraft(e.target.value)}
                  />
                  <div className="uqp-editor-foot">
                    <span className="uqp-foot-tip">添加或修改后别忘了点右下角「保存设置」</span>
                    <button
                      type="button"
                      className="secondary-btn"
                      disabled={!qpPromptDraft.trim()}
                      onClick={handleSaveQuickPrompt}
                    >
                      <Plus size={12} />
                      <span>{editingQpId ? '更新此条' : '添加到列表'}</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Tab 4: 画笔色板自定义 */}
            {activeTab === 'pen' && (
              <div className="form-section">
                <h4 className="pen-palette-section-head">
                  <span>自定义画笔色板</span>
                  <button
                    type="button"
                    className={`inline-refresh-btn ${confirmKey === 'reset-pen' ? 'confirming-danger' : ''}`}
                    onClick={() => {
                      if (!armConfirm('reset-pen')) return
                      setDraft((prev) => ({ ...prev, penPalette: DEFAULT_PEN_PALETTE }))
                      flashFeedback('已恢复默认 10 色画笔色板（点击右下角「保存设置」生效）')
                    }}
                    title="恢复默认 10 色学术画笔色板（需再次点击确认）"
                  >
                    <RotateCcw size={11} />
                    <span>
                      {confirmKey === 'reset-pen' ? '确认恢复默认？' : '恢复默认 (10色)'}
                    </span>
                  </button>
                </h4>
                <p className="settings-section-tip">
                  在这里管理的颜色会同步显示在工具箱「画笔」栏中，按需增删即可保持界面清爽。
                </p>

                <div className="pen-palette-grid">
                  {penPalette.map((hex) => (
                    <div key={hex} className="pen-swatch-chip" title={hex}>
                      <span className="pen-swatch-dot" style={{ background: hex }} />
                      <span className="pen-swatch-hex">{hex}</span>
                      {penPalette.length > 1 && (
                        <button
                          type="button"
                          className="pen-swatch-del"
                          onClick={() => handleRemovePenColor(hex)}
                          title="移除此颜色"
                        >
                          <X size={11} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                <div className="pen-presets-block">
                  <div className="pen-sub-label">点击直接加入 / 移出常用色：</div>
                  <div className="pen-presets-row">
                    {EXTENDED_COLOR_PRESETS.map((p) => {
                      const active = penPalette.some(
                        (c) => c.toLowerCase() === p.hex.toLowerCase()
                      )
                      return (
                        <button
                          key={p.hex}
                          type="button"
                          className={`pen-preset-dot ${active ? 'active' : ''}`}
                          style={{ background: p.hex }}
                          onClick={() => handleTogglePresetColor(p.hex)}
                          title={`${p.name}（${active ? '点击移出' : '点击加入'}）`}
                        >
                          {active && <Check size={11} color="#fff" strokeWidth={3} />}
                        </button>
                      )
                    })}
                  </div>
                </div>

                <div className="pen-custom-add-row">
                  <label className="secondary-btn pen-picker-btn" title="打开系统自由调色盘选色">
                    <span
                      className="pen-swatch-dot"
                      style={{
                        background: /^#[0-9a-fA-F]{6}$/.test(newPenHex) ? newPenHex : '#0284c7'
                      }}
                    />
                    <span>自由调色盘选色</span>
                    <input
                      type="color"
                      className="pen-color-picker-hidden"
                      value={/^#[0-9a-fA-F]{6}$/.test(newPenHex) ? newPenHex : '#0284c7'}
                      onChange={(e) => setNewPenHex(e.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    className="secondary-btn"
                    onClick={() => handleAddPenColor()}
                  >
                    <Plus size={13} />
                    <span>加入色板</span>
                  </button>
                  {'EyeDropper' in window && (
                    <button
                      type="button"
                      className="secondary-btn"
                      onClick={handlePickFromScreen}
                      title="吸管取色：点击屏幕任意位置直接吸取颜色加入色板"
                    >
                      <Pipette size={13} />
                      <span>屏幕吸管取色</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Tab 0: 常规设置（清爽标准设置行） */}
            {activeTab === 'general' && (
              <div className="form-section">
                <h4>常规设置</h4>
                <div className="general-settings-list">
                  {/* 外观主题 */}
                  <div className="general-row">
                    <div className="general-row-meta">
                      <div className="general-row-title">界面外观主题</div>
                      <div className="general-row-desc">切换全局阅读与工作区配色（立即生效）</div>
                    </div>
                    <div className="segmented-control">
                      {(
                        [
                          { id: 'light', label: '日间' },
                          { id: 'sepia', label: '护眼' },
                          { id: 'dark', label: '暗夜' }
                        ] as const
                      ).map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          className={`seg-btn ${appTheme === t.id ? 'active' : ''}`}
                          onClick={() => onChangeAppTheme?.(t.id)}
                        >
                          {t.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* 关闭窗口行为 */}
                  <div className="general-row">
                    <div className="general-row-meta">
                      <div className="general-row-title">关闭窗口时（点右上角 ×）</div>
                      <div className="general-row-desc">
                        后台运行将隐藏至屏幕右下角系统托盘，左键秒开、右键彻底退出
                      </div>
                    </div>
                    <div className="segmented-control">
                      {(
                        [
                          { id: 'ask' as CloseAction, label: '每次询问' },
                          { id: 'tray' as CloseAction, label: '最小化托盘' },
                          { id: 'quit' as CloseAction, label: '直接退出' }
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          className={`seg-btn ${(draft.closeAction || 'ask') === opt.id ? 'active' : ''}`}
                          onClick={() => setDraft({ ...draft, closeAction: opt.id })}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* 开机自启 */}
                  <div className="general-row">
                    <div className="general-row-meta">
                      <div className="general-row-title">开机自动启动</div>
                      <div className="general-row-desc">登录 Windows 后自动启动纸鹤研读</div>
                    </div>
                    <label className="switch-toggle">
                      <input
                        type="checkbox"
                        checked={autoLaunch}
                        onChange={async (e) => {
                          const next = await window.paperApi.setAutoLaunch(e.target.checked)
                          setAutoLaunch(next)
                          flashFeedback(next ? '已开启开机自启动' : '已关闭开机自启动')
                        }}
                      />
                      <span className="switch-slider" />
                    </label>
                  </div>

                  {/* 划选自动翻译 */}
                  <div className="general-row">
                    <div className="general-row-meta">
                      <div className="general-row-title">划选文字后自动翻译</div>
                      <div className="general-row-desc">在 PDF 中划选英文句段松开鼠标后自动实时翻译</div>
                    </div>
                    <label className="switch-toggle">
                      <input
                        type="checkbox"
                        checked={draft.autoTranslateOnSelect}
                        onChange={(e) =>
                          setDraft({ ...draft, autoTranslateOnSelect: e.target.checked })
                        }
                      />
                      <span className="switch-slider" />
                    </label>
                  </div>

                  {/* 智能拼接断行 */}
                  <div className="general-row">
                    <div className="general-row-meta">
                      <div className="general-row-title">智能拼接双栏断行</div>
                      <div className="general-row-desc">
                        划选双栏论文时自动拼接句中断行与连字符，同时保留真实段落换行
                      </div>
                    </div>
                    <label className="switch-toggle">
                      <input
                        type="checkbox"
                        checked={draft.cleanPdfLineBreaks}
                        onChange={(e) =>
                          setDraft({ ...draft, cleanPdfLineBreaks: e.target.checked })
                        }
                      />
                      <span className="switch-slider" />
                    </label>
                  </div>

                  {/* 一键导出与恢复备份 */}
                  <div className="general-row">
                    <div className="general-row-meta">
                      <div className="general-row-title">配置、词库与笔记备份</div>
                      <div className="general-row-desc">
                        自选导出项（可单独勾选是否包含 API Key 与自定义词库），换电脑或分享给他人均安全可控
                      </div>
                    </div>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                      <button
                        type="button"
                        className="secondary-btn"
                        onClick={() => setExportModalOpen(true)}
                      >
                        <Download size={13} />
                        <span>导出备份</span>
                      </button>
                      <button
                        type="button"
                        className="secondary-btn"
                        onClick={async () => {
                          try {
                            const res = await window.paperApi.importBackup()
                            if (res) {
                              setDraft(res.settings)
                              onSave(res.settings)
                              const parts = ['配置']
                              if (res.restoredGlossary) parts.push('自定义词库')
                              if (res.docCount > 0) parts.push(`${res.docCount} 篇文献批注`)
                              flashFeedback(`已成功恢复：${parts.join('、')}`)
                            }
                          } catch (err) {
                            flashFeedback(`导入失败：${err instanceof Error ? err.message : String(err)}`)
                          }
                        }}
                      >
                        <Upload size={13} />
                        <span>导入恢复</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Tab 5: 文献库路径 */}
            {activeTab === 'library' && (
              <div className="form-section">
                <h4>Zotero 数据目录</h4>
                <p className="settings-section-tip">
                  以严格只读方式读取 Zotero 分类与附件列表，绝不锁库、绝不修改 Zotero 原数据库。留空则自动探测本机路径。
                </p>
                <div className="dir-picker-row">
                  <input
                    type="text"
                    value={draft.zoteroDataDir}
                    onChange={(e) => setDraft({ ...draft, zoteroDataDir: e.target.value })}
                    placeholder={
                      detectedZoteroDir
                        ? `已自动检测到：${detectedZoteroDir}`
                        : '留空自动检测'
                    }
                  />
                  <button type="button" className="secondary-btn" onClick={handlePickZotero}>
                    <FolderSearch size={14} />
                    <span>浏览...</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="modal-footer settings-footer-with-toast">
          <div className="settings-footer-feedback">
            {settingsFeedback && (
              <span className="settings-feedback-pill">
                <Check size={12} />
                <span>{settingsFeedback}</span>
              </span>
            )}
          </div>
          <div className="settings-footer-actions">
            <button className="secondary-btn" onClick={onClose}>
              取消
            </button>
            <button
              className="primary-save-btn"
              onClick={() => {
                onSave(draft)
                onClose()
              }}
            >
              保存设置
            </button>
          </div>
        </div>
      </div>

      {exportModalOpen && (
        <div
          className="modal-backdrop"
          style={{ zIndex: 1200 }}
          onClick={() => setExportModalOpen(false)}
        >
          <div className="close-confirm-modal backup-export-modal" onClick={(e) => e.stopPropagation()}>
            <div className="close-confirm-header">
              <span>选择要导出备份的内容</span>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <button
                  type="button"
                  className="mini-btn"
                  onClick={() =>
                    setExportOpts({
                      includeBasicSettings: false,
                      includeQuickPrompts: true,
                      includePenPalette: true,
                      includeGlossary: true,
                      includeAiModels: false,
                      includeApiKeys: false,
                      includeAnnotations: false
                    })
                  }
                  title="仅勾选适合分享给他人的快捷词、画笔色板与自定义词库（不含隐私与密钥）"
                >
                  仅分享配置
                </button>
                <button
                  type="button"
                  className="mini-btn"
                  onClick={() =>
                    setExportOpts({
                      includeBasicSettings: true,
                      includeQuickPrompts: true,
                      includePenPalette: true,
                      includeGlossary: true,
                      includeAiModels: true,
                      includeApiKeys: false,
                      includeAnnotations: true
                    })
                  }
                >
                  全选
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setExportModalOpen(false)}
                >
                  <X size={15} />
                </button>
              </div>
            </div>

            <div className="backup-options-list">
              <label className="backup-option-item">
                <input
                  type="checkbox"
                  checked={exportOpts.includeBasicSettings}
                  onChange={(e) =>
                    setExportOpts((prev) => ({ ...prev, includeBasicSettings: e.target.checked }))
                  }
                />
                <div>
                  <div className="backup-opt-title">常规与翻译偏好设置</div>
                  <div className="backup-opt-desc">关闭窗口行为、翻译引擎偏好、自动翻译、拼断行与 Zotero 目录</div>
                </div>
              </label>

              <label className="backup-option-item">
                <input
                  type="checkbox"
                  checked={exportOpts.includeQuickPrompts}
                  onChange={(e) =>
                    setExportOpts((prev) => ({ ...prev, includeQuickPrompts: e.target.checked }))
                  }
                />
                <div>
                  <div className="backup-opt-title">快捷提示词（单篇阅读 + 多篇对比）</div>
                  <div className="backup-opt-desc">单独勾选即可把自己调好的全部学术提示词分享给他人</div>
                </div>
              </label>

              <label className="backup-option-item">
                <input
                  type="checkbox"
                  checked={exportOpts.includePenPalette}
                  onChange={(e) =>
                    setExportOpts((prev) => ({ ...prev, includePenPalette: e.target.checked }))
                  }
                />
                <div>
                  <div className="backup-opt-title">自定义画笔色板</div>
                  <div className="backup-opt-desc">你收藏与调配的所有批注画笔颜色方案</div>
                </div>
              </label>

              <label className="backup-option-item">
                <input
                  type="checkbox"
                  checked={exportOpts.includeGlossary}
                  onChange={(e) =>
                    setExportOpts((prev) => ({ ...prev, includeGlossary: e.target.checked }))
                  }
                />
                <div>
                  <div className="backup-opt-title">自定义专业翻译词库（完整 CSV 内容）</div>
                  <div className="backup-opt-desc">导入或 AI 生成的专业术语表，导入时自动还原并接好路径</div>
                </div>
              </label>

              <label className="backup-option-item">
                <input
                  type="checkbox"
                  checked={exportOpts.includeAiModels}
                  onChange={(e) =>
                    setExportOpts((prev) => ({
                      ...prev,
                      includeAiModels: e.target.checked,
                      includeApiKeys: e.target.checked ? prev.includeApiKeys : false
                    }))
                  }
                />
                <div>
                  <div className="backup-opt-title">AI 服务商与模型列表</div>
                  <div className="backup-opt-desc">已添加的厂商接口地址与模型代码（默认不含 API Key）</div>
                </div>
              </label>

              <label
                className={`backup-option-item ${!exportOpts.includeAiModels ? 'disabled' : ''}`}
                style={{ marginLeft: 18 }}
              >
                <input
                  type="checkbox"
                  disabled={!exportOpts.includeAiModels}
                  checked={exportOpts.includeApiKeys}
                  onChange={(e) =>
                    setExportOpts((prev) => ({ ...prev, includeApiKeys: e.target.checked }))
                  }
                />
                <div>
                  <div className="backup-opt-title">同时包含 API Key（默认关闭）</div>
                  <div className="backup-opt-desc">仅自己换电脑备份时勾选；发给他人切勿勾选</div>
                </div>
              </label>

              <label className="backup-option-item">
                <input
                  type="checkbox"
                  checked={exportOpts.includeAnnotations}
                  onChange={(e) =>
                    setExportOpts((prev) => ({ ...prev, includeAnnotations: e.target.checked }))
                  }
                />
                <div>
                  <div className="backup-opt-title">全部 PDF 批注、笔记与单篇 AI 问答历史</div>
                  <div className="backup-opt-desc">画笔笔迹、折叠便签、整篇笔记、荧光笔高亮及历史问答记录</div>
                </div>
              </label>
            </div>

            <div
              className={`backup-security-banner ${exportOpts.includeAiModels && exportOpts.includeApiKeys ? 'warn' : 'safe'}`}
            >
              {exportOpts.includeAiModels && exportOpts.includeApiKeys
                ? '⚠️ 本次导出包含你的个人 API Key，请仅自用妥善保管，切勿直接发给他人。'
                : '🔒 未包含 API Key，导出的备份文件可放心分享给他人；对方导入时也仅更新所含项，不会覆盖对方原有密钥与其他配置。'}
            </div>

            <div className="close-confirm-actions">
              <button
                type="button"
                className="secondary-btn"
                onClick={() => setExportModalOpen(false)}
              >
                取消
              </button>
              <button
                type="button"
                className="primary-btn"
                disabled={
                  !exportOpts.includeBasicSettings &&
                  !exportOpts.includeQuickPrompts &&
                  !exportOpts.includePenPalette &&
                  !exportOpts.includeGlossary &&
                  !exportOpts.includeAiModels &&
                  !exportOpts.includeAnnotations
                }
                onClick={async () => {
                  try {
                    const res = await window.paperApi.exportBackup(exportOpts)
                    if (res) {
                      setExportModalOpen(false)
                      const name = res.filePath.split(/[\\/]/).pop() || res.filePath
                      const tags: string[] = []
                      if (exportOpts.includeBasicSettings) tags.push('常规')
                      if (exportOpts.includeQuickPrompts) tags.push('快捷词')
                      if (exportOpts.includePenPalette) tags.push('色板')
                      if (res.hasGlossary) tags.push('词库')
                      if (exportOpts.includeAiModels) tags.push('AI模型')
                      if (res.docCount > 0) tags.push(`${res.docCount}篇批注`)
                      tags.push(res.includesApiKeys ? '含密钥' : '已脱敏')
                      flashFeedback(`已导出 ${name}（${tags.join(' / ')}）`)
                    }
                  } catch (err) {
                    flashFeedback(
                      `导出失败：${err instanceof Error ? err.message : String(err)}`
                    )
                  }
                }}
              >
                确认导出
              </button>
            </div>
          </div>
        </div>
      )}

      {editorPack && (
        <div className="glossary-editor-backdrop" onClick={() => setEditorPack(null)}>
          <div className="glossary-editor-modal" onClick={(e) => e.stopPropagation()}>
            <div className="glossary-editor-header">
              <div className="ge-title-wrap">
                <strong>{editorPack.name}</strong>
                <span className="glossary-count-badge">{editorEntries.length} 条</span>
                {editorPack.builtin && (
                  <span className="gpc-tag builtin">内置</span>
                )}
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setEditorPack(null)}
                title="关闭"
              >
                <X size={15} />
              </button>
            </div>

            <div className="glossary-editor-addbar">
              <input
                type="text"
                value={editorNewSource}
                onChange={(e) => setEditorNewSource(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleAddEditorTerm()
                }}
                placeholder="新增英文术语或缩写，如：sacrificial agent"
              />
              <span className="ge-arrow">→</span>
              <input
                type="text"
                value={editorNewTarget}
                onChange={(e) => setEditorNewTarget(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleAddEditorTerm()
                }}
                placeholder="中文标准译法，如：牺牲试剂"
              />
              <button
                type="button"
                className="primary-btn mini-btn"
                disabled={!editorNewSource.trim() || !editorNewTarget.trim()}
                onClick={handleAddEditorTerm}
              >
                <Plus size={12} />
                <span>添加</span>
              </button>
            </div>

            <div className="glossary-editor-searchbar">
              <input
                type="text"
                value={editorSearch}
                onChange={(e) => {
                  setEditorSearch(e.target.value)
                  setEditorLimit(120)
                }}
                placeholder="搜索英文或中文词条..."
              />
            </div>

            {(() => {
              const q = editorSearch.trim().toLowerCase()
              const matched = editorEntries
                .map((item, idx) => ({ item, idx }))
                .filter(({ item }) =>
                  q
                    ? item.source.toLowerCase().includes(q) || item.target.toLowerCase().includes(q)
                    : true
                )
              const visible = matched.slice(0, editorLimit)
              return (
                <div className="glossary-editor-list">
                  {visible.length === 0 ? (
                    <div className="glossary-editor-empty">
                      {q ? '没有匹配的词条' : '当前词库还没有词条，可在上方快速添加'}
                    </div>
                  ) : (
                    visible.map(({ item, idx }) => (
                      <div key={`${idx}-${item.source}`} className="glossary-editor-row">
                        <input
                          type="text"
                          value={item.source}
                          onChange={(e) => {
                            const val = e.target.value
                            setEditorEntries((prev) =>
                              prev.map((it, i) => (i === idx ? { ...it, source: val } : it))
                            )
                          }}
                        />
                        <span className="ge-arrow">→</span>
                        <input
                          type="text"
                          value={item.target}
                          onChange={(e) => {
                            const val = e.target.value
                            setEditorEntries((prev) =>
                              prev.map((it, i) => (i === idx ? { ...it, target: val } : it))
                            )
                          }}
                        />
                        <button
                          type="button"
                          className="icon-btn gpc-icon-btn"
                          onClick={() =>
                            setEditorEntries((prev) => prev.filter((_, i) => i !== idx))
                          }
                          title="删除此词条"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    ))
                  )}
                  {matched.length > editorLimit && (
                    <button
                      type="button"
                      className="secondary-btn glossary-load-more"
                      onClick={() => setEditorLimit((n) => n + 150)}
                    >
                      加载更多（剩余 {matched.length - editorLimit} 条）
                    </button>
                  )}
                </div>
              )
            })()}

            <div className="glossary-editor-footer">
              <span className="ge-footer-hint">
                {editorPack.builtin
                  ? '提示：修改内置词库将自动另存为「个人版」并勾选，不改动内置原版。'
                  : '保存后立即写入词库 CSV，并在点「保存设置」后生效。'}
              </span>
              <div className="ge-footer-btns">
                <button
                  type="button"
                  className="secondary-btn"
                  onClick={() => setEditorPack(null)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="primary-btn"
                  disabled={savingEditor}
                  onClick={() => void handleSaveGlossaryEditor()}
                >
                  {savingEditor ? '保存中...' : '保存词条'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
