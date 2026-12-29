const KEEP_HYPHEN_PREFIXES = new Set([
  'self',
  'non',
  'co',
  're',
  'pre',
  'post',
  'anti',
  'multi',
  'high',
  'low',
  'single',
  'double',
  'triple',
  'two',
  'three',
  'four',
  'five',
  'quasi',
  'semi',
  'sub',
  'super',
  'ultra',
  'micro',
  'nano',
  'macro',
  'meso',
  'photo',
  'electro',
  'thermo',
  'mechano',
  'piezo',
  'ferro',
  'well',
  'long',
  'short',
  'in',
  'ex',
  'on',
  'off',
  'cross',
  'inter',
  'intra',
  'over',
  'under',
  'all',
  'full',
  'half',
  'free',
  'based',
  'doped',
  'like',
  'type',
  'rich',
  'poor'
])

const LIGATURE_MAP: Record<string, string> = {
  '\uFB00': 'ff',
  '\uFB01': 'fi',
  '\uFB02': 'fl',
  '\uFB03': 'ffi',
  '\uFB04': 'ffl',
  '\u00AD': '' // soft hyphen
}

export function normalizePdfLigatures(input: string): string {
  return input.replace(/[\uFB00-\uFB04\u00AD]/g, (ch) => LIGATURE_MAP[ch] ?? ch)
}

const NEXT_LINE_BREAK_RE =
  /^(?:[•●▪◦◆◇■□▸▹►*]\s+|[-–—]\s+|\(\d{1,3}\)\s*|\[\d{1,3}\]\s*|\d{1,2}(?:\.\d{1,2})*[.)、]?\s+(?=[A-Z\u4e00-\u9fa5])|[a-zA-Z][.)]\s+|(?:Fig(?:ure)?\.?\s*S?\d+|Table\s*S?\d+|Scheme\s*S?\d+|Abstract|Introduction|Experimental|Methods|Results|Discussion|Conclusions?|Acknowledgments?|References|Supporting Information)\b)/i

const SENTENCE_END_RE = /(?:[.!?。！？;；]["”’)\]]?(?:\s*\[\d+(?:[–\-,\s]+\d+)*\])?)$/

function shouldKeepBreakBetween(prevLine: string, nextLine: string, refLineLen: number): boolean {
  if (!prevLine || !nextLine) return true

  // 1. 下一行是明显的列表项、编号、章节标题或图表题注 -> 必须保留换行
  if (NEXT_LINE_BREAK_RE.test(nextLine)) {
    return true
  }

  // 2. 上一行以冒号结尾（常见于小标题、参数引导句） -> 保留换行
  if (/[:：]$/.test(prevLine)) {
    return true
  }

  // 3. 上一行明显是独立短标题（很短、不以逗号/连接词结尾、且不以小写续行开头）
  if (
    prevLine.length <= 46 &&
    !/[,，、\-–—]$/.test(prevLine) &&
    !/\b(and|or|of|the|in|to|for|with|by|from|that|which|as|at|on)$/i.test(prevLine) &&
    /^[A-Z0-9\u4e00-\u9fa5]/.test(nextLine) &&
    !SENTENCE_END_RE.test(prevLine) &&
    (refLineLen >= 42 ? prevLine.length < refLineLen * 0.62 : prevLine.length <= 28)
  ) {
    return true
  }

  // 4. 上一行以句号/问号/叹号结束，且明显短于正常栏宽 -> 判定为真正段落结尾
  if (
    SENTENCE_END_RE.test(prevLine) &&
    refLineLen >= 36 &&
    prevLine.length < refLineLen * 0.8
  ) {
    return true
  }

  return false
}

/**
 * 清洗科研双栏 PDF 划词产生的连字乱码、行尾断词连字符与硬换行，
 * 同时智能保留真正的段落边界、章节标题、编号列表与图表题注换行
 */
export function cleanPdfSelection(raw: string, cleanLineBreaks = true): string {
  if (!raw) return ''
  let text = normalizePdfLigatures(raw).replace(/\r\n?/g, '\n')

  if (!cleanLineBreaks) {
    return text.replace(/[ \t]+/g, ' ').trim()
  }

  // 1. 修复英文行尾排版断词：例如 "heterostruc-\nture" -> "heterostructure"
  // 若前缀是常见独立复合词前缀（如 high-entropy, self-assembled），保留连字符
  text = text.replace(/([A-Za-z]+)-\s*\n\s*([a-z][A-Za-z]*)/g, (_match, left: string, right: string) => {
    if (KEEP_HYPHEN_PREFIXES.has(left.toLowerCase()) || left.length <= 1) {
      return `${left}-${right}`
    }
    return `${left}${right}`
  })

  // 2. 先按显式空行切块；块内逐行判断是否属于真换行（标题/列表/段尾），仅把真正被栏宽截断的行拼回一行
  const blocks = text.split(/\n[ \t]*\n+/)
  const outBlocks: string[] = []

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.replace(/[ \t]{2,}/g, ' ').trim())
      .filter(Boolean)

    if (lines.length === 0) continue
    if (lines.length === 1) {
      outBlocks.push(lines[0])
      continue
    }

    // 用 75 分位行长估算该选区的正常栏宽，避免个别短尾行拉低基准
    const sortedLens = lines.map((l) => l.length).sort((a, b) => a - b)
    const refLineLen = sortedLens[Math.min(sortedLens.length - 1, Math.floor(sortedLens.length * 0.75))]

    const mergedLines: string[] = [lines[0]]
    for (let i = 1; i < lines.length; i++) {
      const prevRaw = lines[i - 1]
      const cur = lines[i]
      if (shouldKeepBreakBetween(prevRaw, cur, refLineLen)) {
        mergedLines.push(cur)
      } else {
        const lastIdx = mergedLines.length - 1
        const prevMerged = mergedLines[lastIdx]
        const bothCjk = /[\u4e00-\u9fa5]$/.test(prevMerged) && /^[\u4e00-\u9fa5]/.test(cur)
        mergedLines[lastIdx] = bothCjk ? `${prevMerged}${cur}` : `${prevMerged} ${cur}`
      }
    }

    outBlocks.push(mergedLines.join('\n'))
  }

  return outBlocks.join('\n\n')
}
