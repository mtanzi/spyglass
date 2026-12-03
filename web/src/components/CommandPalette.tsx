import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { detailQueryOptions, readQueryOptions } from '../api/queries'
import {
  asCallId,
  callItem,
  modelItem,
  readRecents,
  saveRecent,
  searchPalette,
  sessionItem,
  viewItems,
} from './paletteData'
import type { PaletteResult, ViewId } from './paletteData'
import { useRowNavigation } from './useRowNavigation'

const HOUR_MS = 60 * 60 * 1000
const WINDOW_MS = 30 * 24 * HOUR_MS
/** How many sessions and calls the palette loads to search in. Older ones are found in their lists. */
const LOAD_LIMIT = 200

/** True on Apple platforms, where the shortcut is ⌘K and not Ctrl+K. */
export function isApplePlatform(): boolean {
  return typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
}

/** Opens and closes the palette with ⌘K or Ctrl+K, on any page. */
export function useCommandPaletteShortcut(toggle: () => void) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'k') return
      e.preventDefault()
      if (!e.repeat) toggle()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [toggle])
}

/** A label with its matched characters marked. The mark is underlined too, so it does not rely on colour. */
function Highlighted({ text, ranges }: { text: string; ranges: [number, number][] }) {
  const parts: React.ReactNode[] = []
  let at = 0
  ranges.forEach(([start, end], i) => {
    if (start > at) parts.push(text.slice(at, start))
    parts.push(<mark key={i}>{text.slice(start, end)}</mark>)
    at = end
  })
  if (at < text.length) parts.push(text.slice(at))
  return <>{parts}</>
}

const KIND_LABEL = { view: 'View', model: 'Model', session: 'Session', call: 'Call' } as const

/**
 * The ⌘K command palette: jump to a view, a model, a session or a call.
 * Results are matched in the browser against what the admin API already
 * returns (recent sessions, calls and models); a full call id is also looked
 * up by itself, so any call can be opened. It is mounted only while open, so
 * each opening starts with an empty query and the recent entries.
 *
 * Focus is in the search field. ArrowDown and ArrowUp move the selection onto
 * the results with the shared row navigation; typing there goes back to the
 * field. Enter opens the selected entry and Esc closes.
 */
