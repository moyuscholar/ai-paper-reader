import * as pdfjsLib from 'pdfjs-dist'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { AttachmentRole, DocPageText } from '@shared/types'
import { normalizePdfLigatures } from '@shared/textClean'

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl

export { pdfjsLib }
export type { PDFDocumentProxy }

export async function loadPdfDocumentFromPath(filePath: string): Promise<PDFDocumentProxy> {
  const bytes = await window.paperApi.readPdfBytes(filePath)
  // 复制一份独立 Uint8Array 防止 worker transfer buffer 后原引用失效
  const copy = new Uint8Array(bytes)
  const loadingTask = pdfjsLib.getDocument({
    data: copy,
    useSystemFonts: true
  })
  return loadingTask.promise
}

export interface MainPdfBaseline {
  numPages: number
  pageWidth: number
  pageHeight: number
  firstPageText: string
  lastPageText: string
}

export interface QuickRoleProbeResult {
  detectedRole: 'si' | 'translation' | 'duplicate' | 'other'
  baseline: MainPdfBaseline
}

async function readPagePlainText(pdfDoc: PDFDocumentProxy, pageNo: number): Promise<string> {
  try {
    const page = await pdfDoc.getPage(pageNo)
    const content = await page.getTextContent()
    const str = content.items.map((it) => ('str' in it ? it.str : '')).join(' ')
    return normalizePdfLigatures(str).replace(/\s+/g, ' ').trim()
  } catch {
    return ''
  }
}

export async function buildPdfBaseline(pdfDoc: PDFDocumentProxy): Promise<MainPdfBaseline> {
  const firstPage = await pdfDoc.getPage(1)
  const vp = firstPage.getViewport({ scale: 1 })
  const firstPageText = await readPagePlainText(pdfDoc, 1)
  const lastPageText =
    pdfDoc.numPages > 1 ? await readPagePlainText(pdfDoc, pdfDoc.numPages) : firstPageText
  return {
    numPages: pdfDoc.numPages,
    pageWidth: vp.width,
    pageHeight: vp.height,
    firstPageText,
    lastPageText
  }
}

/**
 * 0 Token 纯本地探测 PDF 角色（严格先判双语、再判 SI、最后仅在总页数/页面尺寸/首尾全文一致时才判重复副本）
 */
