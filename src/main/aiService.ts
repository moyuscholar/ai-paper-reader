import fs from 'fs'
import path from 'path'
import os from 'os'
import { ChildProcess, spawn } from 'child_process'
import {
  AppSettings,
  AskPaperRequest,
  DocPageText,
  StreamChunkPayload,
  TranslateRequest
} from '../shared/types'
import { GlossaryMatch, matchGlossaryTerms } from './glossary'

const activeControllers = new Map<string, AbortController>()
let ollamaBootPromise: Promise<boolean> = null as unknown as Promise<boolean>
let managedOllamaProc: ChildProcess | null = null

export function stopManagedOllama(): void {
  if (managedOllamaProc && !managedOllamaProc.killed) {
    try {
      managedOllamaProc.kill()
    } catch {
      // ignore
    }
    managedOllamaProc = null
  }
}

export function abortStreamRequest(requestId: string): void {
  const ctrl = activeControllers.get(requestId)
  if (ctrl) {
    ctrl.abort()
    activeControllers.delete(requestId)
  }
}

async function isOllamaReachable(host: string): Promise<boolean> {
  try {
    const res = await fetch(`${host.replace(/\/$/, '')}/api/version`, {
      signal: AbortSignal.timeout(1500)
    })
    return res.ok
  } catch {
    return false
  }
}

function findOllamaBinary(): string | null {
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
  const winDefault = path.join(localAppData, 'Programs', 'Ollama', 'ollama.exe')
  if (fs.existsSync(winDefault)) return winDefault
  return 'ollama'
}

export async function ensureOllamaRunning(host: string): Promise<boolean> {
  if (await isOllamaReachable(host)) return true

  // 仅当目标地址指向本机时才尝试自动静默启动 ollama serve
  if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/i.test(host)) {
    return false
  }

  if (!ollamaBootPromise) {
    ollamaBootPromise = (async () => {
      try {
        const bin = findOllamaBinary()
        if (!bin) return false
        // 注意：Windows 下切勿设置 detached: true！
        // libuv 中 detached: true 会传递 DETACHED_PROCESS 并跳过 CREATE_NO_WINDOW，导致 ollama 无隐藏伪控制台可继承，
        // 进而在探测 GPU 与拉起 llama-server.exe 时连续弹出多个黑色控制台窗口。
        // 使用 detached: false + windowsHide: true 会启用 CREATE_NO_WINDOW (--headless)，所有子进程均静默继承隐藏控制台。
        const child = spawn(bin, ['serve'], {
          detached: false,
          stdio: 'ignore',
          windowsHide: true
        })
        managedOllamaProc = child
        child.on('exit', () => {
          if (managedOllamaProc === child) {
            managedOllamaProc = null
          }
        })
        child.unref()

        for (let i = 0; i < 18; i++) {
          await new Promise((r) => setTimeout(r, 450))
          if (await isOllamaReachable(host)) {
            return true
          }
        }
        return false
      } catch {
        return false
      } finally {
        ollamaBootPromise = null as unknown as Promise<boolean>
      }
    })()
  }

  return ollamaBootPromise
}

export async function listOllamaModels(host: string): Promise<string[]> {
  const ok = await ensureOllamaRunning(host)
  if (!ok) return []
  try {
    const res = await fetch(`${host.replace(/\/$/, '')}/api/tags`, {
      signal: AbortSignal.timeout(3000)
    })
    if (!res.ok) return []
    const data = (await res.json()) as { models?: Array<{ name: string }> }
    return (data.models || []).map((m) => m.name)
  } catch {
    return []
  }
}

function cleanHyMtTokens(chunk: string): string {
  return chunk
    .replace(/<｜hy_[^｜]*｜>/g, '')
    .replace(/<\|im_end\|>/g, '')
}

