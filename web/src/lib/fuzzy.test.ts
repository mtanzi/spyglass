import { expect, test } from 'vitest'
import { fuzzyMatch } from './fuzzy'

const score = (q: string, t: string) => fuzzyMatch(q, t)?.score ?? null

test('an empty query matches everything and marks nothing', () => {
  expect(fuzzyMatch('  ', 'anything')).toEqual({ score: 0, ranges: [], exact: true })
})

test('case is ignored and a substring is marked', () => {
  expect(fuzzyMatch('SESS', 'my-session-7')?.ranges).toEqual([[3, 7]])
})

test('characters in order match with gaps; a missing character does not', () => {
  expect(fuzzyMatch('cld', 'claude')?.ranges).toEqual([[0, 2], [4, 5]])
  expect(fuzzyMatch('cdl', 'claude')).toBeNull()
})

test('every word must match, in any order, across the text', () => {
  expect(fuzzyMatch('12-03 claude', 'sess-1 claude-code 2026-12-03 14:05')).not.toBeNull()
  expect(fuzzyMatch('12-03 gemini', 'sess-1 claude-code 2026-12-03 14:05')).toBeNull()
})

test('a substring beats a subsequence, and the start of a word beats the middle of one', () => {
  expect(score('code', 'claude-code')!).toBeGreaterThan(score('code', 'cxoxdxe')!)
  expect(score('code', 'claude-code')!).toBeGreaterThan(score('code', 'unicode')!)
  expect(score('claude', 'claude-code')!).toBeGreaterThan(score('code', 'claude-code')!)
})

test('a tighter text ranks above a looser one for the same hit', () => {
  expect(score('opus', 'opus')!).toBeGreaterThan(score('opus', 'opus-with-a-very-long-suffix')!)
})

test('overlapping hits of different words merge into one range', () => {
  expect(fuzzyMatch('clau laude', 'claude')?.ranges).toEqual([[0, 6]])
})

test('a match is exact only when every word is found as typed', () => {
  expect(fuzzyMatch('code', 'claude-code')?.exact).toBe(true)
  expect(fuzzyMatch('cld', 'claude')?.exact).toBe(false)
  expect(fuzzyMatch('claude cd', 'claude-code')?.exact).toBe(false)
})