export async function probePdfContentRole(
  pdfDoc: PDFDocumentProxy,
  mainBase?: MainPdfBaseline
): Promise<QuickRoleProbeResult> {
  const selfBase = await buildPdfBaseline(pdfDoc)
  const secondPageText = pdfDoc.numPages >= 2 ? await readPagePlainText(pdfDoc, 2) : ''
  const headTwoPages = `${selfBase.firstPageText}\n${secondPageText}`.trim()

  // 1. 优先识别【双语 / 中英对照】：
  // (a) 左右双栏拼版中英对照（页宽约为原文页宽的 1.75 倍以上，或明显横向宽幅拼页）
  if (mainBase && mainBase.pageWidth > 0 && selfBase.pageWidth >= mainBase.pageWidth * 1.72) {
    return { detectedRole: 'translation', baseline: selfBase }
  }
  // (b) 前两页包含显著中文字符（而原文前页基本是纯英文）
  const mainCjkCount = (mainBase?.firstPageText.match(/[\u4e00-\u9fa5]/g) || []).length
  const selfCjkCount = (headTwoPages.match(/[\u4e00-\u9fa5]/g) || []).length
  if (mainCjkCount < 20 && selfCjkCount >= 22) {
    return { detectedRole: 'translation', baseline: selfBase }
  }

  // 2. 识别【SI / 补充材料】：
  // 检查前两页完整文本（不再截断前 260 字符，防止长标题+作者单位把 Supporting Information 挤到后面）
  const siHeaderRegex =
    /\b(supporting\s+information|supplementary\s+information|supplementary\s+materials?|electronic\s+supplementary\s+(?:information|material)|supplementary\s+data|table\s+s1\b|fig(?:ure)?\.?\s*s1\b|scheme\s+s1\b|text\s+s1\b|section\s+s1\b|contents\s+of\s+supporting)\b|补充材料|支撑材料/i

  const selfHasSiMarker = siHeaderRegex.test(headTwoPages.slice(0, 6000))
  const mainHasSiMarkerAtTop = mainBase
    ? /\b(supporting\s+information|supplementary\s+information|electronic\s+supplementary)\b/i.test(
        mainBase.firstPageText.slice(0, 600)
      )
    : false

  if (selfHasSiMarker && (!mainBase || !mainHasSiMarkerAtTop || selfBase.numPages !== mainBase.numPages)) {
    return { detectedRole: 'si', baseline: selfBase }
  }

  // 3. 极严格条件才判【重复副本】：
  // 必须总页数完全一致、页面宽高比例一致、无新增中文、且首页全文长度相近 + 首尾核心文本完全一致
  if (mainBase && selfBase.numPages === mainBase.numPages) {
    const widthDiff = Math.abs(selfBase.pageWidth - mainBase.pageWidth)
    const normMainFirst = mainBase.firstPageText.replace(/\s+/g, '').toLowerCase()
    const normSelfFirst = selfBase.firstPageText.replace(/\s+/g, '').toLowerCase()
    const normMainLast = mainBase.lastPageText.replace(/\s+/g, '').toLowerCase()
    const normSelfLast = selfBase.lastPageText.replace(/\s+/g, '').toLowerCase()

    const lenRatio =
      normMainFirst.length > 0
        ? Math.min(normMainFirst.length, normSelfFirst.length) /
          Math.max(normMainFirst.length, normSelfFirst.length)
        : 0

    if (
      widthDiff < 15 &&
      normMainFirst.length > 120 &&
      lenRatio > 0.94 &&
      normMainFirst.slice(0, 400) === normSelfFirst.slice(0, 400) &&
      normMainFirst.slice(-300) === normSelfFirst.slice(-300) &&
      normMainLast.slice(-300) === normSelfLast.slice(-300)
    ) {
      return { detectedRole: 'duplicate', baseline: selfBase }
    }
  }

  return { detectedRole: 'other', baseline: selfBase }
}

export interface PdfOutlineEntry {
  id: string
  title: string
  page: number
  level: number
}

export interface ReferenceLookup {
  entries: Map<number, { text: string; page: number }>
  referencesStartPage: number | null
}

export interface FigureTableEntry {
  key: string
  label: string
  caption: string
  page: number
}

/**
 * 0 Token 本地提取正文中 Fig. 1 / Figure 3 / Table 1 / Scheme 1 / Fig. S2 的真实所在页与图注
 */
export function extractFigureTableMap(pages: DocPageText[]): Map<string, FigureTableEntry> {
  const map = new Map<string, FigureTableEntry>()
  if (!pages || pages.length === 0) return map

  const captionRe =
    /^(Fig(?:ure)?\.?|Table|Scheme)\s*(S?\d+[a-z]?)(?:\s*[.:\-–—]\s*|\s+)(.{8,240})/i

  for (const p of pages) {
    const lines = p.text.split('\n')
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim()
      if (line.length < 10) continue
      const m = line.match(captionRe)
      if (!m) continue

      const rawKind = m[1].toLowerCase()
      const kind = rawKind.startsWith('fig')
        ? 'fig'
        : rawKind.startsWith('tab')
          ? 'table'
          : 'scheme'
      const num = m[2].replace(/[a-z]$/i, '').toUpperCase()
      const key = `${kind}:${num}`
      if (map.has(key)) continue

      const nextLine = (lines[i + 1] || '').trim()
      const cap = `${m[1]} ${m[2]}. ${m[3]}${nextLine && nextLine.length < 120 ? ' ' + nextLine : ''}`
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 220)

      map.set(key, {
        key,
        label: `${kind === 'fig' ? 'Fig.' : kind === 'table' ? 'Table' : 'Scheme'} ${num}`,
        caption: cap,
        page: p.page
      })
    }
  }
  return map
}

