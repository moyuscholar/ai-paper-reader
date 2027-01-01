export type AttachmentRole = 'main' | 'si' | 'translation' | 'other'

export interface PaperDoc {
  id: string
  label: string // e.g., "主文", "SI", "SI-2", "双语版"
  title: string
  filePath: string
  role: AttachmentRole
  includeInContext: boolean
  exists: boolean
}

export interface ZoteroCollection {
  id: number
  name: string
  parentId: number | null
  itemCount: number
}

export interface ZoteroPaperItem {
  itemId: number
  key: string
  title: string
  creators: string
  allCreators?: string[]
  year: string
  publication: string
  doi?: string
  abstractText?: string
  impactFactor?: number | null
  impactFactorApprox?: boolean
  jcrQuartile?: string
  tags: string[]
  searchText: string
  collectionIds: number[]
  docs: PaperDoc[]
}

export interface ZoteroLibrarySnapshot {
  available: boolean
  dataDir: string
  reason?: string
  collections: ZoteroCollection[]
  items: ZoteroPaperItem[]
}

export type TranslateProvider = 'ollama' | 'free' | 'openai' | 'builtin'
export type GlossaryMode = 'builtin' | 'custom' | 'off'
export type BuiltinOfflineTierId = 'opus-mt-lite' | 'hy-mt3-q4' | 'hy-mt3-q8' | 'custom-gguf'

export interface GlossaryPackInfo {
  id: string
  name: string
  filePath: string
  count: number
  builtin: boolean
}

export interface GlossaryTermItem {
  source: string
  target: string
}

export interface OfflineTierStatus {
  id: BuiltinOfflineTierId
  name: string
  badge: string
  sizeLabel: string
  license: string
  hardwareHint: string
  desc: string
  engine: 'onnx' | 'llama'
  downloaded: boolean
  downloading: boolean
  progressPct: number
  downloadedMB: number
  totalMB: number
  filePath: string
}

export interface OfflineTranslateStatusSnapshot {
  llamaEngineReady: boolean
  modelsDir: string
  tiers: OfflineTierStatus[]
  customGgufPath: string
  customGgufExists: boolean
}

export interface OfflineDownloadProgressPayload {
  tierId: BuiltinOfflineTierId | 'llama-engine'
  stage: 'downloading' | 'extracting' | 'done' | 'error' | 'cancelled'
  progressPct: number
  downloadedMB: number
  totalMB: number
  message?: string
}

export interface AiModelProfile {
  id: string
  name: string
  baseUrl: string
  apiKey: string
  model: string
}

export interface QuoteItem {
  id: string
  text: string
  docLabel: string
  page: number
}

export interface QuickPromptItem {
  id: string
  label: string
  prompt: string
}

export type CloseAction = 'ask' | 'tray' | 'quit'

export interface BackupExportOptions {
  includeBasicSettings: boolean
  includeQuickPrompts: boolean
  includePenPalette: boolean
  includeGlossary: boolean
  includeAiModels: boolean
  includeApiKeys: boolean
  includeAnnotations: boolean
}

export interface AppSettings {
  zoteroDataDir: string
  glossaryPath: string
  glossaryMode?: GlossaryMode
  activeGlossaryIds?: string[]
  closeAction?: CloseAction
  translateProvider: TranslateProvider
  builtinOfflineTier?: BuiltinOfflineTierId
  builtinCustomGgufPath?: string
  ollamaHost: string
  ollamaTranslateModel: string
  autoTranslateOnSelect: boolean
  cleanPdfLineBreaks: boolean
  aiBaseUrl: string
  aiApiKey: string
  aiModel: string
  aiProfiles: AiModelProfile[]
  activeAiProfileId: string
  quickPrompts: QuickPromptItem[]
  multiQuickPrompts?: QuickPromptItem[]
  penPalette?: string[]
}

export interface DocPageText {
  docId: string
  docLabel: string
  role: AttachmentRole
  page: number
  text: string
}

export interface ChatCitationTarget {
  docLabel: string
  page: number
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  imageDataUrl?: string
  selectedQuote?: string
  quotes?: QuoteItem[]
  modelLabel?: string
  contextSummary?: string
  error?: boolean
}

export interface TranslateRequest {
  requestId: string
  text: string
  contextTitle?: string
}

export interface AskPaperRequest {
  requestId: string
  question: string
  paperTitle: string
  history: Array<{ role: 'user' | 'assistant'; content: string }>
  pages: DocPageText[]
  activeDocLabel?: string
  activePage?: number
  selectedQuote?: string
  quotes?: QuoteItem[]
  imageDataUrl?: string
}

export interface StreamChunkPayload {
  requestId: string
  delta?: string
  done?: boolean
  error?: string
  meta?: string
  glossaryHits?: Array<{ source: string; target: string }>
}

export interface ExternalOpenPayload {
  title: string
  zoteroItemId: number | null
  docs: PaperDoc[]
  activeDocId: string
}

export type HighlightColor = 'yellow' | 'green' | 'blue' | 'pink'

export interface PdfHighlightRect {
  leftPct: number
  topPct: number
  widthPct: number
  heightPct: number
}

export interface PdfHighlightItem {
  id: string
  docKey: string
  docLabel: string
  page: number
  color: HighlightColor
  text: string
  createdAt: number
  rects: PdfHighlightRect[]
}

export interface PdfStrokePoint {
  xPct: number
  yPct: number
}

export interface PdfStrokeItem {
  id: string
  page: number
  color: string
  width: number
  points: PdfStrokePoint[]
  createdAt: number
}

export interface PdfNoteItem {
  id: string
  page: number
  xPct: number
  yPct: number
  text: string
  color: HighlightColor
  collapsed?: boolean
  createdAt: number
}

export interface PdfDocAnnotations {
  highlights: PdfHighlightItem[]
  strokes: PdfStrokeItem[]
  notes: PdfNoteItem[]
  docNote?: string
}

export interface SaveBundleOptions {
  includeAnnotatedPdf: boolean
  overwriteOriginalPdf?: boolean
  pdfIncludeStrokes?: boolean
  pdfIncludeNotes?: boolean
  pdfIncludeHighlights?: boolean
  includeNotesMd: boolean
  includeQaMd: boolean
}

export interface SaveBundlePayload {
  sourcePdfPath: string
  defaultTitle: string
  annotations: PdfDocAnnotations
  options: SaveBundleOptions
  notesMarkdown: string
  qaMarkdown: string
}

