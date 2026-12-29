import fs from 'fs'
import path from 'path'
import os from 'os'
import crypto from 'crypto'
import initSqlJs, { SqlJsStatic } from 'sql.js'
import {
  AttachmentRole,
  PaperDoc,
  ZoteroCollection,
  ZoteroLibrarySnapshot,
  ZoteroPaperItem
} from '../shared/types'
import { lookupLocalJournalMetric } from './journalMetrics'

let sqlJsPromise: Promise<SqlJsStatic> | null = null

function getSqlJs(): Promise<SqlJsStatic> {
  if (!sqlJsPromise) {
    const candidates = [
      path.join(process.cwd(), 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm'),
      path.join(__dirname, '../../node_modules/sql.js/dist/sql-wasm.wasm'),
      path.join(process.resourcesPath || '', 'app.asar.unpacked/node_modules/sql.js/dist/sql-wasm.wasm'),
      path.join(process.resourcesPath || '', 'node_modules/sql.js/dist/sql-wasm.wasm')
    ]
    const wasmPath = candidates.find((p) => fs.existsSync(p))
    sqlJsPromise = initSqlJs(
      wasmPath
        ? {
            locateFile: () => wasmPath
          }
        : undefined
    )
  }
  return sqlJsPromise
}

interface DetectedZoteroConfig {
  dataDir: string
  baseAttachmentPath: string
}

function unescapePrefsPath(raw: string): string {
  return raw.replace(/\\\\/g, '\\').replace(/\\"/g, '"')
}

export function detectZoteroConfig(preferredDir?: string): DetectedZoteroConfig | null {
  let baseAttachmentPath = ''
  const prefsCandidates: Array<{ dataDir: string; baseAttachmentPath: string; isDefault: boolean }> =
    []

  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
  const zoteroAppDir = path.join(appData, 'Zotero', 'Zotero')
  const profilesRoot = path.join(zoteroAppDir, 'Profiles')

  // 优先解析 profiles.ini，识别当前默认激活的 Zotero Profile，避免重装后读到旧空库
  const defaultProfileNames = new Set<string>()
  const profilesIniPath = path.join(zoteroAppDir, 'profiles.ini')
  if (fs.existsSync(profilesIniPath)) {
    try {
      const ini = fs.readFileSync(profilesIniPath, 'utf-8')
      const sections = ini.split(/\r?\n(?=\[)/)
      for (const sec of sections) {
        const defMatch = sec.match(/^\s*Default\s*=\s*(.+)$/m)
        const pathMatch = sec.match(/^\s*Path\s*=\s*(.+)$/m)
        if (defMatch) {
          const val = defMatch[1].trim()
          if (val === '1' && pathMatch) {
            defaultProfileNames.add(path.basename(pathMatch[1].trim()))
          } else if (val !== '0' && val !== '1') {
            defaultProfileNames.add(path.basename(val))
          }
        }
      }
    } catch {
      // ignore profiles.ini read error
    }
  }

  if (fs.existsSync(profilesRoot)) {
    try {
      const profiles = fs.readdirSync(profilesRoot, { withFileTypes: true })
      for (const entry of profiles) {
        if (!entry.isDirectory()) continue
        const prefsFile = path.join(profilesRoot, entry.name, 'prefs.js')
        if (!fs.existsSync(prefsFile)) continue
        const content = fs.readFileSync(prefsFile, 'utf-8')
        const dataDirMatch = content.match(/user_pref\("extensions\.zotero\.dataDir",\s*"([^"]+)"\)/)
        const baseAttMatch = content.match(
          /user_pref\("extensions\.zotero\.baseAttachmentPath",\s*"([^"]+)"\)/
        )
        const dDir = dataDirMatch ? unescapePrefsPath(dataDirMatch[1]) : ''
        const bAtt = baseAttMatch ? unescapePrefsPath(baseAttMatch[1]) : ''
        prefsCandidates.push({
          dataDir: dDir,
          baseAttachmentPath: bAtt,
          isDefault: defaultProfileNames.has(entry.name)
        })
      }
    } catch {
      // ignore prefs read error and fall back to standard paths
    }
  }

  // 默认 Profile 排最前
  prefsCandidates.sort((a, b) => Number(b.isDefault) - Number(a.isDefault))
  baseAttachmentPath = prefsCandidates.find((c) => c.baseAttachmentPath)?.baseAttachmentPath || ''

  const orderedDirs: Array<{ dir: string; baseAtt: string }> = []
  if (preferredDir?.trim()) {
    orderedDirs.push({ dir: preferredDir.trim(), baseAtt: baseAttachmentPath })
  }
  for (const c of prefsCandidates) {
    if (c.dataDir) orderedDirs.push({ dir: c.dataDir, baseAtt: c.baseAttachmentPath || baseAttachmentPath })
  }
  orderedDirs.push({ dir: path.join(os.homedir(), 'Zotero'), baseAtt: baseAttachmentPath })

  const seen = new Set<string>()
  for (const item of orderedDirs) {
    const norm = item.dir.toLowerCase()
    if (seen.has(norm)) continue
    seen.add(norm)
    if (fs.existsSync(path.join(item.dir, 'zotero.sqlite'))) {
      return { dataDir: item.dir, baseAttachmentPath: item.baseAtt }
    }
  }

  return null
}

function resolveZoteroAttachmentPath(
  rawPath: string | null,
  itemKey: string,
  dataDir: string,
  baseAttachmentPath: string
): string | null {
  if (!rawPath) return null
  if (rawPath.startsWith('storage:')) {
    const fileName = rawPath.slice('storage:'.length)
    return path.join(dataDir, 'storage', itemKey, fileName)
  }
  if (rawPath.startsWith('attachments:')) {
    const rel = rawPath.slice('attachments:'.length)
    if (baseAttachmentPath) {
      return path.join(baseAttachmentPath, rel)
    }
    return rel
  }
  return rawPath
}

function classifyAttachmentRole(attTitle: string, filePath: string): AttachmentRole {
  const combined = `${attTitle} ${path.basename(filePath)}`.toLowerCase()
  if (
    /siliconflow|pdf2zh|-compare\b|origin-cut|crop-compare|-dual\b|-mono\b|bilingual|双语|译文/.test(
      combined
    )
  ) {
    return 'translation'
  }
  if (
    /(^|[\s_\-.])(si|supp|supporting|supplementary|esm|appendix)([\s_\-.\d]|$)|^mmc\d+|补充材料|支撑材料/.test(
      combined
    )
  ) {
    return 'si'
  }
  return 'main'
}

interface QuickPdfFileMeta {
  fingerprint: string
  isWideDualBilingual: boolean
}

function getQuickPdfFileMeta(filePath: string): QuickPdfFileMeta | null {
  try {
    const stat = fs.statSync(filePath)
    if (stat.size <= 0) return null
    const fd = fs.openSync(filePath, 'r')
    try {
      const chunk = Math.min(stat.size, 16384)
      const headBuf = Buffer.alloc(chunk)
      const midBuf = Buffer.alloc(chunk)
      const tailBuf = Buffer.alloc(chunk)

      fs.readSync(fd, headBuf, 0, chunk, 0)
      fs.readSync(fd, midBuf, 0, chunk, Math.floor(Math.max(0, stat.size - chunk) / 2))
      fs.readSync(fd, tailBuf, 0, chunk, Math.max(0, stat.size - chunk))

      const hash = crypto
        .createHash('sha1')
        .update(headBuf)
        .update(midBuf)
        .update(tailBuf)
        .digest('hex')

      // 顺手检测 PDF MediaBox 是否为 pdf2zh 左右双页拼版中英对照（如 1191x794 / 1224x792）
      let isWideDualBilingual = false
      const asciiSample =
        headBuf.toString('latin1') + '\n' + tailBuf.toString('latin1')
      const mbMatch = asciiSample.match(
        /\/MediaBox\s*\[\s*0(?:\.0+)?\s+0(?:\.0+)?\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s*\]/
      )
      if (mbMatch) {
        const w = parseFloat(mbMatch[1])
        const h = parseFloat(mbMatch[2])
        if (w >= 1000 && h > 0 && w >= h * 1.32) {
          isWideDualBilingual = true
        }
      }

      return {
        fingerprint: `${stat.size}:${hash}`,
        isWideDualBilingual
      }
    } finally {
      fs.closeSync(fd)
    }
  } catch {
    return null
  }
}

export function assignDocLabels(
  rawDocs: Array<{ id: string; title: string; filePath: string; role: AttachmentRole; exists: boolean }>
): PaperDoc[] {
  // 先对仍标为 main 的多附件 PDF 做零开销双倍宽 MediaBox 检测，把重命名抹掉特征的左右中英对照直接归位为 translation
  const preEnriched = rawDocs.map((doc) => {
    if (!doc.exists) return { ...doc, fingerprint: null as string | null }
    const meta = getQuickPdfFileMeta(doc.filePath)
    let nextRole = doc.role
    if (nextRole === 'main' && rawDocs.length > 1 && meta?.isWideDualBilingual) {
      nextRole = 'translation'
    }
    return {
      ...doc,
      role: nextRole,
      fingerprint: meta?.fingerprint || null
    }
  })

  // 排序优先级：存在的优先，原文 -> SI -> 双语 -> 其他
  const roleRank: Record<AttachmentRole, number> = {
    main: 0,
    si: 1,
    translation: 2,
    other: 3
  }

  const sorted = [...preEnriched].sort((a, b) => {
    if (a.exists !== b.exists) return a.exists ? -1 : 1
    return roleRank[a.role] - roleRank[b.role]
  })

  let hasMain = false
  let siCount = 0
  let transCount = 0
  let otherCount = 0
  let dupCount = 0
  const seenFingerprints = new Set<string>()

  return sorted.map((doc) => {
    let role = doc.role
    let isExactDuplicate = false

    if (doc.exists && doc.fingerprint) {
      if (seenFingerprints.has(doc.fingerprint)) {
        isExactDuplicate = true
        role = 'other'
      } else {
        seenFingerprints.add(doc.fingerprint)
      }
    }

    if (!isExactDuplicate && role === 'main') {
      if (!hasMain) {
        hasMain = true
      } else {
        role = 'other'
      }
    }

    let label = '原文'
    if (isExactDuplicate) {
      dupCount += 1
      label = dupCount === 1 ? '重复副本' : `重复副本-${dupCount}`
    } else if (role === 'main') {
      label = '原文'
    } else if (role === 'si') {
      siCount += 1
      label = siCount === 1 ? 'SI' : `SI-${siCount}`
    } else if (role === 'translation') {
      transCount += 1
      label = transCount === 1 ? '双语' : `双语-${transCount}`
    } else {
      otherCount += 1
      label = otherCount === 1 ? '附件' : `附件-${otherCount}`
    }

    return {
      id: doc.id,
      label,
      title: doc.title || path.basename(doc.filePath),
      filePath: doc.filePath,
      role,
      includeInContext: role === 'main' || role === 'si',
      exists: doc.exists
    }
  })
}

export async function loadZoteroLibrary(preferredDir?: string): Promise<ZoteroLibrarySnapshot> {
  const detected = detectZoteroConfig(preferredDir)
  if (!detected) {
    return {
      available: false,
      dataDir: preferredDir || '',
      reason: '未检测到本机 Zotero 数据库（可直接打开/拖入本地 PDF，或在设置中指定 Zotero 目录）',
      collections: [],
      items: []
    }
  }

  const { dataDir, baseAttachmentPath } = detected
  const sqlitePath = path.join(dataDir, 'zotero.sqlite')

  try {
    const SQL = await getSqlJs()
    // 只读读取字节到内存，绝不锁定或修改原 zotero.sqlite
    const fileBuffer = fs.readFileSync(sqlitePath)
    const db = new SQL.Database(new Uint8Array(fileBuffer))

    try {
      // 1. 读取分类树
      const collectionsMap = new Map<number, ZoteroCollection>()
      const colRes = db.exec(`
        SELECT c.collectionID, c.collectionName, c.parentCollectionID
        FROM collections c
        LEFT JOIN deletedCollections dc ON c.collectionID = dc.collectionID
        WHERE dc.collectionID IS NULL
        ORDER BY c.collectionName COLLATE NOCASE ASC
      `)
      if (colRes.length > 0) {
        for (const row of colRes[0].values) {
          const id = Number(row[0])
          collectionsMap.set(id, {
            id,
            name: String(row[1] ?? ''),
            parentId: row[2] !== null ? Number(row[2]) : null,
            itemCount: 0
          })
        }
      }

      // 2. 读取条目与分类映射
      const itemColsMap = new Map<number, number[]>()
      const icRes = db.exec(`SELECT itemID, collectionID FROM collectionItems`)
      if (icRes.length > 0) {
        for (const row of icRes[0].values) {
          const itemId = Number(row[0])
          const colId = Number(row[1])
          if (!collectionsMap.has(colId)) continue
          const arr = itemColsMap.get(itemId) || []
          arr.push(colId)
          itemColsMap.set(itemId, arr)
        }
      }

      // 3. 读取所有 PDF 附件
      interface RawAtt {
        attId: number
        parentId: number | null
        key: string
        path: string
        attTitle: string
      }

      const attachmentsByParent = new Map<number, RawAtt[]>()
      const standalonePdfItems: RawAtt[] = []

      const attRes = db.exec(`
        SELECT ia.itemID, ia.parentItemID, i.key, ia.path,
               (SELECT idv.value
                FROM itemData id
                JOIN itemDataValues idv ON id.valueID = idv.valueID
                JOIN fields f ON id.fieldID = f.fieldID
                WHERE id.itemID = ia.itemID AND f.fieldName = 'title'
                LIMIT 1) AS attTitle
        FROM itemAttachments ia
        JOIN items i ON ia.itemID = i.itemID
        LEFT JOIN deletedItems di ON ia.itemID = di.itemID
        WHERE di.itemID IS NULL
          AND ia.path IS NOT NULL
          AND (ia.contentType = 'application/pdf' OR LOWER(ia.path) LIKE '%.pdf')
      `)

      if (attRes.length > 0) {
        for (const row of attRes[0].values) {
          const attId = Number(row[0])
          const parentId = row[1] !== null ? Number(row[1]) : null
          const key = String(row[2] ?? '')
          const rawPath = String(row[3] ?? '')
          const attTitle = row[4] !== null ? String(row[4]) : ''
          const resolved = resolveZoteroAttachmentPath(rawPath, key, dataDir, baseAttachmentPath)
          if (!resolved) continue

          const record: RawAtt = { attId, parentId, key, path: resolved, attTitle }
          if (parentId !== null) {
            const list = attachmentsByParent.get(parentId) || []
            list.push(record)
            attachmentsByParent.set(parentId, list)
          } else {
            standalonePdfItems.push(record)
          }
        }
      }

      // 4. 读取拥有 PDF 附件的父条目元数据（标题、年份、期刊、第一作者）
      const parentIds = Array.from(attachmentsByParent.keys())
      const items: ZoteroPaperItem[] = []

      if (parentIds.length > 0) {
        // 读取元数据字段
        const metaMap = new Map<
          number,
          {
            key: string
            title: string
            date: string
            pub: string
            doi: string
            extra: string
            abstractText: string
            creators: string[]
            tags: string[]
          }
        >()

        const itemsRes = db.exec(`
          SELECT i.itemID, i.key
          FROM items i
          LEFT JOIN deletedItems di ON i.itemID = di.itemID
          WHERE di.itemID IS NULL
            AND i.itemTypeID NOT IN (SELECT itemTypeID FROM itemTypes WHERE typeName IN ('attachment', 'note', 'annotation'))
        `)
        if (itemsRes.length > 0) {
          for (const row of itemsRes[0].values) {
            const id = Number(row[0])
            if (attachmentsByParent.has(id)) {
              metaMap.set(id, {
                key: String(row[1] ?? ''),
                title: '',
                date: '',
                pub: '',
                doi: '',
                extra: '',
                abstractText: '',
                creators: [],
                tags: []
              })
            }
          }
        }

        const fieldsRes = db.exec(`
          SELECT id.itemID, f.fieldName, idv.value
          FROM itemData id
          JOIN fields f ON id.fieldID = f.fieldID
          JOIN itemDataValues idv ON id.valueID = idv.valueID
          WHERE f.fieldName IN ('title', 'date', 'publicationTitle', 'journalAbbreviation', 'proceedingsTitle', 'DOI', 'extra', 'abstractNote')
        `)
        if (fieldsRes.length > 0) {
          for (const row of fieldsRes[0].values) {
            const id = Number(row[0])
            const meta = metaMap.get(id)
            if (!meta) continue
            const field = String(row[1])
            const val = String(row[2] ?? '')
            if (field === 'title') meta.title = val
            else if (field === 'date') meta.date = val
            else if (field === 'DOI') meta.doi = val
            else if (field === 'extra') meta.extra = val
            else if (field === 'abstractNote') meta.abstractText = val
            else if (field === 'publicationTitle' || (!meta.pub && field !== 'title')) meta.pub = val
          }
        }

        const tagsRes = db.exec(`
          SELECT it.itemID, t.name
          FROM itemTags it
          JOIN tags t ON it.tagID = t.tagID
        `)
        if (tagsRes.length > 0) {
          for (const row of tagsRes[0].values) {
            const id = Number(row[0])
            const meta = metaMap.get(id)
            if (!meta) continue
            const tagName = String(row[1] ?? '').trim()
            if (tagName) meta.tags.push(tagName)
          }
        }

        const creatorsRes = db.exec(`
          SELECT ic.itemID, c.lastName, c.firstName
          FROM itemCreators ic
          JOIN creators c ON ic.creatorID = c.creatorID
          ORDER BY ic.itemID ASC, ic.orderIndex ASC
        `)
        if (creatorsRes.length > 0) {
          for (const row of creatorsRes[0].values) {
            const id = Number(row[0])
            const meta = metaMap.get(id)
            if (!meta) continue
            const last = String(row[1] ?? '').trim()
            const first = String(row[2] ?? '').trim()
            const name = last || first
            if (name) meta.creators.push(name)
          }
        }

        for (const [parentId, meta] of metaMap.entries()) {
          const atts = attachmentsByParent.get(parentId) || []
          const docs = assignDocLabels(
            atts.map((a) => ({
              id: `zotero-${a.attId}`,
              title: a.attTitle || path.basename(a.path),
              filePath: a.path,
              role: classifyAttachmentRole(a.attTitle, a.path),
              exists: fs.existsSync(a.path)
            }))
          )
          if (docs.length === 0) continue

          const yearMatch = meta.date.match(/\b(19|20)\d{2}\b/)
          const year = yearMatch ? yearMatch[0] : ''
          const creatorsStr =
            meta.creators.length === 0
              ? ''
              : meta.creators.length === 1
                ? meta.creators[0]
                : `${meta.creators[0]} 等`

          const cols = itemColsMap.get(parentId) || []
          for (const cid of cols) {
            const col = collectionsMap.get(cid)
            if (col) col.itemCount += 1
          }

          const finalTitle = meta.title || docs[0].title
          const searchBlob = [
            finalTitle,
            meta.creators.join(' '),
            year,
            meta.pub,
            meta.doi,
            meta.tags.join(' '),
            meta.abstractText,
            ...docs.map((d) => `${d.title} ${path.basename(d.filePath)}`)
          ]
            .join(' ')
            .toLowerCase()

          // 自动发现同目录下由本阅读器「保存」生成的「原名-批注.pdf」，直接挂在同一条目下（零改动 zotero.sqlite）
          const existingPathsLower = new Set(docs.map((d) => d.filePath.toLowerCase()))
          const extraAnnotatedDocs: PaperDoc[] = []
          for (const d of docs) {
            if (!d.exists || d.filePath.toLowerCase().endsWith('-批注.pdf')) continue
            const dir = path.dirname(d.filePath)
            const base = path.basename(d.filePath, path.extname(d.filePath))
            const cand = path.join(dir, `${base}-批注.pdf`)
            if (!existingPathsLower.has(cand.toLowerCase()) && fs.existsSync(cand)) {
              existingPathsLower.add(cand.toLowerCase())
              extraAnnotatedDocs.push({
                id: `annot-${parentId}-${extraAnnotatedDocs.length + 1}`,
                label: extraAnnotatedDocs.length === 0 ? '批注' : `批注-${extraAnnotatedDocs.length + 1}`,
                title: path.basename(cand),
                filePath: cand,
                role: 'other',
                includeInContext: false,
                exists: true
              })
            }
          }
          if (extraAnnotatedDocs.length > 0) {
            docs.push(...extraAnnotatedDocs)
          }

          const metric = lookupLocalJournalMetric(meta.pub, meta.extra)

          items.push({
            itemId: parentId,
            key: meta.key,
            title: finalTitle,
            creators: creatorsStr,
            allCreators: meta.creators,
            year,
            publication: meta.pub,
            doi: meta.doi || undefined,
            abstractText: meta.abstractText || undefined,
            impactFactor: metric ? metric.impactFactor : null,
            impactFactorApprox: metric?.approx || false,
            jcrQuartile: metric?.quartile,
            tags: meta.tags,
            searchText: searchBlob,
            collectionIds: cols,
            docs
          })
        }
      }

      // 5. 加入顶层独立无父条目的 PDF
      for (const sa of standalonePdfItems) {
        const exists = fs.existsSync(sa.path)
        const cols = itemColsMap.get(sa.attId) || []
        for (const cid of cols) {
          const col = collectionsMap.get(cid)
          if (col) col.itemCount += 1
        }
        const saTitle = sa.attTitle || path.basename(sa.path, '.pdf')
        items.push({
          itemId: sa.attId,
          key: sa.key,
          title: saTitle,
          creators: '',
          year: '',
          publication: '',
          tags: [],
          searchText: `${saTitle} ${path.basename(sa.path)}`.toLowerCase(),
          collectionIds: cols,
          docs: [
            {
              id: `zotero-${sa.attId}`,
              label: '原文',
              title: sa.attTitle || path.basename(sa.path),
              filePath: sa.path,
              role: 'main',
              includeInContext: true,
              exists
            }
          ]
        })
      }

      // 按条目 ID 倒序（最新加入的文献排在最前）
      items.sort((a, b) => b.itemId - a.itemId)

      return {
        available: true,
        dataDir,
        collections: Array.from(collectionsMap.values()),
        items
      }
    } finally {
      db.close()
    }
  } catch (err) {
    return {
      available: false,
      dataDir,
      reason: `读取 Zotero 数据库失败：${err instanceof Error ? err.message : String(err)}`,
      collections: [],
      items: []
    }
  }
}