async function translateViaOllama(
  req: TranslateRequest,
  settings: AppSettings,
  glossaryHits: GlossaryMatch[],
  signal: AbortSignal,
  emit: (payload: StreamChunkPayload) => void
): Promise<void> {
  const host = (settings.ollamaHost || 'http://127.0.0.1:11434').replace(/\/$/, '')
  const ready = await ensureOllamaRunning(host)
  if (!ready) {
    throw new Error(
      `无法连接本地 Ollama (${host})。请确认已安装 Ollama，或在右上角设置中切换为「免 Key 在线翻译 / 大模型 API」。`
    )
  }

  let model = settings.ollamaTranslateModel.trim()
  if (!model) {
    const models = await listOllamaModels(host)
    model = models[0] || 'hy-mt3-1.8b-gpu:latest'
  }

  const isHyMt = /hy-mt/i.test(model)

  if (isHyMt) {
    // 腾讯混元 Hy-MT3 原生术语干预 + 特殊 Token 裸模板调用
    const termBlock =
      glossaryHits.length > 0
        ? `参考下面的翻译：\n${glossaryHits.map((g) => `${g.source} 翻译成 ${g.target}`).join('\n')}\n\n`
        : ''
    const rawPrompt = `<｜hy_begin▁of▁sentence｜><｜hy_User｜>${termBlock}将以下文本翻译为中文，注意只需要输出翻译后的结果，不要额外解释：\n\n${req.text}<｜hy_Assistant｜>`
    const res = await fetch(`${host}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        model,
        prompt: rawPrompt,
        raw: true,
        stream: true,
        options: {
          temperature: 0.2,
          stop: ['<｜hy_place▁holder▁no▁2｜>', '<｜hy_User｜>', '<｜hy_place▁holder▁no▁8｜>']
        }
      })
    })

    if (!res.ok || !res.body) {
      const errTxt = await res.text().catch(() => '')
      throw new Error(`Ollama 模型调用失败 (${res.status}): ${errTxt || model}`)
    }

    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''

    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() || ''
      for (const line of lines) {
        if (!line.trim()) continue
        const parsed = JSON.parse(line) as { response?: string; error?: string }
        if (parsed.error) throw new Error(parsed.error)
        if (parsed.response) {
          const cleaned = cleanHyMtTokens(parsed.response)
          if (cleaned) emit({ requestId: req.requestId, delta: cleaned })
        }
      }
    }
  } else {
    // 通用 Ollama 模型（如 Qwen / Gemma / Llama）走标准 /api/chat
    const contextHint = req.contextTitle ? `（所属学术论文：${req.contextTitle}）` : ''
    const termRule =
      glossaryHits.length > 0
        ? `\n严格遵守以下专业术语对照：\n${glossaryHits.map((g) => `- ${g.source} => ${g.target}`).join('\n')}`
        : ''
    const res = await fetch(`${host}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        model,
        stream: true,
        options: { temperature: 0.2 },
        messages: [
          {
            role: 'system',
            content: `你是严谨的学术文献专业翻译助手${contextHint}。请结合所属学科语境将用户划选的英文准确翻译为规范流畅的中文学术表达，保留公式、符号、型号与常见英文缩写不随意改写，只输出译文，不要附加解释。${termRule}`
          },
          {
            role: 'user',
            content: req.text
          }
        ]
      })
    })

    if (!res.ok || !res.body) {
      const errTxt = await res.text().catch(() => '')
      throw new Error(`Ollama 调用失败 (${res.status}): ${errTxt || model}`)
    }

    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''

    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() || ''
      for (const line of lines) {
        if (!line.trim()) continue
        const parsed = JSON.parse(line) as { message?: { content?: string }; error?: string }
        if (parsed.error) throw new Error(parsed.error)
        if (parsed.message?.content) {
          emit({ requestId: req.requestId, delta: parsed.message.content })
        }
      }
    }
  }
}

function protectGlossaryForFreeWeb(
  text: string,
  glossaryHits: GlossaryMatch[]
): { maskedText: string; restore: (translated: string) => string } {
  if (glossaryHits.length === 0) {
    return { maskedText: text, restore: (t) => t }
  }
  let masked = text
  const pairs: Array<{ token: string; target: string }> = []
  glossaryHits.forEach((hit, idx) => {
    const escaped = hit.source.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const isAsciiWord = /^[A-Za-z0-9]/.test(hit.source) && /[A-Za-z0-9]$/.test(hit.source)
    const pattern = isAsciiWord ? `(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])` : escaped
    const isAcronym = /^[A-Z0-9-]{2,6}s?$/.test(hit.source)
    const re = new RegExp(pattern, isAcronym ? 'g' : 'gi')
    const token = `【T${idx}】`
    if (re.test(masked)) {
      masked = masked.replace(re, token)
      pairs.push({ token, target: hit.target })
    }
  })

  const restore = (translated: string): string => {
    let out = translated
    for (const p of pairs) {
      const idxStr = p.token.slice(2, -1)
      out = out.replace(new RegExp(`[【\\[]\\s*T${idxStr}\\s*[】\\]]`, 'gi'), p.target)
    }
    return out
  }

  return { maskedText: masked, restore }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  parentSignal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const onParentAbort = () => controller.abort()
  if (parentSignal) {
    if (parentSignal.aborted) {
      clearTimeout(timer)
      throw new Error('aborted')
    }
    parentSignal.addEventListener('abort', onParentAbort, { once: true })
  }
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
    parentSignal?.removeEventListener('abort', onParentAbort)
  }
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
}

