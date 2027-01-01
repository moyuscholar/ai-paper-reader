import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { spawn, execFile, ChildProcess } from 'node:child_process'
import { promisify } from 'node:util'
import {
  BuiltinOfflineTierId,
  OfflineDownloadProgressPayload,
  OfflineTierStatus,
  OfflineTranslateStatusSnapshot,
  StreamChunkPayload
} from '../shared/types'
import { GlossaryMatch } from './glossary'

const execFileAsync = promisify(execFile)

interface TierDefinition {
  id: Exclude<BuiltinOfflineTierId, 'custom-gguf'>
  name: string
  badge: string
  sizeLabel: string
  approxMB: number
  license: string
  hardwareHint: string
  desc: string
  engine: 'onnx' | 'llama'
  fileName?: string
  downloadUrls?: string[]
}

const LLAMA_SERVER_PORT = 11488
const LLAMA_RELEASE_TAG = 'b13833'
const LLAMA_ZIP_URLS = [
  `https://gh-proxy.com/https://github.com/ggml-org/llama.cpp/releases/download/${LLAMA_RELEASE_TAG}/llama-${LLAMA_RELEASE_TAG}-bin-win-vulkan-x64.zip`,
  `https://github.com/ggml-org/llama.cpp/releases/download/${LLAMA_RELEASE_TAG}/llama-${LLAMA_RELEASE_TAG}-bin-win-vulkan-x64.zip`
]

const OPUS_FILES = [
  'config.json',
  'generation_config.json',
  'tokenizer_config.json',
  'source.spm',
  'target.spm',
  'vocab.json',
  'onnx/encoder_model_quantized.onnx',
  'onnx/decoder_model_merged_quantized.onnx'
]
const OPUS_BASE_HOSTS = [
  'https://hf-mirror.com/Xenova/opus-mt-en-zh/resolve/main/',
  'https://huggingface.co/Xenova/opus-mt-en-zh/resolve/main/'
]

export const OFFLINE_TIER_DEFS: TierDefinition[] = [
  {
    id: 'opus-mt-lite',
    name: '超轻量档 · OPUS-MT',
    badge: '110 MB · 老电脑救星',
    sizeLabel: '约 110 MB',
    approxMB: 110,
    license: 'CC-BY-4.0 可商用',
    hardwareHint: '任意 CPU 轻薄本 · 内存占用 < 400 MB',
    desc: '体积小、下载快、纯 CPU 毫秒出结果；适合扫读与常规短句，复杂长学术从句不如混元。',
    engine: 'onnx'
  },
  {
    id: 'hy-mt3-q4',
    name: '学术均衡档 · 混元 Hy-MT3 (Q4)',
    badge: '1.26 GB · 推荐',
    sizeLabel: '约 1.26 GB',
    approxMB: 1286,
    license: 'Apache-2.0 可商用',
    hardwareHint: '8 GB+ 内存（CPU 可跑，有独显/核显自动加速）',
    desc: '腾讯混元专用翻译模型，学术长难句还原度高，原生支持 531 条专业词库术语干预。',
    engine: 'llama',
    fileName: 'Hy-MT3-1.8B-Q4_K_M.gguf',
    downloadUrls: [
      'https://modelscope.cn/models/Tencent-Hunyuan/Hy-MT3-1.8B-GGUF/resolve/master/Hy-MT3-1.8B-Q4_K_M.gguf',
      'https://hf-mirror.com/tencent/Hy-MT3-1.8B-GGUF/resolve/main/Hy-MT3-1.8B-Q4_K_M.gguf'
    ]
  },
  {
    id: 'hy-mt3-q8',
    name: '学术高精档 · 混元 Hy-MT3 (Q8)',
    badge: '1.78 GB · 近无损',
    sizeLabel: '约 1.78 GB',
    approxMB: 1820,
    license: 'Apache-2.0 可商用',
    hardwareHint: '16 GB 内存或独立显卡（科研主力机推荐）',
    desc: '8-bit 近无损量化精度，复杂机理与长难句译文更细腻地道，原生支持专业词库干预。',
    engine: 'llama',
    fileName: 'Hy-MT3-1.8B-Q8_0.gguf',
    downloadUrls: [
      'https://modelscope.cn/models/Tencent-Hunyuan/Hy-MT3-1.8B-GGUF/resolve/master/Hy-MT3-1.8B-Q8_0.gguf',
      'https://hf-mirror.com/tencent/Hy-MT3-1.8B-GGUF/resolve/main/Hy-MT3-1.8B-Q8_0.gguf'
    ]
  }
]

