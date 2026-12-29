import fs from 'fs'
import path from 'path'
import { LineCapStyle, PDFArray, PDFDocument, PDFHexString, PDFName, rgb } from 'pdf-lib'
import { HighlightColor, PdfDocAnnotations } from '../shared/types'

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace(/^#/, '').trim()
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16) / 255
    const g = parseInt(clean.slice(2, 4), 16) / 255
    const b = parseInt(clean.slice(4, 6), 16) / 255
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return { r, g, b }
    }
  }
  return { r: 0.94, g: 0.27, b: 0.27 }
}

function highlightColorToRgb(color: HighlightColor): { r: number; g: number; b: number } {
  switch (color) {
    case 'green':
      return { r: 0.53, g: 0.94, b: 0.67 }
    case 'blue':
      return { r: 0.58, g: 0.77, b: 0.99 }
    case 'pink':
      return { r: 0.98, g: 0.66, b: 0.83 }
    case 'yellow':
    default:
      return { r: 0.99, g: 0.88, b: 0.28 }
  }
}

export function buildSiblingAnnotatedPath(sourcePdfPath: string): string {
  const dir = path.dirname(sourcePdfPath)
  const ext = path.extname(sourcePdfPath) || '.pdf'
  const base = path.basename(sourcePdfPath, ext)
  if (base.endsWith('-批注')) {
    return sourcePdfPath
  }
  return path.join(dir, `${base}-批注.pdf`)
}

export interface PdfExportFilter {
  highlights?: boolean
  strokes?: boolean
  notes?: boolean
}

/**
 * 将所选的荧光笔高亮、矢量画笔笔迹、页面便签文字笔记写入标准 PDF 文件（支持另存或原子覆盖原文件，绝不触碰 zotero.sqlite）
 */
export async function exportAnnotatedPdf(
  sourcePdfPath: string,
  targetPdfPath: string,
  annotations: PdfDocAnnotations,
  filter?: PdfExportFilter
): Promise<string> {
  if (!sourcePdfPath || !fs.existsSync(sourcePdfPath)) {
    throw new Error(`找不到源 PDF 文件：${sourcePdfPath}`)
  }

  const includeHighlights = filter?.highlights !== false
  const includeStrokes = filter?.strokes !== false
  const includeNotes = filter?.notes !== false

  const bytes = await fs.promises.readFile(sourcePdfPath)
  const pdfDoc = await PDFDocument.load(bytes, { ignoreEncryption: true })
  const pages = pdfDoc.getPages()
  const numPages = pages.length

  // 1. 写入荧光笔高亮（半透明矢量矩形，任意 PDF 阅读器通用可见）
  if (includeHighlights) {
    for (const hl of annotations.highlights || []) {
      if (hl.page < 1 || hl.page > numPages) continue
      const page = pages[hl.page - 1]
      const { width, height } = page.getSize()
      const c = highlightColorToRgb(hl.color)
      for (const r of hl.rects || []) {
        const x = (r.leftPct / 100) * width
        const w = (r.widthPct / 100) * width
        const h = (r.heightPct / 100) * height
        const y = height - ((r.topPct + r.heightPct) / 100) * height
        if (w <= 0.5 || h <= 0.5) continue
        page.drawRectangle({
          x,
          y,
          width: w,
          height: h,
          color: rgb(c.r, c.g, c.b),
          opacity: 0.34,
          borderWidth: 0
        })
      }
    }
  }

  // 2. 写入自由画笔笔迹（矢量线段，任意缩放不模糊）
  if (includeStrokes) {
    for (const st of annotations.strokes || []) {
      if (st.page < 1 || st.page > numPages) continue
      if (!st.points || st.points.length < 2) continue
      const page = pages[st.page - 1]
      const { width, height } = page.getSize()
      const c = hexToRgb(st.color)
      const thickness = Math.max(0.8, (st.width || 2.5) * 0.72)

      for (let i = 0; i < st.points.length - 1; i++) {
        const p1 = st.points[i]
        const p2 = st.points[i + 1]
        page.drawLine({
          start: {
            x: (p1.xPct / 100) * width,
            y: height - (p1.yPct / 100) * height
          },
          end: {
            x: (p2.xPct / 100) * width,
            y: height - (p2.yPct / 100) * height
          },
          thickness,
          color: rgb(c.r, c.g, c.b),
          opacity: 0.92,
          lineCap: LineCapStyle.Round
        })
      }
    }
  }

  // 3. 写入页面文字笔记（标准 PDF /Text 便签注释 + UTF-16BE 中文编码，Zotero/Adobe/Edge 均可直接查看中文）
  if (includeNotes) {
    for (const nt of annotations.notes || []) {
      const content = (nt.text || '').trim()
      if (!content) continue
      if (nt.page < 1 || nt.page > numPages) continue
      const page = pages[nt.page - 1]
      const { width, height } = page.getSize()
      const x = Math.max(8, Math.min(width - 26, (nt.xPct / 100) * width))
      const yTop = Math.max(26, Math.min(height - 8, height - (nt.yPct / 100) * height))

      const annotDict = pdfDoc.context.obj({
        Type: PDFName.of('Annot'),
        Subtype: PDFName.of('Text'),
        Rect: [x, yTop - 20, x + 20, yTop],
        Contents: PDFHexString.fromText(content),
        T: PDFHexString.fromText('文献阅读器笔记'),
        Name: PDFName.of('Comment'),
        C: [0.98, 0.8, 0.08],
        F: 4
      })
      const annotRef = pdfDoc.context.register(annotDict)

      let annots = page.node.lookup(PDFName.of('Annots'))
      if (annots instanceof PDFArray) {
        annots.push(annotRef)
      } else {
        const arr = pdfDoc.context.obj([annotRef])
        page.node.set(PDFName.of('Annots'), arr)
      }
    }
  }

  const outBytes = await pdfDoc.save()
  fs.mkdirSync(path.dirname(targetPdfPath), { recursive: true })

  // 若目标路径与原路径相同（覆盖原 PDF），先写临时文件再原子替换，避免意外中断损坏原文件
  const isOverwrite =
    path.resolve(targetPdfPath).toLowerCase() === path.resolve(sourcePdfPath).toLowerCase()
  if (isOverwrite) {
    const tmpPath = `${targetPdfPath}.tmp-${Date.now()}`
    await fs.promises.writeFile(tmpPath, outBytes)
    await fs.promises.rename(tmpPath, targetPdfPath)
  } else {
    await fs.promises.writeFile(targetPdfPath, outBytes)
  }
  return targetPdfPath
}