/**
 * 快速离屏渲染指定 PDF 页的高清预览图（供 Fig./Table 悬浮看图与一键钉图，带调用方缓存）
 */
export async function renderPagePreviewDataUrl(
  pdfDoc: PDFDocumentProxy,
  pageNumber: number,
  previewScale = 1.15
): Promise<string | null> {
  try {
    const page = await pdfDoc.getPage(pageNumber)
    const vp = page.getViewport({ scale: previewScale })
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(vp.width))
    canvas.height = Math.max(1, Math.round(vp.height))
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) return null
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    await page.render({ canvasContext: ctx, viewport: vp }).promise
    return canvas.toDataURL('image/png')
  } catch {
    return null
  }
}

export interface PdfLinkItem {
  id: string
  // 归一化到页面宽高 [0..1] 的百分比矩形，缩放时自动严丝合缝
  leftPct: number
  topPct: number
  widthPct: number
  heightPct: number
  destPage?: number
  url?: string
}

/**
 * 提取单页 PDF 内置超链接标注（如蓝色的 [8–10]、Fig. 3(a)、Table 1、DOI 外链）
 */
export async function extractPageLinks(
  pdfDoc: PDFDocumentProxy,
  page: Awaited<ReturnType<PDFDocumentProxy['getPage']>>
): Promise<PdfLinkItem[]> {
  const links: PdfLinkItem[] = []
  try {
    const annots = (await page.getAnnotations({ intent: 'display' })) as Array<{
      id?: string
      subtype?: string
      rect?: number[]
      dest?: string | unknown[] | null
      url?: string
      unsafeUrl?: string
    }>
    const baseVp = page.getViewport({ scale: 1 })
    const pw = baseVp.width || 1
    const ph = baseVp.height || 1

    let idx = 0
    for (const ann of annots) {
      if (ann.subtype !== 'Link' || !Array.isArray(ann.rect) || ann.rect.length < 4) continue
      const vpRect = baseVp.convertToViewportRectangle(ann.rect)
      const x1 = Math.min(vpRect[0], vpRect[2])
      const x2 = Math.max(vpRect[0], vpRect[2])
      const y1 = Math.min(vpRect[1], vpRect[3])
      const y2 = Math.max(vpRect[1], vpRect[3])
      if (x2 - x1 < 2 || y2 - y1 < 2) continue

      let destPage: number | undefined
      if (ann.dest) {
        try {
          const resolved =
            typeof ann.dest === 'string' ? await pdfDoc.getDestination(ann.dest) : ann.dest
          if (Array.isArray(resolved) && resolved[0]) {
            const pageIdx = await pdfDoc.getPageIndex(resolved[0] as never)
            if (typeof pageIdx === 'number' && pageIdx >= 0) {
              destPage = pageIdx + 1
            }
          }
        } catch {
          // ignore unresolvable destination
        }
      }

      const url = ann.url || ann.unsafeUrl
      if (destPage === undefined && !url) continue

      links.push({
        id: ann.id || `lnk-${idx++}`,
        leftPct: (x1 / pw) * 100,
        topPct: (y1 / ph) * 100,
        widthPct: ((x2 - x1) / pw) * 100,
        heightPct: ((y2 - y1) / ph) * 100,
        destPage,
        url
      })
    }
  } catch {
    // ignore annotation errors
  }
  return links
}

/**
 * 提取 PDF 章节目录大纲：优先读取 PDF 内置书签；若无书签则 0 Token 本地启发式提取标准论文小节标题
 */