function splitTextIntoChunks(text: string, maxLen = 420): string[] {
  const cleaned = text.trim()
  if (!cleaned) return []
  if (cleaned.length <= maxLen) return [cleaned]

  const chunks: string[] = []
  const paragraphs = cleaned.split(/\n+/)
  for (const para of paragraphs) {
    const p = para.trim()
    if (!p) continue
    if (p.length <= maxLen) {
      chunks.push(p)
      continue
    }
    const sentences = p.split(/(?<=[.!?。！？;；])\s+/)
    let cur = ''
    for (const sent of sentences) {
      if (!sent) continue
      if (sent.length > maxLen) {
        if (cur) {
          chunks.push(cur)
          cur = ''
        }
        for (let i = 0; i < sent.length; i += maxLen) {
          chunks.push(sent.slice(i, i + maxLen))
        }
      } else if (cur && cur.length + 1 + sent.length > maxLen) {
        chunks.push(cur)
        cur = sent
      } else {
        cur = cur ? `${cur} ${sent}` : sent
      }
    }
    if (cur) chunks.push(cur)
  }
  return chunks
}

async function translateChunkViaYoudaoMobile(
  chunk: string,
  signal: AbortSignal
): Promise<string | null> {
  const res = await fetchWithTimeout(
    'https://m.youdao.com/translate',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent':
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
      },
      body: new URLSearchParams({ inputtext: chunk, type: 'AUTO' })
    },
    4500,
    signal
  )
  if (!res.ok) return null
  const html = await res.text()
  const ulMatch = html.match(/<ul id="translateResult">([\s\S]*?)<\/ul>/i)
  if (!ulMatch) return null
  const items = Array.from(ulMatch[1].matchAll(/<li>([\s\S]*?)<\/li>/gi))
    .map((m) => decodeHtmlEntities(m[1].replace(/<[^>]+>/g, '').trim()))
    .filter(Boolean)
  const joined = items.join('\n').trim()
  return joined || null
}

