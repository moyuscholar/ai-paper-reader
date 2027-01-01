import fs from 'fs'
import path from 'path'
import { app } from 'electron'
import { AiModelProfile, AppSettings, QuickPromptItem } from '../shared/types'

export const DEFAULT_QUICK_PROMPTS: QuickPromptItem[] = [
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

const LEGACY_DEFAULT_PROMPT_IDS = new Set([
  'qp-core',
  'qp-exp',
  'qp-mech',
  'qp-quote-explain',
  'qp-verify'
])

const LEGACY_MULTI_PROMPT_IDS = new Set([
  'mqp-table',
  'mqp-review',
  'mqp-exp',
  'mqp-gaps',
  'mqp-metrics-audit',
  'mqp-process-vars',
  'mqp-conflicts',
  'mqp-evidence-map',
  'mqp-actionable-ideas',
  'mqp-cite-phrases'
])

export const DEFAULT_MULTI_QUICK_PROMPTS: QuickPromptItem[] = [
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

export const DEFAULT_PEN_PALETTE: string[] = [
  '#ef4444', // 朱红
  '#1d4f91', // 墨蓝
  '#16a34a', // 森林绿
  '#d97706', // 琥珀橙
  '#7c3aed', // 紫罗兰
  '#db2777', // 玫红
  '#0d9488', // 青碧
  '#92400e', // 棕褐
  '#18181b', // 炭黑
  '#64748b'  // 石板灰
]

export const DEFAULT_AI_PROFILES: AiModelProfile[] = [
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
]

export const DEFAULT_SETTINGS: AppSettings = {
  zoteroDataDir: '',
  glossaryPath: '',
  glossaryMode: 'builtin',
  closeAction: 'ask',
  translateProvider: 'builtin',
  builtinOfflineTier: 'hy-mt3-q4',
  builtinCustomGgufPath: '',
  ollamaHost: 'http://127.0.0.1:11434',
  ollamaTranslateModel: 'hy-mt3-1.8b-gpu:latest',
  autoTranslateOnSelect: true,
  cleanPdfLineBreaks: true,
  aiBaseUrl: 'https://api.deepseek.com/v1',
  aiApiKey: '',
  aiModel: 'deepseek-flash',
  aiProfiles: DEFAULT_AI_PROFILES,
  activeAiProfileId: 'ds-flash',
  quickPrompts: DEFAULT_QUICK_PROMPTS,
  multiQuickPrompts: DEFAULT_MULTI_QUICK_PROMPTS,
  penPalette: DEFAULT_PEN_PALETTE
}

function normalizeAndSyncProfiles(merged: AppSettings): AppSettings {
  let profiles = Array.isArray(merged.aiProfiles) ? [...merged.aiProfiles] : []

  // 平滑迁移旧版单模型设置：保留用户已填写的 BaseURL / API Key / 模型名，绝不丢失 Key
  if (profiles.length === 0) {
    const legacyUrl = merged.aiBaseUrl || 'https://api.deepseek.com/v1'
    const legacyKey = merged.aiApiKey || ''
    const legacyModel =
      merged.aiModel === 'deepseek-chat' ? 'deepseek-flash' : merged.aiModel || 'deepseek-flash'

    const isDeepSeek = /api\.deepseek\.com/i.test(legacyUrl)
    if (isDeepSeek) {
      profiles = [
        {
          id: 'ds-flash',
          name: legacyModel === 'deepseek-flash' ? 'DeepSeek Flash (V4.1)' : legacyModel,
          baseUrl: legacyUrl,
          apiKey: legacyKey,
          model: legacyModel
        },
        {
          id: 'ds-pro',
          name: 'DeepSeek V4 Pro',
          baseUrl: legacyUrl,
          apiKey: legacyKey,
          model: 'deepseek-v4-pro'
        }
      ]
    } else {
      profiles = [
        {
          id: 'custom-1',
          name: legacyModel || '自定义模型 1',
          baseUrl: legacyUrl,
          apiKey: legacyKey,
          model: legacyModel
        }
      ]
    }
  }

  let active = profiles.find((p) => p.id === merged.activeAiProfileId)
  if (!active) {
    active = profiles[0]
  }

  let quickPrompts = Array.isArray(merged.quickPrompts)
    ? merged.quickPrompts
        .filter((item) => item && typeof item.prompt === 'string' && item.prompt.trim().length > 0)
        .map((item, idx) => ({
          id: item.id || `qp-${Date.now()}-${idx}`,
          label:
            (typeof item.label === 'string' && item.label.trim()) ||
            item.prompt.trim().slice(0, 10),
          prompt: item.prompt.trim()
        }))
    : DEFAULT_QUICK_PROMPTS

  // 若用户仍停留在旧版同质化默认快捷词，自动平滑升级为新版 6 个无重叠场景词，同时保留用户自建词
  const hasLegacyPrompts = quickPrompts.some((p) => LEGACY_DEFAULT_PROMPT_IDS.has(p.id))
  if (hasLegacyPrompts) {
    const userCustomPrompts = quickPrompts.filter((p) => !LEGACY_DEFAULT_PROMPT_IDS.has(p.id))
    quickPrompts = [...DEFAULT_QUICK_PROMPTS, ...userCustomPrompts]
  }

  let multiQuickPrompts = Array.isArray(merged.multiQuickPrompts)
    ? merged.multiQuickPrompts
        .filter((item) => item && typeof item.prompt === 'string' && item.prompt.trim().length > 0)
        .map((item, idx) => ({
          id: item.id || `mqp-${Date.now()}-${idx}`,
          label:
            (typeof item.label === 'string' && item.label.trim()) ||
            item.prompt.trim().slice(0, 10),
          prompt: item.prompt.trim()
        }))
    : DEFAULT_MULTI_QUICK_PROMPTS

  // 若仍为旧版泛化多篇默认词，自动平滑升级为新版 6 个实战多篇快捷词，同时保留用户自建词
  const hasLegacyMultiPrompts = multiQuickPrompts.some((p) => LEGACY_MULTI_PROMPT_IDS.has(p.id))
  if (hasLegacyMultiPrompts) {
    const userCustomMulti = multiQuickPrompts.filter((p) => !LEGACY_MULTI_PROMPT_IDS.has(p.id))
    multiQuickPrompts = [...DEFAULT_MULTI_QUICK_PROMPTS, ...userCustomMulti]
  }

  const penPalette =
    Array.isArray(merged.penPalette) && merged.penPalette.length > 0
      ? merged.penPalette
          .map((c) => (typeof c === 'string' ? c.trim() : ''))
          .filter((c) => /^#[0-9a-fA-F]{6}$/.test(c))
      : DEFAULT_PEN_PALETTE

  const glossaryMode =
    merged.glossaryMode === 'off' ||
    merged.glossaryMode === 'custom' ||
    merged.glossaryMode === 'builtin'
      ? merged.glossaryMode
      : merged.glossaryPath?.trim()
        ? 'custom'
        : 'builtin'

  const closeAction =
    merged.closeAction === 'tray' || merged.closeAction === 'quit' || merged.closeAction === 'ask'
      ? merged.closeAction
      : 'ask'

  return {
    ...merged,
    glossaryMode,
    closeAction,
    aiProfiles: profiles,
    activeAiProfileId: active ? active.id : '',
    aiBaseUrl: active ? active.baseUrl : merged.aiBaseUrl,
    aiApiKey: active ? active.apiKey : merged.aiApiKey,
    aiModel: active ? active.model : merged.aiModel,
    quickPrompts,
    multiQuickPrompts,
    penPalette: penPalette.length > 0 ? penPalette : DEFAULT_PEN_PALETTE
  }
}

function getSettingsPath(): string {
  return path.join(app.getPath('userData'), 'settings.json')
}

export function loadSettings(): AppSettings {
  const file = getSettingsPath()
  if (!fs.existsSync(file)) {
    return normalizeAndSyncProfiles({ ...DEFAULT_SETTINGS })
  }
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf-8'))
    const hasExplicitProfiles = Array.isArray(raw.aiProfiles) && raw.aiProfiles.length > 0
    const hasExplicitPrompts = Array.isArray(raw.quickPrompts)
    return normalizeAndSyncProfiles({
      ...DEFAULT_SETTINGS,
      ...raw,
      aiProfiles: hasExplicitProfiles ? raw.aiProfiles : [],
      quickPrompts: hasExplicitPrompts ? raw.quickPrompts : DEFAULT_QUICK_PROMPTS
    })
  } catch {
    return normalizeAndSyncProfiles({ ...DEFAULT_SETTINGS })
  }
}

export function saveSettings(partial: Partial<AppSettings>): AppSettings {
  const current = loadSettings()
  const nextRaw: AppSettings = {
    ...current,
    ...partial
  }
  const synced = normalizeAndSyncProfiles(nextRaw)
  const file = getSettingsPath()
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(synced, null, 2), 'utf-8')
  return synced
}
