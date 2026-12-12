import axe from 'axe-core'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryHistory } from '@tanstack/react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App } from '../App'
import { createQueryClient } from '../queryClient'
import { createAppRouter } from '../router'

const session = (key: string, client: string) => ({ session_key: key, client, first_ts: '2026-11-01T10:00:00Z' })
const callRow = (id: string, model: string) => ({ id, ts: '2026-11-01T10:00:00Z', model, client: 'sdk' })
const CALL_ID = '0190a1b2-0000-7000-8000-00000000abcd'
const OLD_CALL_ID = '0190a1b2-0000-7000-8000-00000000ffff'

interface Api {
  sessions?: unknown[]
  calls?: unknown[]
  models?: string[]
  /** Calls the list does not hold but the detail endpoint knows. */
  detail?: Record<string, unknown>
  failSessions?: boolean
}

function stubApi(api: Api = {}) {
  const urls: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      urls.push(url)
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
      if (url.startsWith('/admin/sessions')) {
        return api.failSessions
          ? json({ error: { type: 'invalid_parameter', message: 'boom' } }, 400)
          : json({ sessions: api.sessions ?? [], next_cursor: null })
      }
      if (url.startsWith('/admin/usage')) {
        return json({ group_by: 'model', grain: 'day', buckets: (api.models ?? []).map((group) => ({ group })) })
      }
      const detail = /^\/admin\/calls\/([^?]+)/.exec(url)
      if (detail) {
        const body = api.detail?.[detail[1]]
        return body ? json(body) : json({ error: { type: 'not_found', message: 'no such call' } }, 404)
      }
      if (url.startsWith('/admin/calls')) return json({ calls: api.calls ?? [], next_cursor: null, count: 0, count_capped: false })
      return json({ error: { type: 'not_found', message: 'unused' } }, 404)
    }),
  )
  return urls
}

async function renderAt(path = '/ui/admin/config') {
  const queryClient = createQueryClient()
  const router = createAppRouter(queryClient, createMemoryHistory({ initialEntries: [path] }))
  render(<App queryClient={queryClient} router={router} />)
  await waitFor(() => expect(screen.getByRole('main')).toBeTruthy())
  return router
}

const palette = () => screen.queryByRole('dialog', { name: 'Command palette' })
const input = () => screen.getByRole('searchbox') as HTMLInputElement
const options = () => screen.getAllByRole('option')
const selected = () => options().find((o) => o.getAttribute('aria-selected') === 'true')
const openWithCtrlK = () => fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
const type = (value: string) => fireEvent.change(input(), { target: { value } })

// The overview opens the live stream; jsdom has no EventSource.
class StubEventSource {
  static CLOSED = 2
  readyState = 0
  addEventListener() {}
  close() {}
}