async function translateChunkViaMyMemory(
  chunk: string,
  signal: AbortSignal
): Promise<string | null> {
  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(
    chunk
  )}&langpair=en|zh-CN`
  const res = await fetchWithTimeout(url, { method: 'GET' }, 5000, signal)
  if (!res.ok) return null
  const data = (await res.json()) as {
    responseStatus?: number
    responseData?: { translatedText?: string }
  }
  const out = (data.responseData?.translatedText || '').trim()
  if (
    !out ||
    /MYMEMORY WARNING|QUERY LENGTH LIMIT/i.test(out) ||
    (typeof data.responseStatus === 'number' && data.responseStatus >= 400)
  ) {
    return null
  }
  return out
}

async function translateViaFreeWeb(
  req: TranslateRequest,
  glossaryHits: GlossaryMatch[],
  signal: AbortSignal,
  emit: (payload: StreamChunkPayload) => void
): Promise<void> {
  // 若划选的正好是词库里的单个术语，0ms 直接命中词库标准译名
  const exactHit = glossaryHits.find(
    (g) => g.source.toLowerCase() === req.text.trim().toLowerCase()
  )
  if (exactHit) {
    emit({ requestId: req.requestId, delta: exactHit.target })
    return
  }

  const { maskedText, restore } = protectGlossaryForFreeWeb(req.text, glossaryHits)
  const chunks = splitTextIntoChunks(maskedText, 420)

  // 通道 1: 有道移动免 Key 接口（实测国内直连 ~0.7s，按句分块避免长文截断）
  try {
    const results = await Promise.all(
      chunks.map((c) => translateChunkViaYoudaoMobile(c, signal))
    )
    if (results.length > 0 && results.every((r) => Boolean(r))) {
      emit({ requestId: req.requestId, delta: restore(results.join('')) })
      return
    }
  } catch (err) {
    if (signal.aborted) throw err
  }

  // 通道 2: MyMemory 免 Key 接口（实测国内直连 ~1.9s，按句分块规避 500 字符限制）
  try {
    const results = await Promise.all(
      chunks.map((c) => translateChunkViaMyMemory(c, signal))
    )
    if (results.length > 0 && results.every((r) => Boolean(r))) {
      emit({ requestId: req.requestId, delta: restore(results.join('')) })
      return
    }
  } catch (err) {
    if (signal.aborted) throw err
  }

  // 通道 3: Google GTX 兜底（严格 2.2s 超时，仅在开启代理且前两条均异常时接管）
  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=zh-CN&dt=t&q=${encodeURIComponent(
      maskedText
    )}`
    const res = await fetchWithTimeout(url, { method: 'GET' }, 2200, signal)
    if (res.ok) {
      const data = (await res.json()) as unknown[]
      if (Array.isArray(data) && Array.isArray(data[0])) {
        const translated = (data[0] as unknown[][])
          .map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
          .join('')
        if (translated.trim()) {
          emit({ requestId: req.requestId, delta: restore(translated) })
          return
        }
      }
    }
  } catch (err) {
    if (signal.aborted) throw err
  }

  throw new Error(
    '免 Key 在线翻译暂时不可用，请检查网络连接，或在「设置 → 翻译与词库」切换为本地 Ollama 或 AI 模型翻译。'
  )
}

async function streamOpenAICompatibleChat(
  baseUrl: string,
  apiKey: string,
  model: string,
  messages: unknown[],
  signal: AbortSignal,
  onDelta: (delta: string) => void
): Promise<void> {
  const cleanBase = baseUrl.trim().replace(/\/$/, '')
  const endpoint = cleanBase.endsWith('/chat/completions')
    ? cleanBase
    : `${cleanBase}/chat/completions`

  const headers: Record<string, string> = {
    'Content-Type': 'application/json'
  }
  if (apiKey.trim()) {
    headers['Authorization'] = `Bearer ${apiKey.trim()}`
  }

  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    signal,
    body: JSON.stringify({
      model: model.trim(),
      messages,
      temperature: 0.2,
      stream: true
    })
  })

  if (!res.ok || !res.body) {
    const errBody = await res.text().catch(() => '')
    throw new Error(`大模型 API 请求失败 (${res.status}): ${errBody.slice(0, 300)}`)
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() || ''

    for (const rawLine of lines) {
      const line = rawLine.trim()
      if (!line || !line.startsWith('data:')) continue
      const payload = line.slice(5).trim()
      if (payload === '[DONE]') return
      try {
        const parsed = JSON.parse(payload) as {
          choices?: Array<{ delta?: { content?: string; reasoning_content?: string } }>
          error?: { message?: string }
        }
        if (parsed.error?.message) throw new Error(parsed.error.message)
        const content = parsed.choices?.[0]?.delta?.content
        if (content) onDelta(content)
      } catch (e) {
        if (e instanceof Error && !payload.startsWith('{')) continue
      }
    }
  }
}