export function getOfflineModelsDir(): string {
  return path.join(app.getPath('userData'), 'offline-models')
}

function getLlamaBinDir(): string {
  return path.join(app.getPath('userData'), 'bin', 'llama')
}

export function findLlamaServerExe(): string | null {
  const candidates = [
    path.join(process.resourcesPath || '', 'bin', 'llama', 'llama-server.exe'),
    path.join(getLlamaBinDir(), 'llama-server.exe')
  ]
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p
  }
  return null
}

function getOpusModelDir(): string {
  return path.join(getOfflineModelsDir(), 'opus-mt-en-zh')
}

function isOpusModelReady(): boolean {
  const dir = getOpusModelDir()
  return OPUS_FILES.every((rel) => {
    const fp = path.join(dir, rel)
    try {
      return fs.existsSync(fp) && fs.statSync(fp).size > 0
    } catch {
      return false
    }
  })
}

function getGgufTierPath(tierId: 'hy-mt3-q4' | 'hy-mt3-q8'): string {
  const def = OFFLINE_TIER_DEFS.find((t) => t.id === tierId)
  return path.join(getOfflineModelsDir(), def?.fileName || `${tierId}.gguf`)
}

const activeDownloads = new Map<
  string,
  { controller: AbortController; progressPct: number; downloadedMB: number; totalMB: number }
>()

export function isBuiltinTierReady(
  tierId: BuiltinOfflineTierId,
  customGgufPath = ''
): boolean {
  if (tierId === 'opus-mt-lite') return isOpusModelReady()
  if (!findLlamaServerExe()) return false
  if (tierId === 'custom-gguf') {
    const p = customGgufPath.trim()
    return Boolean(p && fs.existsSync(p))
  }
  const fp = getGgufTierPath(tierId === 'hy-mt3-q8' ? 'hy-mt3-q8' : 'hy-mt3-q4')
  return fs.existsSync(fp) && fs.statSync(fp).size > 20 * 1024 * 1024
}

export function getOfflineTranslateStatus(customGgufPath = ''): OfflineTranslateStatusSnapshot {
  const llamaReady = Boolean(findLlamaServerExe())
  const tiers: OfflineTierStatus[] = OFFLINE_TIER_DEFS.map((def) => {
    const filePath =
      def.id === 'opus-mt-lite'
        ? getOpusModelDir()
        : getGgufTierPath(def.id as 'hy-mt3-q4' | 'hy-mt3-q8')
    const downloaded =
      def.id === 'opus-mt-lite'
        ? isOpusModelReady()
        : fs.existsSync(filePath) && fs.statSync(filePath).size > 20 * 1024 * 1024
    const dl = activeDownloads.get(def.id)
    return {
      id: def.id,
      name: def.name,
      badge: def.badge,
      sizeLabel: def.sizeLabel,
      license: def.license,
      hardwareHint: def.hardwareHint,
      desc: def.desc,
      engine: def.engine,
      downloaded,
      downloading: Boolean(dl),
      progressPct: dl ? dl.progressPct : downloaded ? 100 : 0,
      downloadedMB: dl ? dl.downloadedMB : downloaded ? def.approxMB : 0,
      totalMB: dl ? dl.totalMB : def.approxMB,
      filePath
    }
  })

  const trimmedCustom = (customGgufPath || '').trim()
  return {
    llamaEngineReady: llamaReady,
    modelsDir: getOfflineModelsDir(),
    tiers,
    customGgufPath: trimmedCustom,
    customGgufExists: Boolean(trimmedCustom && fs.existsSync(trimmedCustom))
  }
}