export async function extractPdfOutline(
  pdfDoc: PDFDocumentProxy,
  pages?: DocPageText[]
): Promise<PdfOutlineEntry[]> {
  const results: PdfOutlineEntry[] = []

  try {
    const rawOutline = await pdfDoc.getOutline()
    if (Array.isArray(rawOutline) && rawOutline.length > 0) {
      let seq = 0
      const walk = async (
        items: Array<{ title: string; dest?: string | unknown[] | null; items?: unknown[] }>,
        level: number
      ) => {
        for (const item of items) {
          if (results.length >= 120) return
          let pageNum = 1
          try {
            let dest = item.dest
            if (typeof dest === 'string') {
              dest = await pdfDoc.getDestination(dest)
            }
            if (Array.isArray(dest) && dest[0]) {
              const idx = await pdfDoc.getPageIndex(dest[0] as never)
              if (typeof idx === 'number' && idx >= 0) {
                pageNum = idx + 1
              }
            }
          } catch {
            // fallback page 1
          }
          const cleanTitle = normalizePdfLigatures(item.title || '').replace(/\s+/g, ' ').trim()
          if (cleanTitle) {
            results.push({
              id: `ol-${seq++}`,
              title: cleanTitle,
              page: pageNum,
              level: Math.min(level, 2)
            })
          }
          if (Array.isArray(item.items) && item.items.length > 0 && level < 2) {
            await walk(
              item.items as Array<{
                title: string
                dest?: string | unknown[] | null
                items?: unknown[]
              }>,
              level + 1
            )
          }
        }
      }
      await walk(
        rawOutline as Array<{
          title: string
          dest?: string | unknown[] | null
          items?: unknown[]
        }>,
        0
      )
    }
  } catch {
    // ignore outline parse errors
  }

  if (results.length >= 2 || !pages || pages.length === 0) {
    return results
  }

  // 无内置书签时的 0 Token 启发式章节标题识别（覆盖英文 SCI 主文、SI 与中文论文）
  const fallback: PdfOutlineEntry[] = []
  const seenKey = new Set<string>()
  const sectionPattern =
    /^(?:(\d+(?:\.\d+)?)\s*\.?\s+([A-Z][A-Za-z0-9\s,\-–:/()]{2,65})|(Abstract|Graphical\s+abstract|Introduction|Experimental(?:\s+section|\s+details|\s+procedures?)?|Materials?\s+and\s+methods?|Methodology|Results(?:\s+and\s+discussion)?|Discussion|Conclusions?|Summary|Acknowledgements?|Conflicts?\s+of\s+interest|Data\s+availability|References|Supporting\s+Information|Supplementary\s+(?:Information|Materials?)|Table\s+S\d+\b[^\n]{0,45}|Fig(?:ure)?\.?\s*S\d+\b[^\n]{0,45}|Text\s+S\d+\b[^\n]{0,45}|Section\s+S\d+\b[^\n]{0,45}|摘\s*要|引\s*言|实验部分|材料与方法|结果与讨论|结\s*论|致\s*谢|参考文献))$/i

  let fSeq = 0
  for (const p of pages) {
    const lines = p.text.split('\n')
    for (const rawLine of lines) {
      const line = rawLine.trim()
      if (line.length < 3 || line.length > 82) continue
      if (/[;。?!]$/.test(line)) continue
      const m = line.match(sectionPattern)
      if (!m) continue
      const numPrefix = m[1] || ''
      const level = numPrefix.includes('.') ? 1 : 0
      const dedupKey = `${p.page}:${line.toLowerCase()}`
      if (seenKey.has(dedupKey)) continue
      seenKey.add(dedupKey)
      fallback.push({
        id: `fol-${fSeq++}`,
        title: line,
        page: p.page,
        level
      })
      if (fallback.length >= 80) return fallback
    }
  }

  return fallback
}

/**
 * 0 Token 本地解析文末 References 参考文献列表，支持正文内 [41] / [12, 15] 悬浮预览
 */
