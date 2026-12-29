import fs from 'fs'
import path from 'path'
import { app } from 'electron'

export interface JournalMetric {
  impactFactor: number
  quartile?: string // Q1 / Q2 / Q3 / Q4
  approx?: boolean // true = OpenAlex 2yr_mean_citedness 近似值
  source?: string
}

/**
 * 归一化期刊名称（去大小写、标点、多余空格、& -> and、前导 the）
 */
export function normalizeJournalName(raw: string): string {
  return (raw || '')
    .toLowerCase()
    .replace(/&amp;/g, ' and ')
    .replace(/&/g, ' and ')
    .replace(/^the\s+/i, '')
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * 内置常见顶刊与材料/化学/催化/环境/能源/物理/生物/交叉学科期刊参考指标（JCR 2024/2025 参考值）
 * 仅作科研阅读分级参考，具体以 Clarivate JCR 官方当年度发布为准
 */
const BUILTIN_JOURNAL_ENTRIES: Array<[string[], JournalMetric]> = [
  // 综合顶刊
  [['Nature'], { impactFactor: 50.5, quartile: 'Q1', source: 'JCR' }],
  [['Science'], { impactFactor: 44.7, quartile: 'Q1', source: 'JCR' }],
  [['Cell'], { impactFactor: 45.5, quartile: 'Q1', source: 'JCR' }],
  [['Nature Reviews Materials', 'Nat. Rev. Mater.'], { impactFactor: 79.8, quartile: 'Q1', source: 'JCR' }],
  [['Nature Reviews Chemistry', 'Nat. Rev. Chem.'], { impactFactor: 38.1, quartile: 'Q1', source: 'JCR' }],
  [['Nature Materials', 'Nat. Mater.'], { impactFactor: 37.2, quartile: 'Q1', source: 'JCR' }],
  [['Nature Nanotechnology', 'Nat. Nanotechnol.'], { impactFactor: 38.1, quartile: 'Q1', source: 'JCR' }],
  [['Nature Energy', 'Nat. Energy'], { impactFactor: 49.7, quartile: 'Q1', source: 'JCR' }],
  [['Nature Catalysis', 'Nat. Catal.'], { impactFactor: 42.8, quartile: 'Q1', source: 'JCR' }],
  [['Nature Chemistry', 'Nat. Chem.'], { impactFactor: 19.2, quartile: 'Q1', source: 'JCR' }],
  [['Nature Sustainability', 'Nat. Sustain.'], { impactFactor: 25.7, quartile: 'Q1', source: 'JCR' }],
  [['Nature Photonics', 'Nat. Photonics'], { impactFactor: 32.3, quartile: 'Q1', source: 'JCR' }],
  [['Nature Physics', 'Nat. Phys.'], { impactFactor: 17.6, quartile: 'Q1', source: 'JCR' }],
  [['Nature Synthesis', 'Nat. Synth.'], { impactFactor: 16.0, quartile: 'Q1', source: 'JCR' }],
  [['Nature Communications', 'Nat. Commun.'], { impactFactor: 14.7, quartile: 'Q1', source: 'JCR' }],
  [['Science Advances', 'Sci. Adv.'], { impactFactor: 11.7, quartile: 'Q1', source: 'JCR' }],
  [['Proceedings of the National Academy of Sciences', 'PNAS'], { impactFactor: 9.4, quartile: 'Q1', source: 'JCR' }],
  [['National Science Review', 'Natl. Sci. Rev.'], { impactFactor: 16.3, quartile: 'Q1', source: 'JCR' }],
  [['Science Bulletin', 'Sci. Bull.'], { impactFactor: 18.8, quartile: 'Q1', source: 'JCR' }],

  // 综述顶刊
  [['Chemical Reviews', 'Chem. Rev.'], { impactFactor: 51.4, quartile: 'Q1', source: 'JCR' }],
  [['Chemical Society Reviews', 'Chem. Soc. Rev.'], { impactFactor: 40.4, quartile: 'Q1', source: 'JCR' }],
  [['Accounts of Chemical Research', 'Acc. Chem. Res.'], { impactFactor: 16.4, quartile: 'Q1', source: 'JCR' }],
  [['Progress in Materials Science', 'Prog. Mater. Sci.'], { impactFactor: 33.6, quartile: 'Q1', source: 'JCR' }],
  [['Materials Science and Engineering: R: Reports', 'Mater. Sci. Eng. R Rep.'], { impactFactor: 31.6, quartile: 'Q1', source: 'JCR' }],
  [['Coordination Chemistry Reviews', 'Coord. Chem. Rev.'], { impactFactor: 20.3, quartile: 'Q1', source: 'JCR' }],
  [['Energy & Environmental Science', 'Energy Environ. Sci.', 'EES'], { impactFactor: 32.4, quartile: 'Q1', source: 'JCR' }],
  [['Joule'], { impactFactor: 38.6, quartile: 'Q1', source: 'JCR' }],
  [['Chem'], { impactFactor: 19.1, quartile: 'Q1', source: 'JCR' }],
  [['Matter'], { impactFactor: 17.3, quartile: 'Q1', source: 'JCR' }],

  // 材料与纳米顶刊
  [['Advanced Materials', 'Adv. Mater.'], { impactFactor: 27.4, quartile: 'Q1', source: 'JCR' }],
  [['Advanced Energy Materials', 'Adv. Energy Mater.'], { impactFactor: 24.4, quartile: 'Q1', source: 'JCR' }],
  [['Advanced Functional Materials', 'Adv. Funct. Mater.'], { impactFactor: 18.5, quartile: 'Q1', source: 'JCR' }],
  [['Advanced Science', 'Adv. Sci.'], { impactFactor: 14.3, quartile: 'Q1', source: 'JCR' }],
  [['ACS Nano'], { impactFactor: 15.8, quartile: 'Q1', source: 'JCR' }],
  [['Nano Letters', 'Nano Lett.'], { impactFactor: 9.6, quartile: 'Q1', source: 'JCR' }],
  [['Nano Today'], { impactFactor: 13.2, quartile: 'Q1', source: 'JCR' }],
  [['Nano Energy'], { impactFactor: 16.8, quartile: 'Q1', source: 'JCR' }],
  [['Nano-Micro Letters', 'Nano-Micro Lett.'], { impactFactor: 31.6, quartile: 'Q1', source: 'JCR' }],
  [['Materials Today', 'Mater. Today'], { impactFactor: 21.1, quartile: 'Q1', source: 'JCR' }],
  [['Small'], { impactFactor: 13.0, quartile: 'Q1', source: 'JCR' }],
  [['Small Methods'], { impactFactor: 10.7, quartile: 'Q1', source: 'JCR' }],
  [['Small Structures'], { impactFactor: 13.9, quartile: 'Q1', source: 'JCR' }],
  [['InfoMat'], { impactFactor: 22.7, quartile: 'Q1', source: 'JCR' }],
  [['Carbon Energy'], { impactFactor: 19.5, quartile: 'Q1', source: 'JCR' }],
  [['eScience'], { impactFactor: 42.9, quartile: 'Q1', source: 'JCR' }],
  [['Energy Storage Materials', 'Energy Storage Mater.'], { impactFactor: 18.9, quartile: 'Q1', source: 'JCR' }],
  [['Materials Horizons', 'Mater. Horiz.'], { impactFactor: 12.2, quartile: 'Q1', source: 'JCR' }],
  [['ACS Energy Letters', 'ACS Energy Lett.'], { impactFactor: 19.3, quartile: 'Q1', source: 'JCR' }],
  [['ACS Materials Letters', 'ACS Mater. Lett.'], { impactFactor: 9.6, quartile: 'Q1', source: 'JCR' }],
  [['Journal of Materials Chemistry A', 'J. Mater. Chem. A'], { impactFactor: 10.7, quartile: 'Q1', source: 'JCR' }],
  [['Journal of Materials Chemistry B', 'J. Mater. Chem. B'], { impactFactor: 6.1, quartile: 'Q1', source: 'JCR' }],
  [['Journal of Materials Chemistry C', 'J. Mater. Chem. C'], { impactFactor: 5.7, quartile: 'Q1', source: 'JCR' }],
  [['Chemistry of Materials', 'Chem. Mater.'], { impactFactor: 7.2, quartile: 'Q1', source: 'JCR' }],
  [['ACS Applied Materials & Interfaces', 'ACS Appl. Mater. Interfaces'], { impactFactor: 8.3, quartile: 'Q1', source: 'JCR' }],
  [['ACS Applied Nano Materials', 'ACS Appl. Nano Mater.'], { impactFactor: 5.3, quartile: 'Q2', source: 'JCR' }],
  [['ACS Applied Energy Materials', 'ACS Appl. Energy Mater.'], { impactFactor: 5.4, quartile: 'Q2', source: 'JCR' }],
  [['Nanoscale'], { impactFactor: 5.8, quartile: 'Q1', source: 'JCR' }],
  [['Nanoscale Horizons', 'Nanoscale Horiz.'], { impactFactor: 8.0, quartile: 'Q1', source: 'JCR' }],
  [['Carbon'], { impactFactor: 10.5, quartile: 'Q1', source: 'JCR' }],
  [['Acta Materialia', 'Acta Mater.'], { impactFactor: 8.3, quartile: 'Q1', source: 'JCR' }],
  [['Scripta Materialia', 'Scr. Mater.'], { impactFactor: 5.4, quartile: 'Q1', source: 'JCR' }],
  [['Journal of Materials Science & Technology', 'J. Mater. Sci. Technol.', 'JMST'], { impactFactor: 11.2, quartile: 'Q1', source: 'JCR' }],
  [['Materials & Design', 'Mater. Des.'], { impactFactor: 7.6, quartile: 'Q1', source: 'JCR' }],
  [['Composites Part B: Engineering', 'Compos. Part B Eng.'], { impactFactor: 12.7, quartile: 'Q1', source: 'JCR' }],
  [['Ceramics International', 'Ceram. Int.'], { impactFactor: 5.1, quartile: 'Q1', source: 'JCR' }],
  [['Journal of Alloys and Compounds', 'J. Alloys Compd.'], { impactFactor: 5.8, quartile: 'Q1', source: 'JCR' }],
  [['Materials Letters', 'Mater. Lett.'], { impactFactor: 2.7, quartile: 'Q2', source: 'JCR' }],
  [['Materials Research Bulletin', 'Mater. Res. Bull.'], { impactFactor: 5.3, quartile: 'Q2', source: 'JCR' }],
  [['Applied Surface Science', 'Appl. Surf. Sci.'], { impactFactor: 6.3, quartile: 'Q1', source: 'JCR' }],
  [['Surfaces and Interfaces', 'Surf. Interfaces'], { impactFactor: 5.7, quartile: 'Q1', source: 'JCR' }],
  [['Journal of Power Sources', 'J. Power Sources'], { impactFactor: 8.1, quartile: 'Q1', source: 'JCR' }],
  [['Electrochimica Acta', 'Electrochim. Acta'], { impactFactor: 5.5, quartile: 'Q1', source: 'JCR' }],
  [['Journal of Energy Chemistry', 'J. Energy Chem.'], { impactFactor: 14.0, quartile: 'Q1', source: 'JCR' }],
  [['Rare Metals'], { impactFactor: 9.6, quartile: 'Q1', source: 'JCR' }],

  // 化学与催化顶刊
  [['Journal of the American Chemical Society', 'J. Am. Chem. Soc.', 'JACS'], { impactFactor: 14.4, quartile: 'Q1', source: 'JCR' }],
  [['Angewandte Chemie International Edition', 'Angew. Chem. Int. Ed.', 'Angewandte Chemie'], { impactFactor: 16.1, quartile: 'Q1', source: 'JCR' }],
  [['Chemical Science', 'Chem. Sci.'], { impactFactor: 7.6, quartile: 'Q1', source: 'JCR' }],
  [['CCS Chemistry', 'CCS Chem.'], { impactFactor: 9.4, quartile: 'Q1', source: 'JCR' }],
  [['ACS Central Science', 'ACS Cent. Sci.'], { impactFactor: 12.7, quartile: 'Q1', source: 'JCR' }],
  [['ACS Catalysis', 'ACS Catal.'], { impactFactor: 11.3, quartile: 'Q1', source: 'JCR' }],
  [['Applied Catalysis B: Environment and Energy', 'Applied Catalysis B: Environmental', 'Appl. Catal. B Environ.', 'Appl. Catal. B'], { impactFactor: 20.2, quartile: 'Q1', source: 'JCR' }],
  [['Applied Catalysis A: General', 'Appl. Catal. A Gen.'], { impactFactor: 4.7, quartile: 'Q2', source: 'JCR' }],
  [['Journal of Catalysis', 'J. Catal.'], { impactFactor: 6.5, quartile: 'Q1', source: 'JCR' }],
  [['Chinese Journal of Catalysis', 'Chin. J. Catal.'], { impactFactor: 15.7, quartile: 'Q1', source: 'JCR' }],
  [['ChemCatChem'], { impactFactor: 3.8, quartile: 'Q2', source: 'JCR' }],
  [['Catalysis Science & Technology', 'Catal. Sci. Technol.'], { impactFactor: 4.4, quartile: 'Q2', source: 'JCR' }],
  [['Catalysis Today', 'Catal. Today'], { impactFactor: 5.2, quartile: 'Q2', source: 'JCR' }],
  [['Chemical Communications', 'Chem. Commun.'], { impactFactor: 4.3, quartile: 'Q2', source: 'JCR' }],
  [['Inorganic Chemistry', 'Inorg. Chem.'], { impactFactor: 4.3, quartile: 'Q1', source: 'JCR' }],
  [['Inorganic Chemistry Frontiers', 'Inorg. Chem. Front.'], { impactFactor: 6.1, quartile: 'Q1', source: 'JCR' }],
  [['Journal of Physical Chemistry Letters', 'J. Phys. Chem. Lett.'], { impactFactor: 4.8, quartile: 'Q2', source: 'JCR' }],
  [['Journal of Physical Chemistry C', 'J. Phys. Chem. C'], { impactFactor: 3.3, quartile: 'Q2', source: 'JCR' }],
  [['Physical Chemistry Chemical Physics', 'Phys. Chem. Chem. Phys.', 'PCCP'], { impactFactor: 2.9, quartile: 'Q2', source: 'JCR' }],
  [['Langmuir'], { impactFactor: 3.7, quartile: 'Q2', source: 'JCR' }],
  [['Dalton Transactions', 'Dalton Trans.'], { impactFactor: 3.5, quartile: 'Q2', source: 'JCR' }],
  [['Journal of Colloid and Interface Science', 'J. Colloid Interface Sci.'], { impactFactor: 9.4, quartile: 'Q1', source: 'JCR' }],
  [['Colloids and Surfaces A: Physicochemical and Engineering Aspects', 'Colloids Surf. A'], { impactFactor: 4.9, quartile: 'Q2', source: 'JCR' }],
  [['Analytical Chemistry', 'Anal. Chem.'], { impactFactor: 6.7, quartile: 'Q1', source: 'JCR' }],
  [['Biosensors and Bioelectronics', 'Biosens. Bioelectron.'], { impactFactor: 10.7, quartile: 'Q1', source: 'JCR' }],
  [['Sensors and Actuators B: Chemical', 'Sens. Actuators B Chem.'], { impactFactor: 8.0, quartile: 'Q1', source: 'JCR' }],

  // 环境、化工、能源
  [['Environmental Science & Technology', 'Environ. Sci. Technol.', 'ES&T'], { impactFactor: 10.8, quartile: 'Q1', source: 'JCR' }],
  [['Environmental Science & Technology Letters', 'Environ. Sci. Technol. Lett.'], { impactFactor: 8.9, quartile: 'Q1', source: 'JCR' }],
  [['Water Research', 'Water Res.'], { impactFactor: 11.4, quartile: 'Q1', source: 'JCR' }],
  [['Chemical Engineering Journal', 'Chem. Eng. J.'], { impactFactor: 13.3, quartile: 'Q1', source: 'JCR' }],
  [['Journal of Hazardous Materials', 'J. Hazard. Mater.'], { impactFactor: 12.2, quartile: 'Q1', source: 'JCR' }],
  [['Separation and Purification Technology', 'Sep. Purif. Technol.'], { impactFactor: 8.1, quartile: 'Q1', source: 'JCR' }],
  [['Journal of Cleaner Production', 'J. Clean. Prod.'], { impactFactor: 9.7, quartile: 'Q1', source: 'JCR' }],
  [['Journal of Environmental Chemical Engineering', 'J. Environ. Chem. Eng.'], { impactFactor: 7.4, quartile: 'Q1', source: 'JCR' }],
  [['Journal of Environmental Management', 'J. Environ. Manage.'], { impactFactor: 8.0, quartile: 'Q1', source: 'JCR' }],
  [['Science of the Total Environment', 'Sci. Total Environ.'], { impactFactor: 8.2, quartile: 'Q1', source: 'JCR' }],
  [['Chemosphere'], { impactFactor: 8.1, quartile: 'Q1', source: 'JCR' }],
  [['Desalination'], { impactFactor: 8.3, quartile: 'Q1', source: 'JCR' }],
  [['Journal of Membrane Science', 'J. Membr. Sci.'], { impactFactor: 8.4, quartile: 'Q1', source: 'JCR' }],
  [['International Journal of Hydrogen Energy', 'Int. J. Hydrogen Energy'], { impactFactor: 8.1, quartile: 'Q1', source: 'JCR' }],
  [['Solar RRL'], { impactFactor: 6.0, quartile: 'Q1', source: 'JCR' }],
  [['Solar Energy Materials and Solar Cells', 'Sol. Energy Mater. Sol. Cells'], { impactFactor: 6.3, quartile: 'Q1', source: 'JCR' }],
  [['ACS Sustainable Chemistry & Engineering', 'ACS Sustain. Chem. Eng.'], { impactFactor: 7.1, quartile: 'Q1', source: 'JCR' }],
  [['Green Chemistry', 'Green Chem.'], { impactFactor: 9.3, quartile: 'Q1', source: 'JCR' }],
  [['Journal of Photochemistry and Photobiology A: Chemistry', 'J. Photochem. Photobiol. A'], { impactFactor: 4.1, quartile: 'Q2', source: 'JCR' }],
  [['Journal of Photochemistry and Photobiology C: Photochemistry Reviews'], { impactFactor: 16.0, quartile: 'Q1', source: 'JCR' }],
  [['Fuel'], { impactFactor: 6.7, quartile: 'Q1', source: 'JCR' }],
  [['Energy'], { impactFactor: 9.0, quartile: 'Q1', source: 'JCR' }],
  [['Applied Energy', 'Appl. Energy'], { impactFactor: 10.1, quartile: 'Q1', source: 'JCR' }],
  [['Advanced Powder Technology', 'Adv. Powder Technol.'], { impactFactor: 4.2, quartile: 'Q2', source: 'JCR' }],
  [['Powder Technology', 'Powder Technol.'], { impactFactor: 4.5, quartile: 'Q2', source: 'JCR' }],
  [['Industrial & Engineering Chemistry Research', 'Ind. Eng. Chem. Res.'], { impactFactor: 3.8, quartile: 'Q2', source: 'JCR' }],
  [['AIChE Journal', 'AIChE J.'], { impactFactor: 3.5, quartile: 'Q2', source: 'JCR' }],

  // 生物医学与物理常见刊
  [['Biomaterials'], { impactFactor: 12.8, quartile: 'Q1', source: 'JCR' }],
  [['Bioactive Materials', 'Bioact. Mater.'], { impactFactor: 18.0, quartile: 'Q1', source: 'JCR' }],
  [['Journal of Controlled Release', 'J. Control. Release'], { impactFactor: 10.5, quartile: 'Q1', source: 'JCR' }],
  [['Acta Biomaterialia', 'Acta Biomater.'], { impactFactor: 9.4, quartile: 'Q1', source: 'JCR' }],
  [['Physical Review Letters', 'Phys. Rev. Lett.', 'PRL'], { impactFactor: 8.1, quartile: 'Q1', source: 'JCR' }],
  [['Physical Review B', 'Phys. Rev. B'], { impactFactor: 3.2, quartile: 'Q2', source: 'JCR' }],
  [['Applied Physics Letters', 'Appl. Phys. Lett.'], { impactFactor: 3.5, quartile: 'Q2', source: 'JCR' }],
  [['Journal of Applied Physics', 'J. Appl. Phys.'], { impactFactor: 2.7, quartile: 'Q2', source: 'JCR' }],
  [['Optical Materials', 'Opt. Mater.'], { impactFactor: 3.8, quartile: 'Q2', source: 'JCR' }],
  [['Journal of Luminescence', 'J. Lumin.'], { impactFactor: 3.3, quartile: 'Q2', source: 'JCR' }],
  [['RSC Advances', 'RSC Adv.'], { impactFactor: 3.9, quartile: 'Q2', source: 'JCR' }],
  [['Scientific Reports', 'Sci. Rep.'], { impactFactor: 3.8, quartile: 'Q1', source: 'JCR' }],
  [['ACS Omega'], { impactFactor: 3.7, quartile: 'Q2', source: 'JCR' }],
  [['Molecules'], { impactFactor: 4.2, quartile: 'Q2', source: 'JCR' }],
  [['Catalysts'], { impactFactor: 3.8, quartile: 'Q2', source: 'JCR' }],
  [['Nanomaterials'], { impactFactor: 4.4, quartile: 'Q2', source: 'JCR' }]
]

const BUILTIN_MAP = new Map<string, JournalMetric>()
for (const [names, metric] of BUILTIN_JOURNAL_ENTRIES) {
  for (const name of names) {
    BUILTIN_MAP.set(normalizeJournalName(name), metric)
  }
}

let cachedDynamicMetrics: Record<string, JournalMetric> | null = null

function getMetricsCachePath(): string {
  return path.join(app.getPath('userData'), 'journal-metrics-cache.json')
}

function loadDynamicCache(): Record<string, JournalMetric> {
  if (cachedDynamicMetrics) return cachedDynamicMetrics
  try {
    const p = getMetricsCachePath()
    if (fs.existsSync(p)) {
      const parsed = JSON.parse(fs.readFileSync(p, 'utf-8'))
      if (parsed && typeof parsed === 'object') {
        cachedDynamicMetrics = parsed
        return cachedDynamicMetrics!
      }
    }
  } catch {
    // ignore broken cache
  }
  cachedDynamicMetrics = {}
  return cachedDynamicMetrics
}

function saveDynamicCache(cache: Record<string, JournalMetric>): void {
  cachedDynamicMetrics = cache
  try {
    const p = getMetricsCachePath()
    fs.mkdirSync(path.dirname(p), { recursive: true })
    fs.writeFileSync(p, JSON.stringify(cache, null, 2), 'utf-8')
  } catch {
    // ignore write error
  }
}

/**
 * 尝试从 Zotero extra 字段解析 EasyScholar / Ethereal Style 等插件写入的 IF 与分区
 */
export function parseMetricFromExtra(extra: string): JournalMetric | null {
  if (!extra) return null
  const ifMatch = extra.match(/(?:^|[\s;|,])(?:IF|Impact\s*Factor|影响因子)\s*[:=：]?\s*(\d{1,3}(?:\.\d{1,2})?)/i)
  if (!ifMatch) return null
  const val = parseFloat(ifMatch[1])
  if (!Number.isFinite(val) || val <= 0 || val > 500) return null
  const qMatch = extra.match(/\b(Q[1-4])\b/i)
  return {
    impactFactor: Math.round(val * 10) / 10,
    quartile: qMatch ? qMatch[1].toUpperCase() : undefined,
    approx: false,
    source: 'Zotero'
  }
}

/**
 * 同步本地秒查（Zotero extra -> 内置常见期刊表 -> 本机 OpenAlex 持久化缓存）
 */
export function lookupLocalJournalMetric(
  publication: string,
  extra = ''
): JournalMetric | null {
  const fromExtra = parseMetricFromExtra(extra)
  if (fromExtra) return fromExtra

  const norm = normalizeJournalName(publication)
  if (!norm) return null

  const builtin = BUILTIN_MAP.get(norm)
  if (builtin) return builtin

  const dyn = loadDynamicCache()
  if (dyn[norm]) return dyn[norm]

  return null
}

/**
 * 后台按需向免费开放学术库 OpenAlex 查询未知期刊的 2 年平均被引（近似 IF）并永久缓存到本机
 */
export async function fetchMissingJournalMetrics(
  journalNames: string[]
): Promise<Record<string, JournalMetric>> {
  const dyn = loadDynamicCache()
  const uniqueUnknown: Array<{ raw: string; norm: string }> = []
  const seen = new Set<string>()

  for (const raw of journalNames) {
    const norm = normalizeJournalName(raw)
    if (!norm || seen.has(norm)) continue
    seen.add(norm)
    if (BUILTIN_MAP.has(norm) || dyn[norm]) continue
    uniqueUnknown.push({ raw: raw.trim(), norm })
  }

  // 单次最多后台补查 20 个未缓存期刊，避免网络请求过多
  const batch = uniqueUnknown.slice(0, 20)
  const newlyFound: Record<string, JournalMetric> = {}

  for (const item of batch) {
    try {
      const url = `https://api.openalex.org/sources?search=${encodeURIComponent(item.raw)}&per-page=3&select=display_name,summary_stats`
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 5000)
      const res = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'PaperReaderDesktop/0.1 (mailto:research-reader@example.com)'
        }
      })
      clearTimeout(timer)
      if (!res.ok) continue
      const data = (await res.json()) as {
        results?: Array<{
          display_name?: string
          summary_stats?: { '2yr_mean_citedness'?: number }
        }>
      }
      const results = data.results || []
      // 优先精确匹配归一化名，否则取第一条高相关结果（需词面重合度足够）
      const hit =
        results.find((r) => normalizeJournalName(r.display_name || '') === item.norm) ||
        results.find((r) => {
          const rn = normalizeJournalName(r.display_name || '')
          return rn.includes(item.norm) || item.norm.includes(rn)
        })
      const val = hit?.summary_stats?.['2yr_mean_citedness']
      if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
        const metric: JournalMetric = {
          impactFactor: Math.round(val * 10) / 10,
          approx: true,
          source: 'OpenAlex'
        }
        dyn[item.norm] = metric
        newlyFound[item.norm] = metric
      }
    } catch {
      // 网络离线或超时静默忽略，不影响本地使用
    }
  }

  if (Object.keys(newlyFound).length > 0) {
    saveDynamicCache(dyn)
  }
  return newlyFound
}