async function downloadFileWithProgress(
  urls: string[],
  destPath: string,
  signal: AbortSignal,
  onBytes: (received: number, total: number) => void
): Promise<void> {
  fs.mkdirSync(path.dirname(destPath), { recursive: true })
  const tmpPath = `${destPath}.downloading`
  let lastErr: Error | null = null

  for (const url of urls) {
    if (signal.aborted) throw new Error('下载已取消')
    try {
      const res = await fetch(url, {
        redirect: 'follow',
        signal,
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) PaperReader/1.0' }
      })
      if (!res.ok || !res.body) {
        lastErr = new Error(`HTTP ${res.status} (${url})`)
        continue
      }
      const total = Number(res.headers.get('content-length') || 0)
      let received = 0
      const out = fs.createWriteStream(tmpPath)
      const reader = res.body.getReader()
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          if (signal.aborted) {
            out.destroy()
            throw new Error('下载已取消')
          }
          if (value) {
            out.write(Buffer.from(value))
            received += value.byteLength
            onBytes(received, total)
          }
        }
        await new Promise<void>((resolve, reject) => {
          out.on('finish', resolve)
          out.on('error', reject)
          out.end()
        })
      } catch (err) {
        out.destroy()
        try {
          if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath)
        } catch {
          // ignore
        }
        throw err
      }
      if (fs.existsSync(destPath)) fs.unlinkSync(destPath)
      fs.renameSync(tmpPath, destPath)
      return
    } catch (err) {
      if (signal.aborted) throw new Error('下载已取消')
      lastErr = err instanceof Error ? err : new Error(String(err))
    }
  }
  throw lastErr || new Error('所有下载源均连接失败，请检查网络连接')
}

export async function ensureLlamaServerInstalled(
  signal: AbortSignal,
  emitProgress: (payload: OfflineDownloadProgressPayload) => void
): Promise<string> {
  const existing = findLlamaServerExe()
  if (existing) return existing

  const binDir = getLlamaBinDir()
  fs.mkdirSync(binDir, { recursive: true })
  const zipPath = path.join(binDir, `llama-${LLAMA_RELEASE_TAG}.zip`)

  emitProgress({
    tierId: 'llama-engine',
    stage: 'downloading',
    progressPct: 0,
    downloadedMB: 0,
    totalMB: 30,
    message: '正在自动下载内置轻量推理引擎 (llama.cpp Vulkan，约 30 MB)...'
  })

  await downloadFileWithProgress(LLAMA_ZIP_URLS, zipPath, signal, (received, total) => {
    const totalBytes = total || 30 * 1024 * 1024
    const pct = Math.min(95, Math.round((received / totalBytes) * 100))
    emitProgress({
      tierId: 'llama-engine',
      stage: 'downloading',
      progressPct: pct,
      downloadedMB: Math.round(received / 1024 / 1024),
      totalMB: Math.round(totalBytes / 1024 / 1024),
      message: '正在自动下载内置轻量推理引擎 (llama.cpp)...'
    })
  })

  emitProgress({
    tierId: 'llama-engine',
    stage: 'extracting',
    progressPct: 96,
    downloadedMB: 30,
    totalMB: 30,
    message: '正在解压推理引擎...'
  })

  const psCmd = `Expand-Archive -Path '${zipPath.replace(/'/g, "''")}' -DestinationPath '${binDir.replace(/'/g, "''")}' -Force`
  await execFileAsync('powershell.exe', ['-NoProfile', '-Command', psCmd], { windowsHide: true })
  try {
    fs.unlinkSync(zipPath)
  } catch {
    // ignore
  }

  const found = findLlamaServerExe()
  if (!found) {
    throw new Error('推理引擎解压后未找到 llama-server.exe，请重试。')
  }

  emitProgress({
    tierId: 'llama-engine',
    stage: 'done',
    progressPct: 100,
    downloadedMB: 30,
    totalMB: 30,
    message: '内置推理引擎已就绪'
  })
  return found
}

