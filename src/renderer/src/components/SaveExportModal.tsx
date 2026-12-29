import React, { useEffect, useState } from 'react'
import { X, Save, FileDown, FileText, Highlighter, Sparkles, Share2 } from 'lucide-react'
import { SaveBundleOptions } from '@shared/types'

type ExportModalMode = 'save' | 'saveAs' | 'share'

interface SaveExportModalProps {
  open: boolean
  mode: ExportModalMode
  paperTitle: string
  highlightCount: number
  strokeCount: number
  noteCount: number
  docNoteChars: number
  qaRounds: number
  saving: boolean
  onClose: () => void
  onConfirm: (mode: ExportModalMode, options: SaveBundleOptions) => void
}

export const SaveExportModal: React.FC<SaveExportModalProps> = ({
  open,
  mode,
  paperTitle,
  highlightCount,
  strokeCount,
  noteCount,
  docNoteChars,
  qaRounds,
  saving,
  onClose,
  onConfirm
}) => {
  const [selectedMode, setSelectedMode] = useState<ExportModalMode>(mode)
  const [includeAnnotatedPdf, setIncludeAnnotatedPdf] = useState(true)
  const [overwriteOriginalPdf, setOverwriteOriginalPdf] = useState(false)
  const [pdfIncludeStrokes, setPdfIncludeStrokes] = useState(true)
  const [pdfIncludeNotes, setPdfIncludeNotes] = useState(true)
  const [pdfIncludeHighlights, setPdfIncludeHighlights] = useState(true)
  const [includeNotesMd, setIncludeNotesMd] = useState(false)
  const [includeQaMd, setIncludeQaMd] = useState(false)

  useEffect(() => {
    if (!open) return
    setSelectedMode(mode)
    setOverwriteOriginalPdf(false)
    setPdfIncludeStrokes(true)
    setPdfIncludeNotes(true)
    setPdfIncludeHighlights(true)
    const hasVisualAnnot = highlightCount > 0 || strokeCount > 0 || noteCount > 0
    const hasNotesText = highlightCount > 0 || noteCount > 0 || docNoteChars > 0
    const hasQa = qaRounds > 0

    // 智能默认勾选：有内容的部分自动勾上；若当前全空则默认勾选批注版 PDF
    setIncludeAnnotatedPdf(hasVisualAnnot || (!hasNotesText && !hasQa))
    setIncludeNotesMd(hasNotesText)
    setIncludeQaMd(hasQa)
  }, [open, mode, highlightCount, strokeCount, noteCount, docNoteChars, qaRounds])

  if (!open) return null

  const anySelected = includeAnnotatedPdf || includeNotesMd || includeQaMd

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card save-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>
            {selectedMode === 'save'
              ? '保存到原条目目录'
              : selectedMode === 'share'
                ? '打包单篇精读分享包 (.zip)'
                : '另存为到指定位置'}
          </h3>
          <button className="icon-btn" onClick={onClose}>
            <X size={17} />
          </button>
        </div>

        <div className="modal-body">
          <div className="save-mode-switch">
            <button
              type="button"
              className={`save-mode-tab ${selectedMode === 'save' ? 'active' : ''}`}
              onClick={() => setSelectedMode('save')}
            >
              <Save size={13} />
              <span>保存到原目录</span>
            </button>
            <button
              type="button"
              className={`save-mode-tab ${selectedMode === 'saveAs' ? 'active' : ''}`}
              onClick={() => setSelectedMode('saveAs')}
            >
              <FileDown size={13} />
              <span>另存为</span>
            </button>
            <button
              type="button"
              className={`save-mode-tab ${selectedMode === 'share' ? 'active' : ''}`}
              onClick={() => setSelectedMode('share')}
            >
              <Share2 size={13} />
              <span>分享 (打包 ZIP)</span>
            </button>
          </div>

          <div className="save-target-hint">
            当前文献：<strong>{paperTitle || '未命名文献'}</strong>（绝不改动 Zotero 数据库）
          </div>

          <div className="save-parts-list">
            <div className={`save-part-card ${includeAnnotatedPdf ? 'checked' : ''}`}>
              <input
                type="checkbox"
                checked={includeAnnotatedPdf}
                onChange={(e) => setIncludeAnnotatedPdf(e.target.checked)}
              />
              <div className="save-part-body">
                <label
                  className="save-part-title"
                  onClick={() => setIncludeAnnotatedPdf((v) => !v)}
                  style={{ cursor: 'pointer' }}
                >
                  <FileText size={14} className="accent-icon" />
                  <span>
                    1. 原文批注版 PDF（
                    {selectedMode === 'save' && overwriteOriginalPdf
                      ? '覆盖原 PDF'
                      : '原名-批注.pdf'}
                    ）
                  </span>
                </label>
                <div className="save-part-desc">
                  自由勾选要写入 PDF 的批注图层（整篇笔记不写入 PDF 页面，请勾选下方第 2 项导出）：
                </div>

                {includeAnnotatedPdf && (
                  <div className="save-sub-options">
                    <div className="save-layer-checks">
                      <label className="save-sub-chip">
                        <input
                          type="checkbox"
                          checked={pdfIncludeStrokes}
                          onChange={(e) => setPdfIncludeStrokes(e.target.checked)}
                        />
                        <span>画笔（{strokeCount}）</span>
                      </label>
                      <label className="save-sub-chip">
                        <input
                          type="checkbox"
                          checked={pdfIncludeNotes}
                          onChange={(e) => setPdfIncludeNotes(e.target.checked)}
                        />
                        <span>页内便签（{noteCount}）</span>
                      </label>
                      <label className="save-sub-chip">
                        <input
                          type="checkbox"
                          checked={pdfIncludeHighlights}
                          onChange={(e) => setPdfIncludeHighlights(e.target.checked)}
                        />
                        <span>荧光笔（{highlightCount}）</span>
                      </label>
                    </div>

                    {selectedMode === 'save' && (
                      <label
                        className={`save-overwrite-row ${overwriteOriginalPdf ? 'warn' : ''}`}
                      >
                        <input
                          type="checkbox"
                          checked={overwriteOriginalPdf}
                          onChange={(e) => setOverwriteOriginalPdf(e.target.checked)}
                        />
                        <span>
                          覆盖原 PDF 文件（默认不覆盖，另存为「原名-批注.pdf」；勾选后直接写入原文件）
                        </span>
                      </label>
                    )}
                  </div>
                )}
              </div>
            </div>

            <label className={`save-part-card ${includeNotesMd ? 'checked' : ''}`}>
              <input
                type="checkbox"
                checked={includeNotesMd}
                onChange={(e) => setIncludeNotesMd(e.target.checked)}
              />
              <div className="save-part-body">
                <div className="save-part-title">
                  <Highlighter size={14} className="accent-icon" />
                  <span>2. 文献笔记与摘录（原名-笔记.md）</span>
                </div>
                <div className="save-part-desc">
                  导出整篇笔记（{docNoteChars > 0 ? `${docNoteChars} 字` : '空'}）、页内便签（
                  {noteCount} 条）与荧光笔摘录（{highlightCount} 条），方便导入 Obsidian。
                </div>
              </div>
            </label>

            <label className={`save-part-card ${includeQaMd ? 'checked' : ''}`}>
              <input
                type="checkbox"
                checked={includeQaMd}
                onChange={(e) => setIncludeQaMd(e.target.checked)}
              />
              <div className="save-part-body">
                <div className="save-part-title">
                  <Sparkles size={14} className="accent-icon" />
                  <span>3. AI 问答精读纪要（原名-AI问答.md）</span>
                </div>
                <div className="save-part-desc">
                  导出右侧全部引用提问与 AI 原文+SI 溯源回答（当前共 {qaRounds} 轮对话）。
                </div>
              </div>
            </label>
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="secondary-btn" onClick={onClose} disabled={saving}>
            取消
          </button>
          <button
            type="button"
            className="primary-save-btn"
            disabled={!anySelected || saving}
            onClick={() =>
              onConfirm(selectedMode, {
                includeAnnotatedPdf,
                overwriteOriginalPdf: selectedMode === 'save' ? overwriteOriginalPdf : false,
                pdfIncludeStrokes,
                pdfIncludeNotes,
                pdfIncludeHighlights,
                includeNotesMd,
                includeQaMd
              })
            }
          >
            {saving
              ? selectedMode === 'share'
                ? '正在打包 ZIP...'
                : '正在保存...'
              : selectedMode === 'save'
                ? overwriteOriginalPdf && includeAnnotatedPdf
                  ? '确认覆盖并保存'
                  : '保存到同目录'
                : selectedMode === 'share'
                  ? '打包分享 ZIP 并定位文件'
                  : '选择位置并保存'}
          </button>
        </div>
      </div>
    </div>
  )
}
