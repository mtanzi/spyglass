/** A match of a query in a text: a score (higher is better) and the matched character ranges. */
export interface FuzzyMatch {
  score: number
  /** Half-open [start, end) ranges of matched characters, in order and not overlapping. */
  ranges: [number, number][]
  /** Every word of the query is found as it is typed (a substring), not only as characters in order. */
  exact: boolean
}

const BOUNDARY = /[\s\-_/:.·@]/

function atBoundary(text: string, index: number): boolean {
  return index === 0 || BOUNDARY.test(text[index - 1])
}

/** One token: a substring wins over a subsequence, and a start of a word wins over the middle of one. */
function matchToken(token: string, text: string): FuzzyMatch | null {
  const at = text.indexOf(token)
  if (at >= 0) {
    // Prefer a hit at the start of a word, then an early one.
    let best = at
    for (let from = at; from >= 0; from = text.indexOf(token, from + 1)) {
      if (atBoundary(text, from)) {
        best = from
        break
      }
    }
    const score = 1000 + (atBoundary(text, best) ? 200 : 0) + (best === 0 ? 100 : 0) - best
    return { score, ranges: [[best, best + token.length]], exact: true }
  }
  // Subsequence: every character in order, with gaps.
  const positions: number[] = []
  let from = 0
  for (const ch of token) {
    const next = text.indexOf(ch, from)
    if (next < 0) return null
    positions.push(next)
    from = next + 1
  }
  let score = 100
  for (let i = 0; i < positions.length; i++) {
    score += 1
    if (i > 0 && positions[i] === positions[i - 1] + 1) score += 3
    if (atBoundary(text, positions[i])) score += 5
  }
  score -= positions[positions.length - 1] - positions[0] - (positions.length - 1)
  return { score, ranges: positions.map((p) => [p, p + 1] as [number, number]), exact: false }
}

function mergeRanges(ranges: [number, number][]): [number, number][] {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const out: [number, number][] = []
  for (const [start, end] of sorted) {
    const last = out[out.length - 1]
    if (last && start <= last[1]) last[1] = Math.max(last[1], end)
    else out.push([start, end])
  }
  return out
}

/**
 * Matches a query in a text, ignoring case. The query is split on spaces and
 * every word has to match, in any order: "claude 12-03" finds "2026-12-03
 * claude-code". A word matches as a substring, or else as characters in order
 * with gaps. An empty query matches everything with score 0. Returns null
 * when a word does not match.
 */
export function fuzzyMatch(query: string, text: string): FuzzyMatch | null {
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return { score: 0, ranges: [], exact: true }
  const haystack = text.toLowerCase()
  let score = 0
  const ranges: [number, number][] = []
  let exact = true
  for (const token of tokens) {
    const hit = matchToken(token, haystack)
    if (!hit) return null
    score += hit.score
    ranges.push(...hit.ranges)
    exact &&= hit.exact
  }
  // A tighter text is a better answer for the same query.
  score -= haystack.length / 100
  return { score, ranges: mergeRanges(ranges), exact }
}