export async function downloadOfflineTier(
  tierId: Exclude<BuiltinOfflineTierId, 'custom-gguf'>,
  emitProgress: (payload: OfflineDownloadProgressPayload) => void
): Promise<void> {
  if (activeDownloads.has(tierId)) return
  const def = OFFLINE_TIER_DEFS.find((t) => t.id === tierId)
  if (!def) throw new Error(`未知离线模型档位：${tierId}`)

  const controller = new AbortController()
  activeDownloads.set(tierId, {
    controller,
    progressPct: 0,
    downloadedMB: 0,
    totalMB: def.approxMB
  })

  const updateState = (pct: number, dlMB: number, totalMB: number, msg?: string) => {
    const slot = activeDownloads.get(tierId)
    if (slot) {
      slot.progressPct = pct
      slot.downloadedMB = dlMB
      slot.totalMB = totalMB
    }
    emitProgress({
      tierId,
      stage: 'downloading',
      progressPct: pct,
      downloadedMB: dlMB,
      totalMB,
      message: msg
    })
  }

  try {
    if (def.engine === 'llama') {
      if (!findLlamaServerExe()) {
        updateState(0, 0, def.approxMB, '首次使用：正在准备内置推理引擎 (约 30 MB)...')
        await ensureLlamaServerInstalled(controller.signal, (p) => {
          updateState(Math.round(p.progressPct * 0.08), 0, def.approxMB, p.message)
        })
      }
      const destPath = getGgufTierPath(tierId as 'hy-mt3-q4' | 'hy-mt3-q8')
      await downloadFileWithProgress(
        def.downloadUrls || [],
        destPath,
        controller.signal,
        (received, total) => {
          const totalBytes = total || def.approxMB * 1024 * 1024
          const pct = Math.min(99, Math.round((received / totalBytes) * 100))
          updateState(
            pct,
            Math.round(received / 1024 / 1024),
            Math.round(totalBytes / 1024 / 1024),
            `正在下载 ${def.name}...`
          )
        }
      )
    } else {
      const modelDir = getOpusModelDir()
      fs.mkdirSync(path.join(modelDir, 'onnx'), { recursive: true })
      const totalApproxBytes = 110 * 1024 * 1024
      let completedBytes = 0

      for (let i = 0; i < OPUS_FILES.length; i++) {
        const rel = OPUS_FILES[i]
        const dest = path.join(modelDir, ...rel.split('/'))
        if (fs.existsSync(dest) && fs.statSync(dest).size > 0) {
          completedBytes += fs.statSync(dest).size
          continue
        }
        const urls = OPUS_BASE_HOSTS.map((h) => `${h}${rel}`)
        let fileLastReceived = 0
        await downloadFileWithProgress(urls, dest, controller.signal, (received) => {
          fileLastReceived = received
          const overall = completedBytes + received
          const pct = Math.min(99, Math.round((overall / totalApproxBytes) * 100))
          updateState(
            pct,
            Math.round(overall / 1024 / 1024),
            110,
            `正在下载组件 (${i + 1}/${OPUS_FILES.length})：${path.basename(rel)}`
          )
        })
        completedBytes += fileLastReceived
      }
    }

    emitProgress({
      tierId,
      stage: 'done',
      progressPct: 100,
      downloadedMB: def.approxMB,
      totalMB: def.approxMB,
      message: `${def.name} 已下载就绪，断网也可无限使用`
    })
  } catch (err) {
    const cancelled = controller.signal.aborted
    emitProgress({
      tierId,
      stage: cancelled ? 'cancelled' : 'error',
      progressPct: 0,
      downloadedMB: 0,
      totalMB: def.approxMB,
      message: cancelled ? '已取消下载' : err instanceof Error ? err.message : String(err)
    })
    if (!cancelled) throw err
  } finally {
    activeDownloads.delete(tierId)
  }
}