export function CommandPalette({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [recents] = useState(readRecents)
  const [since] = useState(() => new Date(Math.floor((Date.now() - WINDOW_MS) / HOUR_MS) * HOUR_MS).toISOString())
  const [opener] = useState(() => document.activeElement)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const listId = useId()

  const sessions = useQuery(readQueryOptions('/admin/sessions', { query: { from: since, limit: LOAD_LIMIT } }))
  const calls = useQuery(readQueryOptions('/admin/calls', { query: { from: since, limit: LOAD_LIMIT } }))
  const usage = useQuery(readQueryOptions('/admin/usage', { query: { from: since, group_by: 'model', grain: 'day' } }))
  const exactId = asCallId(query)
  const exactCall = useQuery({
    ...detailQueryOptions('/admin/calls/{id}', { path: { id: exactId ?? '' } }),
    enabled: exactId !== null,
  })

  const sessionItems = useMemo(() => (sessions.data?.sessions ?? []).map(sessionItem), [sessions.data])
  const callItems = useMemo(() => {
    const items = (calls.data?.calls ?? []).map(callItem)
    const found = exactId !== null && exactCall.data ? callItem(exactCall.data) : null
    return found && !items.some((c) => c.id === found.id) ? [found, ...items] : items
  }, [calls.data, exactId, exactCall.data])
  const modelItems = useMemo(() => {
    const names = new Set((usage.data?.buckets ?? []).map((b) => b.group).filter(Boolean))
    return [...names].sort().map(modelItem)
  }, [usage.data])

  const groups = useMemo(
    () => searchPalette({ views: viewItems, models: modelItems, sessions: sessionItems, calls: callItems }, recents, query),
    [modelItems, sessionItems, callItems, recents, query],
  )
  const results = useMemo(() => groups.flatMap((g) => g.items), [groups])

  const nav = useRowNavigation({ count: results.length, containerRef: listRef, scrollToIndex: () => {} })

  useEffect(() => {
    inputRef.current?.focus()
    return () => {
      // Give focus back to what opened the palette.
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
    }
  }, [opener])

  const open = (item: PaletteResult) => {
    saveRecent(item)
    onClose()
    void goTo(item)
  }
  const goTo = (item: PaletteResult) => {
    switch (item.kind) {
      case 'session':
        return navigate({ to: '/sessions/$key', params: { key: item.id }, search: {} })
      case 'call':
        return navigate({ to: '/calls/$id', params: { id: item.id }, search: {} })
      case 'model':
        return navigate({ to: '/calls', search: { model: [item.id] } })
      case 'view':
        return goToView(item.id as ViewId)
    }
  }
  const goToView = (id: ViewId) => {
    switch (id) {
      case 'overview':
        return navigate({ to: '/', search: {} })
      case 'overview-cost':
        return navigate({ to: '/', search: {}, hash: 'cost-title' })
      case 'calls':
        return navigate({ to: '/calls', search: {} })
      case 'sessions':
        return navigate({ to: '/sessions', search: {} })
      case 'tools':
        return navigate({ to: '/tools', search: {} })
      case 'cost':
        return navigate({ to: '/cost', search: {} })
      case 'config':
        return navigate({ to: '/admin/config', search: {} })
    }
  }

  const onInputKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      const item = results[nav.active]
      if (item) {
        e.preventDefault()
        open(item)
      }
    } else if (e.key === 'ArrowDown' && results.length > 0) {
      e.preventDefault()
      nav.focusRow(nav.active + 1)
    } else if (e.key === 'ArrowUp' && nav.active > 0) {
      e.preventDefault()
      nav.focusRow(nav.active - 1)
    }
  }

  const onRowKeyDown = (e: React.KeyboardEvent, index: number) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      open(results[index])
    } else if (e.key === 'ArrowUp' && index === 0) {
      e.preventDefault()
      inputRef.current?.focus()
    } else if ((e.key.length === 1 || e.key === 'Backspace') && !(e.ctrlKey || e.metaKey || e.altKey)) {
      // Typing goes to the search field; the key itself then lands in it.
      inputRef.current?.focus()
    } else {
      nav.onRowKeyDown(e, index)
    }
  }

  // Esc closes from the field and from a result. Tab stays inside the palette.
  const onDialogKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    } else if (e.key === 'Tab') {
      const stops = e.currentTarget.querySelectorAll<HTMLElement>('input, [tabindex="0"]')
      const first = stops[0]
      const last = stops[stops.length - 1]
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
  }

  const loading = [sessions, calls, usage].some((q) => q.isPending)
  const failed = [
    sessions.isError && 'sessions',
    calls.isError && 'calls',
    usage.isError && 'models',
  ].filter(Boolean)
  const trimmed = query.trim()
  const summary =
    results.length === 0 ? 'No results' : `${results.length} ${results.length === 1 ? 'result' : 'results'}`

  let index = 0
  return (
    <div
      className="palette-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onKeyDown={onDialogKeyDown}
      >
        <input
          ref={inputRef}
          className="palette-input"
          type="text"
          role="searchbox"
          aria-label="Search views, models, sessions and calls"
          aria-controls={listId}
          placeholder="Jump to a view, model, session or call…"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            nav.setActive(0)
          }}
          onKeyDown={onInputKeyDown}
        />
        <div id={listId} ref={listRef} className="palette-list" role="listbox" aria-label="Results">
          {groups.map((group) => (
            <div key={group.heading} role="group" aria-label={group.heading}>
              <div className="palette-heading" aria-hidden="true">
                {group.heading}
              </div>
              {group.items.map((item) => {
                const i = index++
                return (
                  <div
                    key={`${item.kind}:${item.id}`}
                    className="palette-option"
                    role="option"
                    data-index={i}
                    aria-selected={i === nav.active}
                    tabIndex={i === nav.active ? 0 : -1}
                    onClick={() => open(item)}
                    onMouseMove={() => i !== nav.active && nav.setActive(i)}
                    onKeyDown={(e) => onRowKeyDown(e, i)}
                  >
                    <span className="kind">{KIND_LABEL[item.kind]}</span>
                    <span className={item.kind === 'view' || item.kind === 'model' ? 'palette-label' : 'palette-label mono'}>
                      <Highlighted text={item.label} ranges={item.ranges} />
                    </span>
                    {item.detail && <span className="palette-detail dim">{item.detail}</span>}
                  </div>
                )
              })}
            </div>
          ))}
          {results.length === 0 && (
            <p className="palette-empty">{loading && trimmed ? 'Searching…' : trimmed ? `No results for “${trimmed}”` : 'Nothing to show'}</p>
          )}
        </div>
        <div className="palette-foot">
          <span className="palette-keys" aria-hidden="true">
            <kbd>↑</kbd>
            <kbd>↓</kbd> navigate <kbd>↵</kbd> open <kbd>esc</kbd> close
          </span>
          {failed.length > 0 ? (
            <span className="palette-status palette-status-error" role="status">
              Could not load {failed.join(', ')}
            </span>
          ) : (
            loading && (
              <span className="palette-status" role="status">
                Loading…
              </span>
            )
          )}
        </div>
        <p className="sr-only" role="status">
          {trimmed ? summary : ''}
        </p>
      </div>
    </div>
  )
}
