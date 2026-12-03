import { fuzzyMatch } from '../lib/fuzzy'

/** What a palette entry opens. */
export type PaletteKind = 'view' | 'model' | 'session' | 'call'

export interface PaletteItem {
  kind: PaletteKind
  /** View id, model name, session key or call id: what the target is built from. */
  id: string
  label: string
  /** A second line of context, shown dim. */
  detail?: string
  /** Text that only the search reads, after the label. */
  extra?: string
}

/** An item with the label ranges that matched, for highlighting. */
export interface PaletteResult extends PaletteItem {
  ranges: [number, number][]
}

export interface PaletteGroup {
  heading: string
  items: PaletteResult[]
}

/** The views the palette opens (ADR 0052, ADR 0059): every route, and the cost section of the overview. */
export const VIEWS = [
  { id: 'overview', label: 'Overview', detail: 'Activity, problems and recent calls' },
  { id: 'overview-cost', label: 'Overview · Cost', detail: 'Spend per month, project and hour' },
  { id: 'calls', label: 'Call log', detail: 'Every call, newest first' },
  { id: 'sessions', label: 'Session list', detail: 'Calls grouped by session' },
  { id: 'tools', label: 'Tool calls', detail: 'Tool uses and their results' },
  { id: 'cost', label: 'Cost', detail: 'Cost grouped by model, key, client or session' },
  { id: 'config', label: 'Config', detail: 'The running configuration' },
] as const
export type ViewId = (typeof VIEWS)[number]['id']

export const viewItems: PaletteItem[] = VIEWS.map((v) => ({ kind: 'view', ...v }))

const pad = (n: number) => String(n).padStart(2, '0')

/** A start time as the palette searches it, in local time: "2026-12-03 14:05". */
export function formatStart(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export interface SessionLike {
  session_key: string
  client: string
  first_ts: string
}
export function sessionItem(s: SessionLike): PaletteItem {
  const start = formatStart(s.first_ts)
  return {
    kind: 'session',
    id: s.session_key,
    label: s.session_key,
    detail: [s.client, start].filter(Boolean).join(' · '),
    extra: `${s.client} ${start}`,
  }
}

export interface CallLike {
  id: string
  ts: string
  model: string
  client: string
}
export function callItem(c: CallLike): PaletteItem {
  const start = formatStart(c.ts)
  return {
    kind: 'call',
    id: c.id,
    label: c.id,
    detail: [c.model, c.client, start].filter(Boolean).join(' · '),
    extra: `${c.model} ${c.client} ${start}`,
  }
}

export function modelItem(model: string): PaletteItem {
  return { kind: 'model', id: model, label: model, detail: 'Call log filtered by this model' }
}

/** A call id in its canonical form (UUIDv7, lowercase), as the API takes it. */
const CALL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export function asCallId(query: string): string | null {
  const id = query.trim().toLowerCase()
  return CALL_ID.test(id) ? id : null
}

/** The most results of one kind while a query is typed: the list stays short enough to scan. */
export const PER_KIND = 6

interface Scored {
  item: PaletteItem
  score: number
  ranges: [number, number][]
  exact: boolean
}

function rank(items: PaletteItem[], query: string): PaletteResult[] {
  const scored: Scored[] = []
  for (const item of items) {
    const text = item.extra ? `${item.label} ${item.extra}` : item.label
    const hit = fuzzyMatch(query, text)
    if (!hit) continue
    // Only ranges inside the label can be highlighted.
    const ranges = hit.ranges.flatMap(([s, e]) =>
      s < item.label.length ? [[s, Math.min(e, item.label.length)] as [number, number]] : [],
    )
    scored.push({ item, score: hit.score, ranges, exact: hit.exact })
  }
  // Characters in order with gaps only fill the list when nothing contains the query as typed:
  // a call id or a session key pasted whole must not bring up look-alikes.
  const hits = scored.some((s) => s.exact) ? scored.filter((s) => s.exact) : scored
  // Stable: items with the same score keep the order they came in (newest first).
  hits.sort((a, b) => b.score - a.score)
  return hits.slice(0, PER_KIND).map(({ item, ranges }) => ({ ...item, ranges }))
}

export interface PaletteSources {
  views: PaletteItem[]
  models: PaletteItem[]
  sessions: PaletteItem[]
  calls: PaletteItem[]
}

/**
 * The groups of results for a query. An empty query lists the recent entries
 * and the views. A query ranks each kind on its own and drops the empty
 * groups, in the order views, models, sessions, calls.
 */
export function searchPalette(sources: PaletteSources, recents: PaletteItem[], query: string): PaletteGroup[] {
  const groups: PaletteGroup[] = []
  if (query.trim() === '') {
    const plain = (items: PaletteItem[]) => items.map((item) => ({ ...item, ranges: [] }))
    if (recents.length > 0) groups.push({ heading: 'Recent', items: plain(recents) })
    groups.push({ heading: 'Views', items: plain(sources.views) })
    return groups
  }
  const kinds: [string, PaletteItem[]][] = [
    ['Views', sources.views],
    ['Models', sources.models],
    ['Sessions', sources.sessions],
    ['Calls', sources.calls],
  ]
  for (const [heading, items] of kinds) {
    const hits = rank(items, query)
    if (hits.length > 0) groups.push({ heading, items: hits })
  }
  return groups
}

export const RECENT_STORAGE_KEY = 'spyglass-palette-recent'
export const MAX_RECENTS = 6

const KINDS: readonly PaletteKind[] = ['view', 'model', 'session', 'call']
const VIEW_IDS: readonly string[] = VIEWS.map((v) => v.id)

function isRecent(value: unknown): value is PaletteItem {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  if (typeof v.id !== 'string' || typeof v.label !== 'string') return false
  if (v.detail !== undefined && typeof v.detail !== 'string') return false
  if (!KINDS.includes(v.kind as PaletteKind)) return false
  // A view that no longer exists is dropped.
  return v.kind !== 'view' || VIEW_IDS.includes(v.id)
}

/** The recent entries, newest first. Storage can be missing, blocked or hold anything: a bad value gives an empty list. */
export function readRecents(): PaletteItem[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(RECENT_STORAGE_KEY) ?? '[]')
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(isRecent)
      .slice(0, MAX_RECENTS)
      .map(({ kind, id, label, detail }) => ({ kind, id, label, ...(detail ? { detail } : {}) }))
  } catch {
    return []
  }
}

/** Puts an opened entry first. The same entry is not listed twice. A storage failure is ignored. */
export function saveRecent(item: PaletteItem): void {
  const { kind, id, label, detail } = item
  const next = [
    { kind, id, label, ...(detail ? { detail } : {}) },
    ...readRecents().filter((r) => !(r.kind === kind && r.id === id)),
  ].slice(0, MAX_RECENTS)
  try {
    window.localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Storage is unavailable: the entry is not remembered.
  }
}