export function cancelOfflineDownload(tierId: BuiltinOfflineTierId): boolean {
  const slot = activeDownloads.get(tierId)
  if (!slot) return false
  slot.controller.abort()
  activeDownloads.delete(tierId)
  return true
}

export async function deleteOfflineTier(
  tierId: Exclude<BuiltinOfflineTierId, 'custom-gguf'>
): Promise<boolean> {
  cancelOfflineDownload(tierId)
  if (tierId === 'opus-mt-lite') {
    opusPipelinePromise = null
    const dir = getOpusModelDir()
    if (fs.existsSync(dir)) {
      await fs.promises.rm(dir, { recursive: true, force: true })
    }
    return true
  }
  const filePath = getGgufTierPath(tierId as 'hy-mt3-q4' | 'hy-mt3-q8')
  if (managedLlamaModelPath === filePath) {
    await stopManagedLlamaServerAsync()
  }
  if (fs.existsSync(filePath)) {
    await fs.promises.unlink(filePath)
  }
  return true
}

// ==========================================
// 1. 内置 llama-server.exe 生命周期管理（档位 2 / 3）
// ==========================================
let managedLlamaProc: ChildProcess | null = null
let managedLlamaModelPath = ''
let llamaBootPromise: Promise<boolean> | null = null

export function stopManagedLlamaServer(): void {
  if (managedLlamaProc && !managedLlamaProc.killed) {
    try {
      managedLlamaProc.kill()
    } catch {
      // ignore
    }
  }
  managedLlamaProc = null
  managedLlamaModelPath = ''
  llamaBootPromise = null
}

async function stopManagedLlamaServerAsync(): Promise<void> {
  const proc = managedLlamaProc
  stopManagedLlamaServer()
  if (proc && proc.exitCode === null) {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 1500)
      proc.once('exit', () => {
        clearTimeout(timer)
        resolve()
      })
    })
  }
}