beforeEach(() => {
  stubApi()
  vi.stubGlobal('EventSource', StubEventSource)
})
afterEach(() => {
  delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

test('Ctrl+K and ⌘K open the palette on any page, K again closes it, and Esc closes it', async () => {
  await renderAt('/ui/calls')
  expect(palette()).toBeNull()
  openWithCtrlK()
  expect(palette()).toBeTruthy()
  expect(document.activeElement).toBe(input())
  openWithCtrlK()
  expect(palette()).toBeNull()
  fireEvent.keyDown(window, { key: 'k', metaKey: true })
  expect(palette()).toBeTruthy()
  fireEvent.keyDown(input(), { key: 'Escape' })
  expect(palette()).toBeNull()
  // A plain K, or Ctrl+Shift+K, is not the shortcut.
  fireEvent.keyDown(window, { key: 'k' })
  fireEvent.keyDown(window, { key: 'k', ctrlKey: true, shiftKey: true })
  expect(palette()).toBeNull()
})

test('closing puts focus back where it was', async () => {
  await renderAt()
  const trigger = screen.getByRole('button', { name: /Search/ })
  trigger.focus()
  fireEvent.click(trigger)
  expect(document.activeElement).toBe(input())
  fireEvent.keyDown(input(), { key: 'Escape' })
  expect(document.activeElement).toBe(trigger)
})

test('with an empty query the views are listed, and the cost section of the overview is one of them', async () => {
  await renderAt()
  openWithCtrlK()
  const labels = options().map((o) => within(o).getByText(/^[A-Z]/, { selector: '.palette-label' }).textContent)
  expect(labels).toEqual(['Overview', 'Overview · Cost', 'Call log', 'Session list', 'Tool calls', 'Cost', 'Config'])
})

test('typing finds a view, and Enter opens it and closes the palette', async () => {
  const router = await renderAt()
  openWithCtrlK()
  type('tool')
  expect(selected()?.textContent).toContain('Tool calls')
  fireEvent.keyDown(input(), { key: 'Enter' })
  await waitFor(() => expect(router.state.location.pathname).toBe('/tools'))
  expect(palette()).toBeNull()
})

test('the overview cost section opens scrolled to its heading, which has focus', async () => {
  // jsdom has no scrollIntoView.
  const scrolled: (string | null)[] = []
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled.push(this.id)
  }
  const router = await renderAt('/ui/calls')
  openWithCtrlK()
  type('overview cost')
  fireEvent.keyDown(input(), { key: 'Enter' })
  await waitFor(() => expect(router.state.location.pathname).toBe('/'))
  expect(router.state.location.hash).toBe('cost-title')
  await waitFor(() => expect(document.activeElement?.id).toBe('cost-title'))
  expect(scrolled).toContain('cost-title')
})

test('a model opens the call log filtered by it', async () => {
  stubApi({ models: ['claude-opus-5-5', 'claude-haiku-5-5'] })
  const router = await renderAt()
  openWithCtrlK()
  type('haiku')
  await screen.findByRole('option', { name: /claude-haiku-5-5/ })
  fireEvent.keyDown(input(), { key: 'Enter' })
  await waitFor(() => expect(router.state.location.pathname).toBe('/calls'))
  expect(router.state.location.search).toMatchObject({ model: ['claude-haiku-5-5'] })
})

test('a session opens its detail page, key with / and : included', async () => {
  stubApi({ sessions: [session('team/a:1', 'claude-code'), session('nightly', 'sdk')] })
  const router = await renderAt()
  openWithCtrlK()
  type('team/a')
  fireEvent.click(await screen.findByRole('option', { name: /team\/a:1/ }))
  await waitFor(() => expect(router.state.matches.at(-1)?.params).toEqual({ key: 'team/a:1' }))
})

test('a call is found by a part of its id, and a full id that the list lacks is looked up', async () => {
  const urls = stubApi({
    calls: [callRow(CALL_ID, 'claude-opus-5-5')],
    detail: { [OLD_CALL_ID]: callRow(OLD_CALL_ID, 'claude-haiku-5-5') },
  })
  const router = await renderAt()
  openWithCtrlK()
  type('abcd')
  await screen.findByRole('option', { name: new RegExp(CALL_ID) })
  expect(urls.some((u) => u.startsWith('/admin/calls/'))).toBe(false)

  type(OLD_CALL_ID)
  fireEvent.click(await screen.findByRole('option', { name: new RegExp(OLD_CALL_ID) }))
  await waitFor(() => expect(router.state.location.pathname).toBe(`/calls/${OLD_CALL_ID}`))
})

test('arrow keys move the selection onto the results, typing goes back to the field, Enter opens', async () => {
  const router = await renderAt()
  openWithCtrlK()
  expect(selected()?.textContent).toContain('Overview')
  fireEvent.keyDown(input(), { key: 'ArrowDown' })
  // The second view is selected and has focus.
  expect(selected()).toBe(options()[1])
  expect(document.activeElement).toBe(options()[1])
  fireEvent.keyDown(options()[1], { key: 'ArrowDown' })
  fireEvent.keyDown(options()[2], { key: 'ArrowUp' })
  fireEvent.keyDown(options()[1], { key: 'ArrowUp' })
  expect(selected()).toBe(options()[0])
  // ArrowUp on the first result returns to the field.
  fireEvent.keyDown(options()[0], { key: 'ArrowUp' })
  expect(document.activeElement).toBe(input())

  fireEvent.keyDown(input(), { key: 'ArrowDown' })
  fireEvent.keyDown(options()[1], { key: 'End' })
  expect(selected()).toBe(options().at(-1))
  fireEvent.keyDown(document.activeElement!, { key: 'Home' })
  expect(selected()).toBe(options()[0])

  // A letter typed on a result is for the search field, not for j/k navigation.
  fireEvent.keyDown(options()[0], { key: 'j' })
  expect(document.activeElement).toBe(input())

  fireEvent.keyDown(input(), { key: 'ArrowDown' })
  fireEvent.keyDown(options()[1], { key: 'Enter' })
  await waitFor(() => expect(router.state.location.pathname).toBe('/'))
  expect(palette()).toBeNull()
})

test('a new query selects the first result again', async () => {
  await renderAt()
  openWithCtrlK()
  fireEvent.keyDown(input(), { key: 'ArrowDown' })
  expect(selected()).toBe(options()[1])
  type('c')
  expect(selected()).toBe(options()[0])
})

test('Tab stays inside the palette', async () => {
  await renderAt()
  openWithCtrlK()
  const dialog = palette()!
  // The field and the selected result are the two tab stops.
  fireEvent.keyDown(input(), { key: 'Tab', shiftKey: true })
  const stops = dialog.querySelectorAll<HTMLElement>('input, [tabindex="0"]')
  expect(document.activeElement).toBe(stops[stops.length - 1])
  fireEvent.keyDown(document.activeElement!, { key: 'Tab' })
  expect(document.activeElement).toBe(input())
})

test('an opened entry is listed first the next time the query is empty', async () => {
  stubApi({ sessions: [session('team/a:1', 'claude-code')] })
  await renderAt()
  openWithCtrlK()
  type('team')
  fireEvent.click(await screen.findByRole('option', { name: /team\/a:1/ }))
  await waitFor(() => expect(palette()).toBeNull())

  openWithCtrlK()
  const first = options()[0]
  expect(first.textContent).toContain('team/a:1')
  expect(screen.getByRole('group', { name: 'Recent' })).toBeTruthy()
  expect(screen.getByRole('group', { name: 'Views' })).toBeTruthy()
})

test('a failed source is named, and the other kinds still work', async () => {
  stubApi({ failSessions: true, models: ['claude-opus-5-5'] })
  await renderAt()
  openWithCtrlK()
  await screen.findByText('Could not load sessions')
  type('opus')
  expect(await screen.findByRole('option', { name: /claude-opus-5-5/ })).toBeTruthy()
})

test('a query with no result says so', async () => {
  await renderAt()
  openWithCtrlK()
  type('zzzzqq')
  expect(await screen.findByText(/No results for/)).toBeTruthy()
  expect(screen.queryAllByRole('option')).toHaveLength(0)
  fireEvent.keyDown(input(), { key: 'Enter' })
  expect(palette()).toBeTruthy()
})

test('the open palette has no accessibility violations', async () => {
  stubApi({ sessions: [session('team/a:1', 'claude-code')], models: ['claude-opus-5-5'], calls: [callRow(CALL_ID, 'claude-opus-5-5')] })
  await renderAt()
  openWithCtrlK()
  type('c')
  await screen.findByRole('option', { name: /team\/a:1/ })
  // jsdom has no layout or styles, so colour contrast cannot be computed.
  const results = await axe.run(palette()!, { rules: { 'color-contrast': { enabled: false } } })
  expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([])
})
