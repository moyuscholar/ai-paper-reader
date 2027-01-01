import fs from 'fs'
import path from 'path'
import { GlossaryMode, GlossaryPackInfo, GlossaryTermItem } from '../shared/types'

export interface GlossaryEntry {
  source: string
  target: string
  caseSensitive: boolean
}

export interface GlossaryMatch {
  source: string
  target: string
}

interface BuiltinPackDef {
  id: string
  name: string
  fileName: string
}

export const BUILTIN_GLOSSARY_PACKS: BuiltinPackDef[] = [
  { id: 'builtin:materials_chem', name: '材料与化工', fileName: 'materials_chem_glossary.csv' },
  { id: 'builtin:physics', name: '物理学', fileName: 'physics_glossary.csv' },
  { id: 'builtin:cs_ai', name: '计算机与 AI', fileName: 'cs_ai_glossary.csv' },
  { id: 'builtin:electronics_comm', name: '电子与通信', fileName: 'electronics_comm_glossary.csv' },
  { id: 'builtin:electrical_auto', name: '电气与自动化', fileName: 'electrical_auto_glossary.csv' },
  { id: 'builtin:mechanics', name: '机械与力学', fileName: 'mechanics_glossary.csv' },
  { id: 'builtin:biology', name: '生物学', fileName: 'biology_glossary.csv' },
  { id: 'builtin:medicine', name: '临床医学与药学', fileName: 'medicine_glossary.csv' }
]

function resolveBuiltinCsvPath(fileName: string): string {
  const candidates = [
    path.join(process.resourcesPath || '', fileName),
    path.join(__dirname, '../../build', fileName)
  ]
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p
  }
  return ''
}

let cachedCompositeKey = ''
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

function escapeCsvCell(val: string): string {
  const clean = val.replace(/\r?\n/g, ' ').trim()
  if (/[",]/.test(clean)) {
    return `"${clean.replace(/"/g, '""')}"`
  }
  return clean
}

export function readGlossaryCsvRaw(filePath: string): GlossaryTermItem[] {
  if (!filePath || !fs.existsSync(filePath)) return []
  try {
    const raw = fs.readFileSync(filePath, 'utf-8').replace(/^\uFEFF/, '')
    const lines = raw.split(/\r?\n/)
    const items: GlossaryTermItem[] = []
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
      items.push({ source, target })
    }
    return items
  } catch {
    return []
  }
}

export function writeGlossaryCsvRaw(filePath: string, entries: GlossaryTermItem[]): number {
  const seen = new Set<string>()
  const cleaned: GlossaryTermItem[] = []
  for (const item of entries) {
    const source = (item.source || '').trim()
    const target = (item.target || '').trim()
    if (!source || !target) continue
    const key = source.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    cleaned.push({ source, target })
  }

  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const body = cleaned
    .map((e) => `${escapeCsvCell(e.source)},${escapeCsvCell(e.target)}`)
    .join('\n')
  fs.writeFileSync(filePath, `\uFEFFsource,target\n${body}${body ? '\n' : ''}`, 'utf-8')
  cachedCompositeKey = ''
  cachedEntries = []
  return cleaned.length
}

export function resolveActiveGlossaryIds(
  activeGlossaryIds?: string[],
  legacyPath?: string,
  legacyMode?: GlossaryMode
): string[] {
  if (Array.isArray(activeGlossaryIds)) {
    return activeGlossaryIds.filter((id) => typeof id === 'string' && id.trim().length > 0)
  }
  if (legacyMode === 'off') return []
  const trimmed = legacyPath?.trim()
  if (legacyMode === 'custom' && trimmed && fs.existsSync(trimmed)) {
    return [`file:${trimmed}`]
  }
  if (!legacyMode && trimmed && fs.existsSync(trimmed)) {
    return [`file:${trimmed}`]
  }
  return []
}

export function resolvePackIdToPath(packId: string): string {
  if (packId.startsWith('builtin:')) {
    const def = BUILTIN_GLOSSARY_PACKS.find((p) => p.id === packId)
    return def ? resolveBuiltinCsvPath(def.fileName) : ''
  }
  if (packId.startsWith('file:')) {
    const fp = packId.slice(5).trim()
    return fp && fs.existsSync(fp) ? fp : ''
  }
  return packId && fs.existsSync(packId) ? packId : ''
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
  return resolveBuiltinCsvPath('materials_chem_glossary.csv')
}

