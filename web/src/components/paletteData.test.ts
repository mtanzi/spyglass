import { afterEach, expect, test, vi } from 'vitest'
import {
  MAX_RECENTS,
  PER_KIND,
  RECENT_STORAGE_KEY,
  asCallId,
  callItem,
  modelItem,
  readRecents,
  saveRecent,
  searchPalette,
  sessionItem,
  viewItems,
} from './paletteData'
import type { PaletteItem } from './paletteData'

afterEach(() => {
  vi.restoreAllMocks()
  window.localStorage.clear()
})

// Built from local time, so the expected "2026-12-03 14:05" holds in any time zone.
const startedAt = new Date(2026, 11, 3, 14, 5).toISOString()
const sessions = [
  sessionItem({ session_key: 'team/a:1', client: 'claude-code', first_ts: startedAt }),
  sessionItem({ session_key: 'nightly-eval', client: 'sdk', first_ts: new Date(2026, 10, 20, 2, 30).toISOString() }),
]
const calls = [
  callItem({ id: '0190a1b2-0000-7000-8000-00000000abcd', ts: startedAt, model: 'claude-opus-5-5', client: 'sdk' }),
]
const sources = { views: viewItems, models: [modelItem('claude-opus-5-5'), modelItem('claude-haiku-5-5')], sessions, calls }

const headings = (q: string) => searchPalette(sources, [], q).map((g) => g.heading)

test('an empty query lists the recent entries, then every view', () => {
  const recent = [modelItem('claude-haiku-5-5')]
  const groups = searchPalette(sources, recent, '')
  expect(groups.map((g) => g.heading)).toEqual(['Recent', 'Views'])
  expect(groups[1].items).toHaveLength(viewItems.length)
  expect(searchPalette(sources, [], '').map((g) => g.heading)).toEqual(['Views'])
})

test('a session is found by its key, its client and its start time', () => {
  const first = (q: string) => searchPalette(sources, [], q).find((g) => g.heading === 'Sessions')?.items[0].id
  expect(first('team/a')).toBe('team/a:1')
  expect(first('sdk')).toBe('nightly-eval')
  expect(first('2026-12-03 14:05')).toBe('team/a:1')
  expect(first('2026-12')).toBe('team/a:1')
})

test('a call is found by a part of its id', () => {
  const hit = searchPalette(sources, [], 'abcd').find((g) => g.heading === 'Calls')
  expect(hit?.items.map((i) => i.id)).toEqual(['0190a1b2-0000-7000-8000-00000000abcd'])
})

test('a call is not found by its model, client or start time', () => {
  const calls = (q: string) => searchPalette(sources, [], q).find((g) => g.heading === 'Calls')
  expect(calls('claude-opus')).toBeUndefined()
  expect(calls('sdk')).toBeUndefined()
  expect(calls('2026-12-03 14:05')).toBeUndefined()
})

test('a query ranks each kind on its own and drops the kinds with no hit', () => {
  expect(headings('haiku')).toEqual(['Models'])
  expect(headings('cost')).toEqual(['Views'])
  expect(headings('zzzzqq')).toEqual([])
})

test('only the label is marked, even when the match is in the detail text', () => {
  const group = searchPalette(sources, [], 'claude-code').find((g) => g.heading === 'Sessions')!
  expect(group.items[0].ranges).toEqual([])
  const model = searchPalette(sources, [], 'opus').find((g) => g.heading === 'Models')!
  expect(model.items[0].ranges).toEqual([[7, 11]])
})

test('no kind lists more than PER_KIND results', () => {
  const many = Array.from({ length: PER_KIND + 4 }, (_, i) => modelItem(`model-${i}`))
  const group = searchPalette({ ...sources, models: many }, [], 'model').find((g) => g.heading === 'Models')!
  expect(group.items).toHaveLength(PER_KIND)
})

test('characters in order only fill the list when nothing contains the query as typed', () => {
  const ids = ['0190a1b2-0000-7000-8000-000000000007', '0190a1b2-0000-7000-8000-000000000070', '0190a1b2-0007-7000-8000-000000000100']
  const calls = ids.map((id) => callItem({ id, ts: startedAt, model: 'm', client: 'c' }))
  const hits = (q: string) =>
    searchPalette({ ...sources, calls }, [], q).find((g) => g.heading === 'Calls')?.items.map((i) => i.id)
  // "000000000007" is in the first id as typed; the others hold the same characters in order only.
  expect(hits('000000000007')).toEqual([ids[0]])
  // Nothing holds "cld5" as typed, so the characters in order are the answer.
  expect(searchPalette(sources, [], 'cld5').find((g) => g.heading === 'Models')?.items).toHaveLength(2)
})

test('a call id is only taken in its canonical form', () => {
  expect(asCallId(' 0190A1B2-0000-7000-8000-00000000ABCD ')).toBe('0190a1b2-0000-7000-8000-00000000abcd')
  expect(asCallId('0190a1b2')).toBeNull()
})

const item = (id: string): PaletteItem => ({ kind: 'session', id, label: id, detail: 'd', extra: 'search only' })

test('an opened entry goes first, once, and only what is needed to show it is kept', () => {
  saveRecent(item('a'))
  saveRecent(item('b'))
  saveRecent(item('a'))
  expect(readRecents()).toEqual([
    { kind: 'session', id: 'a', label: 'a', detail: 'd' },
    { kind: 'session', id: 'b', label: 'b', detail: 'd' },
  ])
})

test('the recent list is capped', () => {
  for (let i = 0; i < MAX_RECENTS + 3; i++) saveRecent(item(`s${i}`))
  const ids = readRecents().map((r) => r.id)
  expect(ids).toHaveLength(MAX_RECENTS)
  expect(ids[0]).toBe(`s${MAX_RECENTS + 2}`)
})

test('stored recents that are not valid are dropped, not trusted', () => {
  window.localStorage.setItem(
    RECENT_STORAGE_KEY,
    JSON.stringify([
      { kind: 'view', id: 'removed-view', label: 'Old' },
      { kind: 'nope', id: 'x', label: 'x' },
      { kind: 'model', id: 7, label: 'x' },
      'text',
      { kind: 'model', id: 'm', label: 'm' },
    ]),
  )
  expect(readRecents()).toEqual([{ kind: 'model', id: 'm', label: 'm' }])
  window.localStorage.setItem(RECENT_STORAGE_KEY, '{not json')
  expect(readRecents()).toEqual([])
})

test('blocked storage gives no recents and does not throw', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('blocked')
  })
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('blocked')
  })
  expect(readRecents()).toEqual([])
  expect(() => saveRecent(item('a'))).not.toThrow()
})