async function isLlamaServerHealthy(): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${LLAMA_SERVER_PORT}/health`, {
      signal: AbortSignal.timeout(1200)
    })
    return res.ok
  } catch {
    return false
  }
}

async function ensureLlamaServerRunning(modelPath: string): Promise<boolean> {
  if (
    managedLlamaProc &&
    !managedLlamaProc.killed &&
    managedLlamaModelPath === modelPath &&
    (await isLlamaServerHealthy())
  ) {
    return true
  }

  if (managedLlamaProc && managedLlamaModelPath !== modelPath) {
    stopManagedLlamaServer()
  }

  const exe = findLlamaServerExe()
  if (!exe) {
    throw new Error(
      '尚未下载内置推理引擎，请在「设置 → 翻译与词库 → 内置离线翻译」中点击对应档位的一键下载。'
    )
  }
  if (!fs.existsSync(modelPath)) {
    throw new Error(
      '所选离线翻译模型尚未下载或文件已移动，请在「设置 → 翻译与词库」中下载或重新选择模型。'
    )
  }

  if (!llamaBootPromise) {
    llamaBootPromise = (async () => {
      try {
        const child = spawn(
          exe,
          [
            '--model',
            modelPath,
            '--host',
            '127.0.0.1',
            '--port',
            String(LLAMA_SERVER_PORT),
            '--ctx-size',
            '4096',
            '--n-gpu-layers',
            '99'
          ],
          {
            cwd: path.dirname(exe),
            detached: false,
            stdio: 'ignore',
            windowsHide: true
          }
        )
        managedLlamaProc = child
        managedLlamaModelPath = modelPath
        child.on('exit', () => {
          if (managedLlamaProc === child) {
            managedLlamaProc = null
            managedLlamaModelPath = ''
          }
        })

        for (let i = 0; i < 60; i++) {
          await new Promise((r) => setTimeout(r, 350))
          if (child.killed || child.exitCode !== null) return false
          if (await isLlamaServerHealthy()) return true
        }
        // 启动超时：清理僵尸进程，避免占住 11488 端口
        if (managedLlamaProc === child) {
          stopManagedLlamaServer()
        } else {
          try {
            child.kill()
          } catch {
            // ignore
          }
        }
        return false
      } finally {
        llamaBootPromise = null
      }
    })()
  }
  return llamaBootPromise
}

function cleanHyMtOutput(chunk: string): string {
  return chunk.replace(/<｜hy_[^｜]*｜>/g, '').replace(/<\|im_end\|>/g, '')
}

async function translateViaLlamaServer(
  requestId: string,
  text: string,
  modelPath: string,
  glossaryHits: GlossaryMatch[],
  signal: AbortSignal,
  emit: (payload: StreamChunkPayload) => void
): Promise<void> {
  const ok = await ensureLlamaServerRunning(modelPath)
  if (!ok) {
    throw new Error('内置离线翻译引擎启动超时，请确认内存充足或尝试切换到更轻量的档位。')
  }

  const isHyMt = /hy-mt/i.test(path.basename(modelPath))
  const termBlock =
    glossaryHits.length > 0
      ? `参考下面的翻译：\n${glossaryHits.map((g) => `${g.source} 翻译成 ${g.target}`).join('\n')}\n\n`
      : ''

  if (isHyMt) {
    const rawPrompt = `<｜hy_begin▁of▁sentence｜><｜hy_User｜>${termBlock}将以下文本翻译为中文，注意只需要输出翻译后的结果，不要额外解释：\n\n${text}<｜hy_Assistant｜>`
    const res = await fetch(`http://127.0.0.1:${LLAMA_SERVER_PORT}/completion`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        prompt: rawPrompt,
        stream: true,
        temperature: 0.2,
        n_predict: 1024,
        stop: ['<｜hy_place▁holder▁no▁2｜>', '<｜hy_User｜>', '<｜hy_place▁holder▁no▁8｜>']
      })
    })
    if (!res.ok || !res.body) {
      throw new Error(`内置离线翻译请求失败 (${res.status})`)
    }
    const reader = res.body.getReader()
    const decoder = new TextDecoder('utf-8')
    let buffer = ''
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() || ''
      for (const raw of lines) {
        const line = raw.trim()
        if (!line.startsWith('data:')) continue
        const payload = line.slice(5).trim()
        if (!payload || payload === '[DONE]') continue
        try {
          const obj = JSON.parse(payload) as { content?: string }
          const delta = cleanHyMtOutput(obj.content || '')
          if (delta) emit({ requestId, delta })
        } catch {
          // ignore
        }
      }
    }
    return
  }

  const sysPrompt =
    '你是专业科研文献翻译助手。请将用户输入精准翻译为专业流畅的简体中文，只输出译文，不要附加解释。' +
    (glossaryHits.length > 0
      ? `\n请严格遵循以下术语译名：\n${glossaryHits.map((g) => `- ${g.source} => ${g.target}`).join('\n')}`
      : '')

  const res = await fetch(`http://127.0.0.1:${LLAMA_SERVER_PORT}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      model: path.basename(modelPath),
      stream: true,
      temperature: 0.2,
      messages: [
        { role: 'system', content: sysPrompt },
        { role: 'user', content: text }
      ]
    })
  })
  if (!res.ok || !res.body) {
    throw new Error(`自定义 GGUF 翻译失败 (${res.status})`)
  }
  const reader = res.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() || ''
    for (const raw of lines) {
      const line = raw.trim()
      if (!line.startsWith('data:')) continue
      const payload = line.slice(5).trim()
      if (!payload || payload === '[DONE]') continue
      try {
        const obj = JSON.parse(payload) as {
          choices?: Array<{ delta?: { content?: string } }>
        }
        const delta = obj.choices?.[0]?.delta?.content || ''
        if (delta) emit({ requestId, delta })
      } catch {
        // ignore
      }
    }
  }
}

// ==========================================
// 2. 超轻量档 ONNX (opus-mt-en-zh, ~110 MB) 离线推理
// ==========================================
type TranslatorFn = (
  input: string,
  opts?: Record<string, unknown>
) => Promise<Array<{ translation_text?: string }>>
let opusPipelinePromise: Promise<TranslatorFn> | null = null

async function getOpusTranslator(): Promise<TranslatorFn> {
  if (!isOpusModelReady()) {
    throw new Error(
      '超轻量档（OPUS-MT · 110 MB）尚未下载，请在「设置 → 翻译与词库 → 内置离线翻译」中点击一键下载。'
    )
  }
  if (!opusPipelinePromise) {
    opusPipelinePromise = (async () => {
      const tf = await import('@huggingface/transformers')
      tf.env.allowLocalModels = true
      tf.env.allowRemoteModels = false
      tf.env.localModelPath = getOfflineModelsDir()
      const pipe = await tf.pipeline('translation', 'opus-mt-en-zh', {
        dtype: 'q8',
        local_files_only: true
      })
      return pipe as unknown as TranslatorFn
    })().catch((err) => {
      opusPipelinePromise = null
      throw err
    })
  }
  return opusPipelinePromise
}

function splitForOpus(text: string, maxLen = 320): string[] {
  const cleaned = text.trim()
  if (!cleaned) return []
  if (cleaned.length <= maxLen) return [cleaned]
  const out: string[] = []
  for (const para of cleaned.split(/\n+/)) {
    const p = para.trim()
    if (!p) continue
    const sents = p.split(/(?<=[.!?])\s+/)
    let cur = ''
    for (const s of sents) {
      if (cur && cur.length + 1 + s.length > maxLen) {
        out.push(cur)
        cur = s
      } else {
        cur = cur ? `${cur} ${s}` : s
      }
    }
    if (cur) out.push(cur)
  }
  return out
}

export async function translateViaBuiltinOffline(
  requestId: string,
  text: string,
  tierId: BuiltinOfflineTierId,
  customGgufPath: string,
  glossaryHits: GlossaryMatch[],
  protectGlossary: (
    t: string,
    hits: GlossaryMatch[]
  ) => { maskedText: string; restore: (s: string) => string },
  signal: AbortSignal,
  emit: (payload: StreamChunkPayload) => void
): Promise<void> {
  const exactHit = glossaryHits.find((g) => g.source.toLowerCase() === text.trim().toLowerCase())
  if (exactHit) {
    emit({ requestId, delta: exactHit.target })
    return
  }

  if (tierId === 'opus-mt-lite') {
    const translator = await getOpusTranslator()
    const { maskedText, restore } = protectGlossary(text, glossaryHits)
    const paragraphs = maskedText.split(/\n+/)
    const translatedParagraphs: string[] = []
    for (const para of paragraphs) {
      const trimmed = para.trim()
      if (!trimmed) continue
      const chunks = splitForOpus(trimmed, 320)
      const parts: string[] = []
      for (const c of chunks) {
        if (signal.aborted) throw new Error('aborted')
        const res = await translator(c, { max_new_tokens: 384 })
        const translated = res?.[0]?.translation_text || ''
        if (translated) {
          parts.push(translated)
        }
      }
      translatedParagraphs.push(parts.join(''))
    }
    emit({ requestId, delta: restore(translatedParagraphs.join('\n')) })
    return
  }

  const modelPath =
    tierId === 'custom-gguf'
      ? customGgufPath.trim()
      : getGgufTierPath(tierId === 'hy-mt3-q8' ? 'hy-mt3-q8' : 'hy-mt3-q4')

  await translateViaLlamaServer(requestId, text, modelPath, glossaryHits, signal, emit)
}