export function listGlossaryPacks(
  userGlossariesDir: string,
  legacyCustomPath?: string
): GlossaryPackInfo[] {
  const packs: GlossaryPackInfo[] = []
  const seenPaths = new Set<string>()

  // 1. 内置标准学科词库包（参照教育部 2022 学科目录高频一级学科）
  for (const def of BUILTIN_GLOSSARY_PACKS) {
    const fp = resolveBuiltinCsvPath(def.fileName)
    if (!fp) continue
    seenPaths.add(fp.toLowerCase())
    packs.push({
      id: def.id,
      name: def.name,
      filePath: fp,
      count: readGlossaryCsvRaw(fp).length,
      builtin: true
    })
  }

  // 2. 用户词库目录中的自定义/AI 生成词库包（展示在内置词库之后，但匹配优先级仍高于内置词库）
  if (userGlossariesDir && fs.existsSync(userGlossariesDir)) {
    try {
      const files = fs
        .readdirSync(userGlossariesDir)
        .filter((f) => f.toLowerCase().endsWith('.csv'))
        .sort((a, b) => a.localeCompare(b, 'zh-CN'))
      for (const f of files) {
        const fp = path.join(userGlossariesDir, f)
        if (seenPaths.has(fp.toLowerCase())) continue
        seenPaths.add(fp.toLowerCase())
        const displayName = f
          .replace(/\.csv$/i, '')
          .replace(/-glossary$/i, '')
          .replace(/_/g, ' ')
        packs.push({
          id: `file:${fp}`,
          name: displayName || f,
          filePath: fp,
          count: readGlossaryCsvRaw(fp).length,
          builtin: false
        })
      }
    } catch {
      // ignore unreadable dir
    }
  }

  // 3. 兼容老版本选在外部目录的自定义 CSV
  const trimmedLegacy = legacyCustomPath?.trim()
  if (trimmedLegacy && fs.existsSync(trimmedLegacy) && !seenPaths.has(trimmedLegacy.toLowerCase())) {
    seenPaths.add(trimmedLegacy.toLowerCase())
    const base = path.basename(trimmedLegacy).replace(/\.csv$/i, '')
    packs.push({
      id: `file:${trimmedLegacy}`,
      name: base || path.basename(trimmedLegacy),
      filePath: trimmedLegacy,
      count: readGlossaryCsvRaw(trimmedLegacy).length,
      builtin: false
    })
  }

  return packs
}

export function loadGlossaryEntries(
  preferredPath?: string,
  mode?: GlossaryMode,
  activeGlossaryIds?: string[]
): {
  filePath: string
  entries: GlossaryEntry[]
} {
  const ids = resolveActiveGlossaryIds(activeGlossaryIds, preferredPath, mode)
  if (ids.length === 0) {
    return { filePath: '', entries: [] }
  }

  // 用户自定义词库优先于内置词库：重名术语以用户自定义译法为准
  const orderedIds = [
    ...ids.filter((id) => !id.startsWith('builtin:')),
    ...ids.filter((id) => id.startsWith('builtin:'))
  ]

  const resolvedFiles: string[] = []
  const keyParts: string[] = []
  for (const id of orderedIds) {
    const fp = resolvePackIdToPath(id)
    if (!fp) continue
    try {
      const stat = fs.statSync(fp)
      resolvedFiles.push(fp)
      keyParts.push(`${fp}@${stat.mtimeMs}`)
    } catch {
      // ignore missing
    }
  }

  if (resolvedFiles.length === 0) {
    return { filePath: '', entries: [] }
  }

  const compositeKey = keyParts.join('|')
  if (cachedCompositeKey === compositeKey && cachedEntries.length > 0) {
    return { filePath: resolvedFiles[0], entries: cachedEntries }
  }

  const entries: GlossaryEntry[] = []
  const seen = new Set<string>()
  for (const fp of resolvedFiles) {
    const rawItems = readGlossaryCsvRaw(fp)
    for (const item of rawItems) {
      const key = item.source.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      const isShortAcronym = /^[A-Z0-9-]{2,6}s?$/.test(item.source)
      entries.push({
        source: item.source,
        target: item.target,
        caseSensitive: isShortAcronym
      })
    }
  }

  // 长短语优先匹配，避免先命中子串
  entries.sort((a, b) => b.source.length - a.source.length)

  cachedCompositeKey = compositeKey
  cachedEntries = entries
  return { filePath: resolvedFiles[0], entries }
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * 毫秒级在划选文本中精准匹配命中的学术术语（最多返回 18 条，避免 Prompt 冗长）
 */
export function matchGlossaryTerms(
  text: string,
  preferredPath?: string,
  mode?: GlossaryMode,
  activeGlossaryIds?: string[],
  maxMatches = 18
): GlossaryMatch[] {
  if (!text || text.trim().length < 2) return []
  const { entries } = loadGlossaryEntries(preferredPath, mode, activeGlossaryIds)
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
  mode?: GlossaryMode,
  activeGlossaryIds?: string[]
): {
  filePath: string
  fileName: string
  count: number
} {
  const { filePath, entries } = loadGlossaryEntries(preferredPath, mode, activeGlossaryIds)
  return {
    filePath,
    fileName: filePath ? path.basename(filePath) : '',
    count: entries.length
  }
}