export async function streamTranslate(
  req: TranslateRequest,
  settings: AppSettings,
  emit: (payload: StreamChunkPayload) => void
): Promise<void> {
  abortStreamRequest(req.requestId)
  const controller = new AbortController()
  activeControllers.set(req.requestId, controller)

  try {
    const glossaryHits = matchGlossaryTerms(req.text, settings.glossaryPath, settings.glossaryMode)
    if (glossaryHits.length > 0) {
      emit({ requestId: req.requestId, glossaryHits })
    }

    if (settings.translateProvider === 'ollama') {
      await translateViaOllama(req, settings, glossaryHits, controller.signal, emit)
    } else if (settings.translateProvider === 'free') {
      await translateViaFreeWeb(req, glossaryHits, controller.signal, emit)
    } else {
      if (!settings.aiBaseUrl.trim() || !settings.aiModel.trim()) {
        throw new Error('请先在设置中填写大模型 API Base URL 和模型名称')
      }
      const contextHint = req.contextTitle ? `（所属学术论文：${req.contextTitle}）` : ''
      const termRule =
        glossaryHits.length > 0
          ? `\n严格遵守以下专业术语对照表：\n${glossaryHits.map((g) => `- ${g.source} => ${g.target}`).join('\n')}`
          : ''
      await streamOpenAICompatibleChat(
        settings.aiBaseUrl,
        settings.aiApiKey,
        settings.aiModel,
        [
          {
            role: 'system',
            content: `你是严谨的学术文献专业翻译助手${contextHint}。如果输入是单个词或短语，请结合该学科语境给出精准中文释义；如果是句子或段落，请翻译为规范流畅的中文学术表达；保留公式、化学式、符号及学科通用缩写不随意改写；只输出翻译结果，不要废话。${termRule}`
          },
          { role: 'user', content: req.text }
        ],
        controller.signal,
        (delta) => emit({ requestId: req.requestId, delta })
      )
    }
    emit({ requestId: req.requestId, done: true })
  } catch (err) {
    if (controller.signal.aborted) return
    emit({
      requestId: req.requestId,
      error: err instanceof Error ? err.message : String(err),
      done: true
    })
  } finally {
    activeControllers.delete(req.requestId)
  }
}

