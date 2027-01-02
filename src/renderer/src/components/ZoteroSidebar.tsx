import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Folder,
  FolderOpen,
  Search,
  RefreshCw,
  FileUp,
  BookOpen,
  Clock,
  AlertCircle,
  ChevronRight,
  ChevronDown,
  X,
  ChevronsUpDown,
  PanelLeftClose,
  Columns3,
  Check,
  Lock,
  Unlock,
  Filter
} from 'lucide-react'
import {
  PaperDoc,
  ZoteroCollection,
  ZoteroLibrarySnapshot,
  ZoteroPaperItem
} from '@shared/types'

type DocRoleFilter = 'all' | 'main' | 'translation' | 'extra'
const NO_JOURNAL_FILTER = '__no_journal__'

function getIfTierClass(ifVal: number): string {
  if (ifVal >= 15) return 'tier-top'
  if (ifVal >= 8) return 'tier-high'
  return 'tier-mid'
}

export interface RecentPaperEntry {
  key: string
  title: string
  zoteroItemId: number | null
  docs: PaperDoc[]
  activeDocId: string | null
  openedAt: number
}

interface ZoteroSidebarProps {
  width?: number
  library: ZoteroLibrarySnapshot | null
  loading: boolean
  selectedItemId: number | null
  activeDocId: string | null
  recentPapers?: RecentPaperEntry[]
  onSelectRecentPaper?: (entry: RecentPaperEntry) => void
  onRemoveRecentPaper?: (key: string) => void
  onClearRecentPapers?: () => void
  onRefresh: () => void
  onSelectPaper: (item: ZoteroPaperItem, preferredDocId?: string) => void
  onOpenLocalPdf: () => void
  onComparePapers?: (items: ZoteroPaperItem[]) => void
  onEnterMultiPaper?: () => void
  onClearMultiPaperContext?: () => void
  onMultiSelectionCountChange?: (count: number) => void
  onExitMultiPaper?: () => void
  adjustMultiTrigger?: number
  comparingPapers?: boolean
  activeMultiPaperIds?: number[]
  onCollapse?: () => void
}

function highlightText(text: string, keyword: string): React.ReactNode {
  const kw = keyword.trim()
  if (!kw) return text
  const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const parts = text.split(new RegExp(`(${escaped})`, 'gi'))
  return parts.map((part, idx) =>
    part.toLowerCase() === kw.toLowerCase() ? (
      <mark key={idx} className="search-mark">
        {part}
      </mark>
    ) : (
      part
    )
  )
}