export function extractReferencesMap(pages: DocPageText[]): ReferenceLookup {
  const entries = new Map<number, { text: string; page: number }>()
  if (!pages || pages.length === 0) {
    return { entries, referencesStartPage: null }
  }

  // 定位 References 起始页（通常在论文后半段）
  let refStartIdx = -1
  for (let i = Math.floor(pages.length * 0.35); i < pages.length; i++) {
    if (/(?:^|\n)\s*(?:References|REFERENCES|Bibliography|参考文献)\s*(?:\n|$)/.test(pages[i].text)) {
      refStartIdx = i
      break
    }
  }
  if (refStartIdx === -1) {
    // 兜底：检查最后 4 页是否含 [1] ... [2] ...
    refStartIdx = Math.max(0, pages.length - 4)
  }

  const referencesStartPage = pages[refStartIdx]?.page ?? null
  let currentNum: number | null = null
  let currentPage = referencesStartPage || 1
  let currentBuf: string[] = []

  const flush = () => {
    if (currentNum !== null && currentBuf.length > 0) {
      const cleaned = currentBuf.join(' ').replace(/\s+/g, ' ').trim()
      if (cleaned.length >= 15 && !entries.has(currentNum)) {
        entries.set(currentNum, {
          text: cleaned.slice(0, 480),
          page: currentPage
        })
      }
    }
    currentNum = null
    currentBuf = []
  }

  for (let i = refStartIdx; i < pages.length; i++) {
    const p = pages[i]
    let text = p.text
    if (i === refStartIdx) {
      const headerMatch = text.match(/(?:^|\n)\s*(?:References|REFERENCES|Bibliography|参考文献)\s*(?:\n|$)/)
      if (headerMatch && headerMatch.index !== undefined) {
        text = text.slice(headerMatch.index + headerMatch[0].length)
      }
    }

    const lines = text.split('\n')
    for (const rawLine of lines) {
      const line = rawLine.trim()
      if (!line) continue
      // 匹配行首编号：[12] Author... / (12) Author... / 12. Author... / 单独一行的 [12]
      const startMatch = line.match(/^(?:\[(\d{1,3})\]|\((\d{1,3})\)|(\d{1,3})\.)(?:\s+(.*))?$/)
      if (startMatch) {
        const num = parseInt(startMatch[1] || startMatch[2] || startMatch[3], 10)
        const rest = (startMatch[4] || '').trim()
        // 避免误把年份（如 2024.）或无关页码当参考文献编号
        if (num >= 1 && num <= 400 && (currentNum === null || num <= currentNum + 15)) {
          flush()
          currentNum = num
          currentPage = p.page
          currentBuf = rest ? [rest] : []
          continue
        }
      }
      if (currentNum !== null) {
        // 避免跨页页眉/页脚拼入过长
        if (currentBuf.join(' ').length < 520) {
          currentBuf.push(line)
        }
      }
    }
  }
  flush()

  return { entries, referencesStartPage }
}

export async function extractPdfPagesText(
  pdfDoc: PDFDocumentProxy,
  docId: string,
  docLabel: string,
  role: AttachmentRole
): Promise<DocPageText[]> {
  const numPages = pdfDoc.numPages
  const pages: DocPageText[] = []

  for (let pageNum = 1; pageNum <= numPages; pageNum++) {
    try {
      const page = await pdfDoc.getPage(pageNum)
      const content = await page.getTextContent()
      const parts: string[] = []
      let lastY: number | null = null

      for (const item of content.items) {
        if (!('str' in item)) continue
        const str = item.str
        const y = Array.isArray(item.transform) ? Number(item.transform[5]) : null
        if (lastY !== null && y !== null && Math.abs(y - lastY) > 4) {
          parts.push('\n')
        } else if (parts.length > 0 && !parts[parts.length - 1].endsWith('\n') && str) {
          parts.push(' ')
        }
        if (str) parts.push(str)
        if (y !== null) lastY = y
      }

      const rawPageText = normalizePdfLigatures(parts.join(''))
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim()

      pages.push({
        docId,
        docLabel,
        role,
        page: pageNum,
        text: rawPageText
      })
    } catch {
      pages.push({
        docId,
        docLabel,
        role,
        page: pageNum,
        text: ''
      })
    }
  }

  return pages
}
