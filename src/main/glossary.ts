import fs from 'fs'
import path from 'path'
import { GlossaryMode } from '../shared/types'

export interface GlossaryEntry {
  source: string
  target: string
  caseSensitive: boolean
}

export interface GlossaryMatch {
  source: string
  target: string
}

function getBuiltinGlossaryCandidates(): string[] {
  return [
    path.join(process.resourcesPath || '', 'materials_glossary.csv'),
    path.join(__dirname, '../../build/materials_glossary.csv')
  ]
}

let cachedPath = ''
let cachedMtimeMs = 0
let cachedEntries: GlossaryEntry[] = []

function parseCsvLine(line: string): string[] {
  const fields: string[] = []
  let current = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"'
        i += 1
      } else {
        inQuotes = !inQuotes
      }
    } else if (ch === ',' && !inQuotes) {
      fields.push(current.trim())
      current = ''
    } else {
      current += ch
    }
  }
  fields.push(current.trim())
  return fields
}

export function resolveGlossaryPath(preferredPath?: string, mode?: GlossaryMode): string {
  if (mode === 'off') return ''
  const trimmed = preferredPath?.trim()
  if (mode === 'custom') {
    return trimmed && fs.existsSync(trimmed) ? trimmed : ''
  }
  if (!mode && trimmed) {
    return fs.existsSync(trimmed) ? trimmed : ''
  }
  for (const p of getBuiltinGlossaryCandidates()) {
    if (p && fs.existsSync(p)) return p
  }
  return ''
}

export function loadGlossaryEntries(
  preferredPath?: string,
  mode?: GlossaryMode
): {
  filePath: string
  entries: GlossaryEntry[]
} {
  const filePath = resolveGlossaryPath(preferredPath, mode)
  if (!filePath) {
    return { filePath: '', entries: [] }
  }

  try {
    const stat = fs.statSync(filePath)
    if (cachedPath === filePath && cachedMtimeMs === stat.mtimeMs && cachedEntries.length > 0) {
      return { filePath, entries: cachedEntries }
    }

    const raw = fs.readFileSync(filePath, 'utf-8').replace(/^\uFEFF/, '')
    const lines = raw.split(/\r?\n/)
    const entries: GlossaryEntry[] = []
    const seen = new Set<string>()

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim()
      if (!line) continue
      const cols = parseCsvLine(line)
      if (cols.length < 2) continue
      const source = cols[0]
      const target = cols[1]
      if (!source || !target) continue
      if (i === 0 && source.toLowerCase() === 'source' && target.toLowerCase() === 'target') {
        continue
      }
      const key = source.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)

      // 纯大写短缩写（如 NIR / ETU / HEO / ESA）或含数字化学式区分大小写，防止误匹配普通单词片段
      const isShortAcronym = /^[A-Z0-9-]{2,6}s?$/.test(source)
      entries.push({
        source,
        target,
        caseSensitive: isShortAcronym
      })
    }

    // 长短语优先匹配，避免先命中子串
    entries.sort((a, b) => b.source.length - a.source.length)

    cachedPath = filePath
    cachedMtimeMs = stat.mtimeMs
    cachedEntries = entries
    return { filePath, entries }
  } catch {
    return { filePath: '', entries: [] }
  }
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * 毫秒级在划选文本中精准匹配命中的材料学术语（最多返回 18 条，避免 Prompt 冗长）
 */
export function matchGlossaryTerms(
  text: string,
  preferredPath?: string,
  mode?: GlossaryMode,
  maxMatches = 18
): GlossaryMatch[] {
  if (!text || text.trim().length < 2) return []
  const { entries } = loadGlossaryEntries(preferredPath, mode)
  if (entries.length === 0) return []

  const hits: GlossaryMatch[] = []
  const occupiedRanges: Array<[number, number]> = []

  for (const entry of entries) {
    if (hits.length >= maxMatches) break
    const isAsciiWord = /^[A-Za-z0-9]/.test(entry.source) && /[A-Za-z0-9]$/.test(entry.source)
    const pattern = isAsciiWord
      ? `(?<![A-Za-z0-9])${escapeRegex(entry.source)}(?![A-Za-z0-9])`
      : escapeRegex(entry.source)
    const flags = entry.caseSensitive ? 'g' : 'gi'
    const re = new RegExp(pattern, flags)
    const m = re.exec(text)
    if (!m) continue

    const start = m.index
    const end = start + m[0].length
    const overlapped = occupiedRanges.some(([s, e]) => start < e && end > s)
    if (overlapped) continue

    occupiedRanges.push([start, end])
    hits.push({ source: entry.source, target: entry.target })
  }

  return hits
}

export function getGlossaryStatus(
  preferredPath?: string,
  mode?: GlossaryMode
): {
  filePath: string
  fileName: string
  count: number
} {
  const { filePath, entries } = loadGlossaryEntries(preferredPath, mode)
  return {
    filePath,
    fileName: filePath ? path.basename(filePath) : '',
    count: entries.length
  }
}