export const ZoteroSidebar: React.FC<ZoteroSidebarProps> = ({
  width,
  library,
  loading,
  selectedItemId,
  activeDocId,
  recentPapers = [],
  onSelectRecentPaper,
  onRemoveRecentPaper,
  onClearRecentPapers,
  onRefresh,
  onSelectPaper,
  onOpenLocalPdf,
  onComparePapers,
  onEnterMultiPaper,
  onClearMultiPaperContext,
  onMultiSelectionCountChange,
  onExitMultiPaper,
  adjustMultiTrigger = 0,
  comparingPapers = false,
  activeMultiPaperIds,
  onCollapse
}) => {
  const [selectedCollectionId, setSelectedCollectionId] = useState<number | 'all' | 'recent'>('all')
  const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set())
  const [searchQuery, setSearchQuery] = useState('')
  const [searchGlobal, setSearchGlobal] = useState(false)
  const [roleFilter, setRoleFilter] = useState<DocRoleFilter>('all')
  const [filterOpen, setFilterOpen] = useState(false)
  const [journalFilter, setJournalFilter] = useState('')
  const [minIfInput, setMinIfInput] = useState('')
  const [maxIfInput, setMaxIfInput] = useState('')
  const [onlyNoIf, setOnlyNoIf] = useState(false)
  const [treeHeight, setTreeHeight] = useState(195)
  const [compareMode, setCompareMode] = useState(false)
  const [compareIds, setCompareIds] = useState<number[]>([])
  const [confirmExitMulti, setConfirmExitMulti] = useState(false)
  const confirmExitTimerRef = useRef<number | null>(null)
  const searchInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    return () => {
      if (confirmExitTimerRef.current) window.clearTimeout(confirmExitTimerRef.current)
    }
  }, [])

  // 从右侧多篇栏点击「调整多篇」时，自动进入勾选态并保留当前已选文献
  useEffect(() => {
    if (adjustMultiTrigger > 0) {
      setCompareMode(true)
      setCompareIds(
        activeMultiPaperIds && activeMultiPaperIds.length > 0 ? [...activeMultiPaperIds] : []
      )
    }
  }, [adjustMultiTrigger])

  const toggleCompareItem = (itemId: number) => {
    setCompareIds((prev) => {
      let next: number[]
      if (prev.includes(itemId)) {
        next = prev.filter((id) => id !== itemId)
      } else {
        if (prev.length >= 10) return prev
        next = [...prev, itemId]
      }
      // 勾选满 2 篇立即自动同步进右下角多篇问答，无需再点确认按钮；减到不足 2 篇清空上下文但保持在多篇问答态
      onMultiSelectionCountChange?.(next.length)
      if (library && onComparePapers) {
        const selectedItems = next
          .map((id) => library.items.find((it) => it.itemId === id))
          .filter((it): it is ZoteroPaperItem => Boolean(it))
        if (selectedItems.length >= 2) {
          onComparePapers(selectedItems)
        } else if (activeMultiPaperIds && activeMultiPaperIds.length > 0) {
          onClearMultiPaperContext?.()
        }
      }
      return next
    })
  }

  // Ctrl+Shift+F 快捷聚焦左侧文献搜索框（把 Ctrl+F 让给中间 PDF 正文内搜索）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        searchInputRef.current?.focus()
        searchInputRef.current?.select()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  // 构建父子关系、子孙集合、以及每个分类（含子文件夹去重后）的文献总数
  const { childrenByParent, parentHasKids, collectionDescendants, totalCountByCol } =
    useMemo(() => {
      const kidsMap = new Map<number | null, ZoteroCollection[]>()
      const hasKids = new Set<number>()
      const descMap = new Map<number, Set<number>>()
      const counts = new Map<number, number>()

      if (!library) {
        return {
          childrenByParent: kidsMap,
          parentHasKids: hasKids,
          collectionDescendants: descMap,
          totalCountByCol: counts
        }
      }

      const validIds = new Set(library.collections.map((c) => c.id))
      for (const col of library.collections) {
        const pid = col.parentId !== null && validIds.has(col.parentId) ? col.parentId : null
        const arr = kidsMap.get(pid) || []
        arr.push(col)
        kidsMap.set(pid, arr)
        if (pid !== null) hasKids.add(pid)
      }

      const collectDesc = (id: number, acc: Set<number>) => {
        acc.add(id)
        for (const child of kidsMap.get(id) || []) {
          collectDesc(child.id, acc)
        }
      }

      for (const col of library.collections) {
        const set = new Set<number>()
        collectDesc(col.id, set)
        descMap.set(col.id, set)

        // 统计属于该分类或其任意子分类的去重文献数
        let cnt = 0
        for (const item of library.items) {
          if (item.collectionIds.some((cid) => set.has(cid))) {
            cnt += 1
          }
        }
        counts.set(col.id, cnt)
      }

      return {
        childrenByParent: kidsMap,
        parentHasKids: hasKids,
        collectionDescendants: descMap,
        totalCountByCol: counts
      }
    }, [library])

  // 根据折叠状态生成当前可见的分类树行
  const visibleCollections = useMemo(() => {
    const out: Array<{ col: ZoteroCollection; depth: number; hasChildren: boolean }> = []
    const walk = (pid: number | null, depth: number) => {
      const list = childrenByParent.get(pid) || []
      for (const col of list) {
        const hasChildren = parentHasKids.has(col.id)
        out.push({ col, depth, hasChildren })
        if (hasChildren && expandedIds.has(col.id)) {
          walk(col.id, depth + 1)
        }
      }
    }
    walk(null, 0)
    return out
  }, [childrenByParent, parentHasKids, expandedIds])

  const toggleExpand = (colId: number, e?: React.MouseEvent) => {
    e?.stopPropagation()
    setExpandedIds((prev) => {
      const next = new Set(prev)
      if (next.has(colId)) next.delete(colId)
      else next.add(colId)
      return next
    })
  }

  const toggleExpandAll = () => {
    if (expandedIds.size > 0) {
      setExpandedIds(new Set())
    } else {
      setExpandedIds(new Set(parentHasKids))
    }
  }

  // 仅统计当前选中分类文件夹（含子文件夹）内的期刊与篇数
  const currentCollectionItems = useMemo(() => {
    if (!library) return []
    const useAllCols =
      selectedCollectionId === 'all' ||
      selectedCollectionId === 'recent' ||
      (searchQuery.trim().length > 0 && searchGlobal)
    const allowedCols =
      useAllCols || typeof selectedCollectionId !== 'number'
        ? null
        : collectionDescendants.get(selectedCollectionId)
    if (!allowedCols) return library.items
    return library.items.filter((item) => item.collectionIds.some((cid) => allowedCols.has(cid)))
  }, [library, selectedCollectionId, searchQuery, searchGlobal, collectionDescendants])

  const { availableJournals, noJournalCount, noIfCount } = useMemo(() => {
    const counts = new Map<string, number>()
    let noPub = 0
    let noIf = 0
    for (const it of currentCollectionItems) {
      const pub = (it.publication || '').trim()
      if (!pub) noPub += 1
      else counts.set(pub, (counts.get(pub) || 0) + 1)
      if (typeof it.impactFactor !== 'number') noIf += 1
    }
    const list = Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    return { availableJournals: list, noJournalCount: noPub, noIfCount: noIf }
  }, [currentCollectionItems])

  // 切换分类文件夹后，若之前选中的期刊不在当前文件夹内则自动清空，避免筛出 0 篇
  useEffect(() => {
    if (
      journalFilter &&
      journalFilter !== NO_JOURNAL_FILTER &&
      !availableJournals.some((j) => j.name === journalFilter)
    ) {
      setJournalFilter('')
    }
  }, [availableJournals, journalFilter])

  const parsedMinIf = useMemo(() => {
    const v = parseFloat(minIfInput.trim())
    return Number.isFinite(v) ? v : null
  }, [minIfInput])

  const parsedMaxIf = useMemo(() => {
    const v = parseFloat(maxIfInput.trim())
    return Number.isFinite(v) ? v : null
  }, [maxIfInput])

  const hasActiveJournalOrIfFilter = Boolean(
    journalFilter || onlyNoIf || parsedMinIf !== null || parsedMaxIf !== null
  )

  const matchesQueryAndRole = (item: ZoteroPaperItem, tokens: string[], rf: DocRoleFilter) => {
    if (rf === 'main' && !item.docs.some((d) => d.role === 'main')) return false
    if (rf === 'translation' && !item.docs.some((d) => d.role === 'translation')) return false
    if (rf === 'extra' && !item.docs.some((d) => d.role === 'si' || d.role === 'other')) {
      return false
    }
    if (journalFilter === NO_JOURNAL_FILTER) {
      if ((item.publication || '').trim()) return false
    } else if (journalFilter && (item.publication || '').trim() !== journalFilter) {
      return false
    }
    if (onlyNoIf) {
      if (typeof item.impactFactor === 'number') return false
    } else {
      if (parsedMinIf !== null) {
        if (typeof item.impactFactor !== 'number' || item.impactFactor < parsedMinIf) return false
      }
      if (parsedMaxIf !== null) {
        if (typeof item.impactFactor !== 'number' || item.impactFactor > parsedMaxIf) return false
      }
    }
    if (tokens.length === 0) return true
    const hay = `${item.title} ${item.creators} ${item.year} ${item.tags.join(' ')}`.toLowerCase()
    return tokens.every((t) => hay.includes(t))
  }

  const queryTokens = useMemo(
    () =>
      searchQuery
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean),
    [searchQuery]
  )

  // 当前分类范围（过滤标签前）的基础集合，用于计算各标签计数
  const scopedBaseItems = useMemo(() => {
    if (!library) return []
    const useAllCols =
      selectedCollectionId === 'all' ||
      selectedCollectionId === 'recent' ||
      (queryTokens.length > 0 && searchGlobal)
    const allowedCols =
      useAllCols || typeof selectedCollectionId !== 'number'
        ? null
        : collectionDescendants.get(selectedCollectionId)

    return library.items.filter((item) => {
      if (allowedCols && !item.collectionIds.some((cid) => allowedCols.has(cid))) {
        return false
      }
      return matchesQueryAndRole(item, queryTokens, 'all')
    })
  }, [
    library,
    selectedCollectionId,
    searchGlobal,
    queryTokens,
    collectionDescendants,
    journalFilter,
    onlyNoIf,
    parsedMinIf,
    parsedMaxIf
  ])

  // 当在子分类搜索时，同步计算全库命中数方便一键切换
  const globalSearchHitCount = useMemo(() => {
    if (!library || queryTokens.length === 0 || selectedCollectionId === 'all') return 0
    return library.items.filter((item) => matchesQueryAndRole(item, queryTokens, roleFilter))
      .length
  }, [
    library,
    queryTokens,
    selectedCollectionId,
    roleFilter,
    journalFilter,
    onlyNoIf,
    parsedMinIf,
    parsedMaxIf
  ])

  const roleCounts = useMemo(() => {
    return {
      all: scopedBaseItems.length,
      main: scopedBaseItems.filter((i) => i.docs.some((d) => d.role === 'main')).length,
      translation: scopedBaseItems.filter((i) => i.docs.some((d) => d.role === 'translation'))
        .length,
      extra: scopedBaseItems.filter((i) =>
        i.docs.some((d) => d.role === 'si' || d.role === 'other')
      ).length
    }
  }, [scopedBaseItems])

  const filteredItems = useMemo(() => {
    if (roleFilter === 'all') return scopedBaseItems
    return scopedBaseItems.filter((item) => matchesQueryAndRole(item, [], roleFilter))
  }, [scopedBaseItems, roleFilter, journalFilter, onlyNoIf, parsedMinIf, parsedMaxIf])

  // 拖拽调整分类树区域高度
  const handleTreeResize = (e: React.MouseEvent) => {
    e.preventDefault()
    const startY = e.clientY
    const startH = treeHeight
    const onMove = (ev: MouseEvent) => {
      setTreeHeight(Math.max(96, Math.min(440, startH + (ev.clientY - startY))))
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  // 点击文献卡片时，如果当前正处于「双语」或「SI/附件」筛选标签下，优先直接打开对应类型的文档
  const pickDefaultDocForFilter = (item: ZoteroPaperItem): string | undefined => {
    if (roleFilter === 'translation') {
      return item.docs.find((d) => d.role === 'translation')?.id
    }
    if (roleFilter === 'extra') {
      return item.docs.find((d) => d.role === 'si' || d.role === 'other')?.id
    }
    return item.docs.find((d) => d.role === 'main')?.id || item.docs[0]?.id
  }

  const firstHighlightKeyword = queryTokens[0] || ''

  return (
    <aside className="zotero-sidebar" style={width ? { width } : undefined}>
      <div className="sidebar-header">
        <span className="sidebar-header-title">文献库</span>
        <div className="sidebar-header-actions">
          {library?.available && onComparePapers && (
            <button
              type="button"
              className={`compact-compare-btn ${
                confirmExitMulti
                  ? 'confirming'
                  : compareMode
                    ? 'active'
                    : activeMultiPaperIds && activeMultiPaperIds.length > 0
                      ? 'exit-multi'
                      : ''
              }`}
                onClick={() => {
                  const inMulti =
                    compareMode || Boolean(activeMultiPaperIds && activeMultiPaperIds.length > 0)
                  if (inMulti) {
                    const hasSelection =
                      compareIds.length > 0 ||
                      Boolean(activeMultiPaperIds && activeMultiPaperIds.length > 0)
                    if (hasSelection && !confirmExitMulti) {
                      setConfirmExitMulti(true)
                      if (confirmExitTimerRef.current) {
                        window.clearTimeout(confirmExitTimerRef.current)
                      }
                      confirmExitTimerRef.current = window.setTimeout(() => {
                        setConfirmExitMulti(false)
                      }, 3500)
                      return
                    }
                    setConfirmExitMulti(false)
                    if (confirmExitTimerRef.current) {
                      window.clearTimeout(confirmExitTimerRef.current)
                    }
                    setCompareMode(false)
                    setCompareIds([])
                    onExitMultiPaper?.()
                  } else {
                    setConfirmExitMulti(false)
                    setCompareMode(true)
                    setCompareIds([])
                    onEnterMultiPaper?.()
                  }
                }}
                title={
                  confirmExitMulti
                    ? '再次点击确认退出多篇对比（将清空本次多篇选择与对话记录）'
                    : compareMode || (activeMultiPaperIds && activeMultiPaperIds.length > 0)
                      ? '退出多篇对比（已选文献时需二次点击确认，防止误删）'
                      : '勾选 2~10 篇文献，进入多篇联合问答与对比'
                }
              >
                <Columns3 size={12} />
              <span>
                {confirmExitMulti
                  ? '确认退出?'
                  : compareMode || (activeMultiPaperIds && activeMultiPaperIds.length > 0)
                    ? '退出多篇'
                    : '多篇对比'}
              </span>
            </button>
          )}
          <button
            className="compact-open-btn"
            onClick={onOpenLocalPdf}
            title="从本地文件夹打开任意 PDF 文献"
          >
            <FileUp size={13} />
            <span>打开 PDF</span>
          </button>
          <button
            className="icon-btn mini-collapse-btn"
            onClick={onRefresh}
            disabled={loading}
            title="重新扫描 Zotero 文献库（只读模式，不锁库）"
          >
            <RefreshCw size={13} className={loading ? 'spin' : ''} />
          </button>
        </div>
      </div>

      {!library?.available ? (
        <div className="zotero-fallback-wrap">
          <div className="zotero-fallback-box">
            <AlertCircle size={18} />
            <p>{library?.reason || '正在检测本机 Zotero...'}</p>
            <span>你仍可直接点击上方「打开 PDF」或将原文/SI 拖入窗口阅读。</span>
          </div>
          {recentPapers.length > 0 && (
            <div className="recent-papers-section">
              <div className="recent-papers-header">
                <span>
                  <Clock size={12} /> 最近打开 ({recentPapers.length})
                </span>
                {onClearRecentPapers && (
                  <button
                    type="button"
                    className="recent-clear-btn"
                    onClick={onClearRecentPapers}
                  >
                    清空
                  </button>
                )}
              </div>
              <div className="paper-list">
                {recentPapers.map((entry) => (
                  <div
                    key={entry.key}
                    className="paper-card recent-paper-card"
                    onClick={() => onSelectRecentPaper?.(entry)}
                  >
                    <div className="paper-card-top">
                      <div className="paper-title">{entry.title}</div>
                      {onRemoveRecentPaper && (
                        <button
                          type="button"
                          className="recent-remove-btn"
                          onClick={(e) => {
                            e.stopPropagation()
                            onRemoveRecentPaper(entry.key)
                          }}
                          title="从最近打开中移除"
                        >
                          <X size={11} />
                        </button>
                      )}
                    </div>
                    <div className="paper-meta-row">
                      <span className={`recent-source-badge ${entry.zoteroItemId ? 'zotero' : 'local'}`}>
                        {entry.zoteroItemId ? 'Zotero' : '本地 PDF'}
                      </span>
                      <span className="recent-time-text">
                        {new Date(entry.openedAt).toLocaleString('zh-CN', {
                          month: '2-digit',
                          day: '2-digit',
                          hour: '2-digit',
                          minute: '2-digit'
                        })}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <>
          {/* 可折叠分类树 */}
          <div className="collections-header-bar">
            <span>分类文件夹</span>
            {parentHasKids.size > 0 && (
              <button
                type="button"
                className="tree-fold-all-btn"
                onClick={toggleExpandAll}
                title={expandedIds.size > 0 ? '全部折叠大文件夹' : '全部展开子文件夹'}
              >
                <ChevronsUpDown size={12} />
                <span>{expandedIds.size > 0 ? '全部收起' : '展开全部'}</span>
              </button>
            )}
          </div>

          <div className="collections-list" style={{ height: treeHeight, maxHeight: 'none' }}>
            <div
              className={`collection-row ${selectedCollectionId === 'all' ? 'active' : ''}`}
              onClick={() => setSelectedCollectionId('all')}
            >
              <span className="tree-caret-spacer" />
              <BookOpen size={14} />
              <span className="col-name">全部文献</span>
              <span className="col-count">{library.items.length}</span>
            </div>

            <div
              className={`collection-row ${selectedCollectionId === 'recent' ? 'active' : ''}`}
              onClick={() => setSelectedCollectionId('recent')}
              title="查看最近打开过的本地 PDF 与 Zotero 文献"
            >
              <span className="tree-caret-spacer" />
              <Clock size={14} />
              <span className="col-name">最近打开</span>
              {recentPapers.length > 0 && <span className="col-count">{recentPapers.length}</span>}
            </div>

            {visibleCollections.map(({ col, depth, hasChildren }) => {
              const active = selectedCollectionId === col.id
              const expanded = expandedIds.has(col.id)
              const count = totalCountByCol.get(col.id) || 0

              return (
                <div
                  key={col.id}
                  className={`collection-row ${active ? 'active' : ''}`}
                  style={{ paddingLeft: `${6 + depth * 14}px` }}
                  onClick={() => {
                    if (active && hasChildren) {
                      toggleExpand(col.id)
                    } else {
                      setSelectedCollectionId(col.id)
                      setSearchGlobal(false)
                    }
                  }}
                  onDoubleClick={() => {
                    if (hasChildren) toggleExpand(col.id)
                  }}
                  title={hasChildren ? `${col.name}（点击左侧箭头展开/折叠子文件夹）` : col.name}
                >
                  {hasChildren ? (
                    <button
                      type="button"
                      className="tree-caret-btn"
                      onClick={(e) => toggleExpand(col.id, e)}
                      title={expanded ? '收起子文件夹' : '展开子文件夹'}
                    >
                      {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    </button>
                  ) : (
                    <span className="tree-caret-spacer" />
                  )}

                  {active || (hasChildren && expanded) ? (
                    <FolderOpen size={14} className="folder-icon" />
                  ) : (
                    <Folder size={14} className="folder-icon" />
                  )}
                  <span className="col-name">{col.name}</span>
                  {count > 0 && <span className="col-count">{count}</span>}
                </div>
              )
            })}
          </div>

          <div
            className="sidebar-tree-resizer"
            onMouseDown={handleTreeResize}
            title="上下拖拽调节文件夹区高度"
          />

          {/* 当前文件夹内的搜索栏 + 期刊/IF 区间筛选 */}
          <div className="sidebar-search-block">
            <div className="sidebar-search-row">
              <div className="sidebar-search-box">
                <Search size={14} className="search-icon" />
                <input
                  ref={searchInputRef}
                  type="text"
                  placeholder={
                    selectedCollectionId === 'all'
                      ? '搜索全库：标题 / 作者 / 标签 (Ctrl+Shift+F)'
                      : '搜索当前文件夹：标题 / 作者 / 标签'
                  }
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
                {searchQuery && (
                  <button
                    type="button"
                    className="search-clear-btn"
                    onClick={() => setSearchQuery('')}
                    title="清空搜索"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
              <button
                type="button"
                className={`sidebar-filter-btn ${filterOpen ? 'open' : ''} ${
                  hasActiveJournalOrIfFilter ? 'has-filter' : ''
                }`}
                onClick={() => setFilterOpen((v) => !v)}
                title="按当前文件夹内的期刊或影响因子（IF）区间筛选"
              >
                <Filter size={13} />
                {hasActiveJournalOrIfFilter && <span className="filter-active-dot" />}
              </button>
            </div>

            {filterOpen && (
              <div className="sidebar-filter-panel">
                <div className="sfp-row">
                  <span className="sfp-label">期刊</span>
                  <select
                    className="sfp-select"
                    value={journalFilter}
                    onChange={(e) => setJournalFilter(e.target.value)}
                  >
                    <option value="">
                      {selectedCollectionId === 'all'
                        ? `全部期刊（${availableJournals.length} 种）`
                        : `本文件夹期刊（${availableJournals.length} 种）`}
                    </option>
                    <option value={NO_JOURNAL_FILTER}>
                      无期刊 / 其他资料（{noJournalCount} 篇）
                    </option>
                    {availableJournals.map((j) => (
                      <option key={j.name} value={j.name}>
                        {j.name} ({j.count})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sfp-row">
                  <span className="sfp-label">IF 区间</span>
                  <div className="sfp-range-inputs">
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      placeholder="最低分"
                      value={minIfInput}
                      onChange={(e) => {
                        setOnlyNoIf(false)
                        setMinIfInput(e.target.value)
                      }}
                    />
                    <span className="sfp-dash">–</span>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      placeholder="最高分"
                      value={maxIfInput}
                      onChange={(e) => {
                        setOnlyNoIf(false)
                        setMaxIfInput(e.target.value)
                      }}
                    />
                  </div>
                </div>
                <div className="sfp-footer">
                  <div className="sfp-quick-pills">
                    {[
                      { label: '5~10', min: '5', max: '10' },
                      { label: '10~20', min: '10', max: '20' },
                      { label: '≥20', min: '20', max: '' }
                    ].map((q) => (
                      <button
                        key={q.label}
                        type="button"
                        className={`sfp-pill ${
                          !onlyNoIf && minIfInput === q.min && maxIfInput === q.max ? 'active' : ''
                        }`}
                        onClick={() => {
                          setOnlyNoIf(false)
                          setMinIfInput(q.min)
                          setMaxIfInput(q.max)
                        }}
                      >
                        {q.label}
                      </button>
                    ))}
                    <button
                      type="button"
                      className={`sfp-pill ${onlyNoIf ? 'active' : ''}`}
                      onClick={() => {
                        const next = !onlyNoIf
                        setOnlyNoIf(next)
                        if (next) {
                          setMinIfInput('')
                          setMaxIfInput('')
                        }
                      }}
                      title="仅显示无影响因子或非期刊类的资料（如预印本、书籍、学位论文、报告）"
                    >
                      其他({noIfCount})
                    </button>
                  </div>
                  {hasActiveJournalOrIfFilter && (
                    <button
                      type="button"
                      className="sfp-reset-btn"
                      onClick={() => {
                        setJournalFilter('')
                        setMinIfInput('')
                        setMaxIfInput('')
                        setOnlyNoIf(false)
                      }}
                    >
                      重置
                    </button>
                  )}
                </div>
              </div>
            )}

            {queryTokens.length > 0 && selectedCollectionId !== 'all' && (
              <div className="search-scope-bar">
                <button
                  type="button"
                  className={`scope-pill ${!searchGlobal ? 'active' : ''}`}
                  onClick={() => setSearchGlobal(false)}
                >
                  当前文件夹
                </button>
                <button
                  type="button"
                  className={`scope-pill ${searchGlobal ? 'active' : ''}`}
                  onClick={() => setSearchGlobal(true)}
                >
                  搜全库 ({globalSearchHitCount})
                </button>
              </div>
            )}
          </div>

          {/* 角色标签快速筛选栏：全部 / 原文 / 双语 / SI·附件 */}
          <div className="role-filter-tabs">
            {(
              [
                { id: 'all', label: '全部', count: roleCounts.all },
                { id: 'main', label: '原文', count: roleCounts.main },
                { id: 'translation', label: '双语', count: roleCounts.translation },
                { id: 'extra', label: 'SI/附件', count: roleCounts.extra }
              ] as Array<{ id: DocRoleFilter; label: string; count: number }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={`role-filter-tab ${roleFilter === tab.id ? 'active' : ''}`}
                onClick={() => setRoleFilter(tab.id)}
              >
                <span>{tab.label}</span>
                <span className="rf-count">{tab.count}</span>
              </button>
            ))}
          </div>

          {/* 文献卡片列表（每张卡片带可点击直达的 [原文] [双语] [SI] [附件] 标签） */}
          <div className="papers-list">
            {selectedCollectionId === 'recent' ? (
              <div className="recent-papers-inline">
                <div className="recent-papers-header">
                  <span>最近打开（含直接拖入的本地 PDF）</span>
                  {recentPapers.length > 0 && onClearRecentPapers && (
                    <button
                      type="button"
                      className="recent-clear-btn"
                      onClick={onClearRecentPapers}
                    >
                      清空
                    </button>
                  )}
                </div>
                {recentPapers.length === 0 ? (
                  <div className="empty-list-hint">暂无最近打开记录，拖入或点击任意 PDF 即可自动记录</div>
                ) : (
                  recentPapers
                    .filter((entry) => {
                      const q = searchQuery.trim().toLowerCase()
                      return !q || entry.title.toLowerCase().includes(q)
                    })
                    .map((entry) => (
                      <div
                        key={entry.key}
                        className="paper-card recent-paper-card"
                        onClick={() => onSelectRecentPaper?.(entry)}
                      >
                        <div className="paper-card-top">
                          <div className="paper-title">
                            {highlightText(entry.title, firstHighlightKeyword)}
                          </div>
                          {onRemoveRecentPaper && (
                            <button
                              type="button"
                              className="recent-remove-btn"
                              onClick={(e) => {
                                e.stopPropagation()
                                onRemoveRecentPaper(entry.key)
                              }}
                              title="从最近打开中移除"
                            >
                              <X size={11} />
                            </button>
                          )}
                        </div>
                        <div className="paper-meta-row">
                          <span
                            className={`recent-source-badge ${entry.zoteroItemId ? 'zotero' : 'local'}`}
                          >
                            {entry.zoteroItemId ? 'Zotero' : '本地 PDF'}
                          </span>
                          <span className="recent-time-text">
                            {new Date(entry.openedAt).toLocaleString('zh-CN', {
                              month: '2-digit',
                              day: '2-digit',
                              hour: '2-digit',
                              minute: '2-digit'
                            })}
                          </span>
                        </div>
                      </div>
                    ))
                )}
              </div>
            ) : filteredItems.length === 0 ? (
              <div className="papers-empty-tip">
                未找到匹配文献
                {queryTokens.length > 0 &&
                  selectedCollectionId !== 'all' &&
                  !searchGlobal &&
                  globalSearchHitCount > 0 && (
                    <button
                      type="button"
                      className="switch-global-link"
                      onClick={() => setSearchGlobal(true)}
                    >
                      在全库中找到 {globalSearchHitCount} 篇，点击切换查看
                    </button>
                  )}
              </div>
            ) : (
              filteredItems.map((item) => {
                const active = selectedItemId === item.itemId
                const checked = compareIds.includes(item.itemId)
                const multiIdx = activeMultiPaperIds ? activeMultiPaperIds.indexOf(item.itemId) : -1
                const inMultiStudy = multiIdx >= 0

                return (
                  <div
                    key={item.itemId}
                    className={`paper-card ${active ? 'active' : ''} ${checked ? 'compare-selected' : ''} ${
                      inMultiStudy ? 'in-multi-study' : ''
                    }`}
                    onClick={() => {
                      if (compareMode) {
                        toggleCompareItem(item.itemId)
                      } else {
                        onSelectPaper(item, pickDefaultDocForFilter(item))
                      }
                    }}
                  >
                    <div className="paper-card-top">
                      {compareMode && (
                        <span
                          className={`compare-checkbox ${checked ? 'checked' : ''}`}
                          title={checked ? '取消勾选此篇' : '勾选加入多篇问答'}
                        >
                          {checked && <Check size={11} strokeWidth={3} />}
                        </span>
                      )}
                      <div className="paper-title">
                        {highlightText(item.title, firstHighlightKeyword)}
                      </div>
                      {inMultiStudy && (
                        <span
                          className="multi-study-badge"
                          title={`当前正在右侧「多篇联合研读」中，对应「文献${multiIdx + 1}」`}
                        >
                          文献{multiIdx + 1}
                        </span>
                      )}
                    </div>
                    {(item.publication || typeof item.impactFactor === 'number') && (
                      <div className="paper-journal-row">
                        {item.publication && (
                          <span className="paper-journal-name" title={item.publication}>
                            {highlightText(item.publication, firstHighlightKeyword)}
                          </span>
                        )}
                        {typeof item.impactFactor === 'number' && (
                          <span
                            className={`paper-if-badge ${getIfTierClass(item.impactFactor)}`}
                            title={
                              item.impactFactorApprox
                                ? `OpenAlex 近两年篇均被引参考值 ~${item.impactFactor}`
                                : `参考影响因子 IF ${item.impactFactor}${item.jcrQuartile ? ` · JCR ${item.jcrQuartile}` : ''}`
                            }
                          >
                            {item.impactFactorApprox ? '~IF ' : 'IF '}
                            {item.impactFactor.toFixed(1)}
                          </span>
                        )}
                      </div>
                    )}
                    <div className="paper-meta-row">
                      <span className="paper-authors">
                        {highlightText(
                          [item.creators, item.year].filter(Boolean).join(' · ') || '本地条目',
                          firstHighlightKeyword
                        )}
                      </span>
                    </div>

                    {/* 可直接点击切换打开的文档标签：原文 / 双语 / SI / 附件 */}
                    {!compareMode && (
                      <div className="paper-doc-pills">
                        {item.docs.map((doc: PaperDoc) => {
                          const isCurrentDoc = active && activeDocId === doc.id
                          return (
                            <button
                              key={doc.id}
                              type="button"
                              className={`doc-pill pill-${doc.role} ${isCurrentDoc ? 'current' : ''} ${
                                !doc.exists ? 'missing' : ''
                              }`}
                              onClick={(e) => {
                                e.stopPropagation()
                                onSelectPaper(item, doc.id)
                              }}
                              title={`直接打开【${doc.label}】：${doc.title}`}
                            >
                              {doc.label}
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )
              })
            )}
          </div>

          {(compareMode || (activeMultiPaperIds && activeMultiPaperIds.length > 0)) && (
            <div className="compare-dock-bar">
              <div className="compare-dock-info">
                {comparingPapers ? (
                  <span>正在载入多篇上下文...</span>
                ) : compareMode ? (
                  <>
                    已选 <strong>{compareIds.length}</strong> / 10 篇
                  </>
                ) : (
                  <>
                    已锁定 <strong>{activeMultiPaperIds?.length || 0}</strong> 篇
                  </>
                )}
              </div>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                {compareMode ? (
                  <>
                    {compareIds.length > 0 && (
                      <button
                        type="button"
                        className="compare-clear-link"
                        onClick={() => {
                          setCompareIds([])
                          onMultiSelectionCountChange?.(0)
                          onClearMultiPaperContext?.()
                        }}
                      >
                        清空
                      </button>
                    )}
                    {compareIds.length >= 2 && (
                      <button
                        type="button"
                        className="compare-run-btn"
                        onClick={() => setCompareMode(false)}
                        title="锁定当前勾选（收起复选框防误触，点文献卡片可正常打开 PDF；随时可原地点击「解锁勾选」增删）"
                      >
                        <Lock size={11} style={{ marginRight: 3, verticalAlign: '-1px' }} />
                        锁定勾选
                      </button>
                    )}
                  </>
                ) : (
                  <button
                    type="button"
                    className="compare-run-btn"
                    onClick={() => {
                      setCompareMode(true)
                      setCompareIds(activeMultiPaperIds ? [...activeMultiPaperIds] : [])
                    }}
                    title="解锁勾选，在当前多篇列表上继续增删或更换文献（不清空对话）"
                  >
                    <Unlock size={11} style={{ marginRight: 3, verticalAlign: '-1px' }} />
                    解锁勾选
                  </button>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </aside>
  )
}