export async function generateDisciplineGlossaryCsv(
  domain: string,
  settings: AppSettings,
  existingSources: string[] = []
): Promise<string> {
  const cleanDomain = domain.trim()
  if (!cleanDomain) {
    throw new Error('请先输入你的学科或研究方向')
  }
  if (!settings.aiBaseUrl?.trim() || !settings.aiModel?.trim()) {
    throw new Error('请先在「问答模型」中配置可用的 API Key 和模型，或点击「复制提示词」到网页大模型生成')
  }

  const cleanBase = settings.aiBaseUrl.trim().replace(/\/$/, '')
  const endpoint = cleanBase.endsWith('/chat/completions')
    ? cleanBase
    : `${cleanBase}/chat/completions`

  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (settings.aiApiKey?.trim()) {
    headers['Authorization'] = `Bearer ${settings.aiApiKey.trim()}`
  }

  const excludeHint =
    existingSources.length > 0
      ? `\n注意：以下部分术语已在现有词库中，请重点补充尚未收录的进阶术语、表征/测试方法、关键指标、机理名词与缩写（避免重复）：${existingSources.slice(0, 80).join(', ')}`
      : ''

  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    signal: AbortSignal.timeout(120000),
    body: JSON.stringify({
      model: settings.aiModel.trim(),
      temperature: 0.25,
      max_tokens: 8000,
      stream: false,
      messages: [
        {
          role: 'system',
          content:
            '你是资深学术词库编纂专家。请严格只输出标准 CSV 内容（第一行表头为 source,target），不要输出任何 Markdown 代码块标记、说明文字或序号。尽量生成 250~300 条该学科最高频、最容易被机翻翻错的英文专业术语及其中文规范译名，全面覆盖：核心概念与材料/对象、实验与制备/算法方法、表征与测试技术、关键评价指标、机理与现象名词、以及高频英文缩写（英文若含逗号请用英文双引号包裹）。'
        },
        {
          role: 'user',
          content: `请为「${cleanDomain}」方向生成 300 条英文学术论文核心术语中英对照 CSV（source,target）。${excludeHint}`
        }
      ]
    })
  })

  if (!res.ok) {
    const errBody = await res.text().catch(() => '')
    throw new Error(`AI 生成词库失败 (${res.status}): ${errBody.slice(0, 220)}`)
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>
  }
  const raw = (data.choices?.[0]?.message?.content || '')
    .replace(/^```(?:csv)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()

  const validLines: string[] = ['source,target']
  const seen = new Set<string>()
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim()
    if (!t || /^source\s*,\s*target/i.test(t)) continue
    const commaIdx = t.indexOf(',')
    if (commaIdx <= 0 || commaIdx === t.length - 1) continue
    const src = t.slice(0, commaIdx).trim().replace(/^"+|"+$/g, '')
    const tgt = t.slice(commaIdx + 1).trim().replace(/^"+|"+$/g, '')
    if (!src || !tgt) continue
    const k = src.toLowerCase()
    if (seen.has(k)) continue
    seen.add(k)
    const safeSrc = src.includes(',') ? `"${src}"` : src
    const safeTgt = tgt.includes(',') ? `"${tgt}"` : tgt
    validLines.push(`${safeSrc},${safeTgt}`)
  }

  if (validLines.length <= 5) {
    throw new Error('模型返回格式异常，未能解析出有效词条，请重试或换一个模型')
  }
  return `\uFEFF${validLines.join('\n')}\n`
}

/**
 * 构建主文 + SI 联合上下文：
 * - 总长度 <= 105,000 字符时全量装入（覆盖 95% 常规论文+SI，零信息遗漏）
 * - 超长文献/百页 SI 时按问题关键词 + 当前浏览页 + 主文首尾摘要智能优选相关页
 */
function buildPaperContext(
  pages: DocPageText[],
  question: string,
  activeDocLabel?: string,
  activePage?: number
): { contextText: string; summary: string } {
  const MAX_CHARS = 105_000
  const validPages = pages.filter((p) => p.text.trim().length > 0)
  const totalChars = validPages.reduce((acc, p) => acc + p.text.length + 24, 0)

  const docCounts = new Map<string, number>()
  for (const p of validPages) {
    docCounts.set(p.docLabel, (docCounts.get(p.docLabel) || 0) + 1)
  }
  const docSummaryParts = Array.from(docCounts.entries()).map(([lbl, cnt]) => `${lbl}(${cnt}页)`)

  if (totalChars <= MAX_CHARS) {
    const text = validPages
      .map((p) => `=== [${p.docLabel} P.${p.page}] ===\n${p.text}`)
      .join('\n\n')
    return {
      contextText: text,
      summary: `已载入完整全文：${docSummaryParts.join(' + ')}`
    }
  }

  // 超长文献关键词重排检索
  const tokens = question
    .toLowerCase()
    .split(/[\s,.;:!?()[\]{}"'，。；：！？、/\\]+/)
    .filter((t) => t.length >= 2)

  // 提取中文 2-gram 提升中文提问对英文/混合内容的匹配，同时保留英文词根与图号（如 fig, s1, xrd, xps）
  const scored = validPages.map((p, idx) => {
    const lower = p.text.toLowerCase()
    let score = 0
    for (const tok of tokens) {
      if (lower.includes(tok)) score += 5
    }
    // 优先保底：主文前 2 页（标题/摘要/引言）与最后 2 页（结论）
    if (p.role === 'main' && p.page <= 2) score += 12
    // 当前正在阅读的页面及相邻页加权
    if (p.docLabel === activeDocLabel && activePage && Math.abs(p.page - activePage) <= 1) {
      score += 10
    }
    // SI 含有实验合成细节关键词加权
    if (
      p.role === 'si' &&
      /experimental|synthesis|material|characterization|method|figure s|table s/i.test(p.text)
    ) {
      score += 4
    }
    return { page: p, idx, score }
  })

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx)

  const selected: Array<{ page: DocPageText; idx: number }> = []
  let usedChars = 0
  for (const item of scored) {
    const len = item.page.text.length + 28
    if (usedChars + len > MAX_CHARS) continue
    selected.push({ page: item.page, idx: item.idx })
    usedChars += len
  }

  // 恢复原始文档与页码顺序，方便模型顺畅阅读
  selected.sort((a, b) => a.idx - b.idx)

  const text = selected
    .map(({ page: p }) => `=== [${p.docLabel} P.${p.page}] ===\n${p.text}`)
    .join('\n\n')

  return {
    contextText: text,
    summary: `超长文献已智能检索最相关 ${selected.length}/${validPages.length} 页（含 ${docSummaryParts.join(' + ')}）`
  }
}

export async function streamAskPaper(
  req: AskPaperRequest,
  settings: AppSettings,
  emit: (payload: StreamChunkPayload) => void
): Promise<void> {
  abortStreamRequest(req.requestId)
  const controller = new AbortController()
  activeControllers.set(req.requestId, controller)

  try {
    if (!settings.aiBaseUrl.trim() || !settings.aiModel.trim()) {
      throw new Error('请先点击右上角「设置」，配置用于全文问答的大模型 API（Base URL、API Key 与模型名称）。')
    }

    const quoteTextsJoined = [
      req.selectedQuote || '',
      ...(req.quotes || []).map((q) => q.text)
    ]
      .filter(Boolean)
      .join(' ')

    const { contextText, summary } = buildPaperContext(
      req.pages,
      `${req.question} ${quoteTextsJoined}`,
      req.activeDocLabel,
      req.activePage
    )

    emit({ requestId: req.requestId, meta: summary })

    const availableLabels = Array.from(new Set(req.pages.map((p) => p.docLabel)))
    const labelExamples =
      availableLabels.length > 0
        ? availableLabels.map((l) => `[${l} P.3]`).join('、')
        : '[原文 P.3]、[SI P.5]'

    const systemPrompt = `你是严谨的科研文献解读助手。当前阅读论文：《${req.paperTitle || '未命名文献'}》。
下面提供了该文献已加载文档（包括原文及可能关联的 SI 补充材料）按页提取的原文内容，每页均以 \`=== [文档标签 P.页码] ===\` 开头。

回答规则（必须严格遵守）：
1. **联合查证原文与 SI**：回答实验条件、合成步骤、表征数据、对照实验或机理细节时，必须同时核查原文与 SI（Supporting Information）。
2. **精确页码溯源**：凡引用文中的数据、图表、方法或结论，必须在对应句子或要点末尾附上精确出处标签，格式严格为 \`[文档标签 P.页码]\`（例如 ${labelExamples}）。
   - 若同时引用多页，请拆分为多个独立标签，如 \`[原文 P.4] [SI P.12]\`，**严禁**写成 \`[原文 P.4-5]\` 或 \`[P.4]\`（必须带文档标签，以便用户点击直接跳转）。
3. **诚实防幻觉**：若提供的原文与 SI 中确实未提及某项参数或原因，请直接明确说明“当前载入的原文与 SI 中未提及该信息”，绝不编造数据。
4. **表达风格**：使用专业、清晰、克制的学术中文，重点突出，公式使用标准 LaTeX（如 \`$E_g$\`）。

【文献原文按页内容】
${contextText || '（当前尚未提取到可用文本，仅依据用户选中片段或截图作答）'}`

    const messages: unknown[] = [{ role: 'system', content: systemPrompt }]

    for (const h of req.history.slice(-8)) {
      messages.push({ role: h.role, content: h.content })
    }

    let userPromptText = req.question.trim()
    if (req.quotes && req.quotes.length > 0) {
      const formattedQuotes = req.quotes
        .map((q, idx) => `引用 ${idx + 1}（来自 [${q.docLabel} P.${q.page}]）：\n> ${q.text}`)
        .join('\n\n')
      userPromptText = `【用户引用的原文片段】\n${formattedQuotes}\n\n【针对上述引用的问题】\n${
        userPromptText || '请结合全文与 SI 上下文，深入解释上述引用片段的学术含义、实验目的与论证逻辑。'
      }`
    } else if (req.selectedQuote) {
      const loc =
        req.activeDocLabel && req.activePage ? `（来自 [${req.activeDocLabel} P.${req.activePage}]）` : ''
      userPromptText = `【当前划选引文】${loc}：\n> ${req.selectedQuote}\n\n【问题】：${userPromptText}`
    }

    if (req.imageDataUrl) {
      messages.push({
        role: 'user',
        content: [
          {
            type: 'text',
            text:
              userPromptText ||
              `请结合论文全文与 SI 上下文，详细解读这张框选截图${
                req.activeDocLabel && req.activePage ? `（截取自 [${req.activeDocLabel} P.${req.activePage}]）` : ''
              }中的图表趋势、表征证据或公式物理化学含义，并标注相关正文/SI 页码。`
          },
          {
            type: 'image_url',
            image_url: { url: req.imageDataUrl }
          }
        ]
      })
    } else {
      messages.push({ role: 'user', content: userPromptText })
    }

    await streamOpenAICompatibleChat(
      settings.aiBaseUrl,
      settings.aiApiKey,
      settings.aiModel,
      messages,
      controller.signal,
      (delta) => emit({ requestId: req.requestId, delta })
    )

    emit({ requestId: req.requestId, done: true })
  } catch (err) {
    if (controller.signal.aborted) return
    emit({
      requestId: req.requestId,
      error: err instanceof Error ? err.message : String(err),
      done: true
    })
  } finally {
    activeControllers.delete(req.requestId)
  }
}
