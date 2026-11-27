import { describe, expect, it, vi } from 'vitest'
import { AlmaApi } from '../relay/almaApi'
import { archivedChat } from './archiveFixtures'

function setup(value: unknown, status = 200) {
  const fetch = vi.fn().mockResolvedValue({
    status,
    json: async () => value,
    text: async () => JSON.stringify(value),
  })
  return { fetch, api: new AlmaApi({ fetch, openWebSocket: vi.fn() }) }
}

describe('Herdr recovery API', () => {
  it('lists archives through the selected computer', async () => {
    const { api, fetch } = setup({ chats: [archivedChat], settings: {} })
    const remote = api.forHerdrComputer('0123456789abcdef')
    await expect(remote.getHerdrArchive()).resolves.toEqual([archivedChat])
    expect(fetch).toHaveBeenCalledWith(
      '/api/herdr/computers/0123456789abcdef/archive',
      expect.objectContaining({ method: 'GET' }),
    )
  })

  it.each([
    ['archive', { pane: 'p1' }],
    ['archive/reopen', { id: 'a1' }],
    ['sleep', { pane: 'p1' }],
    ['wake', { pane: 'p1' }],
  ])('posts the desktop request shape to %s', async (path, body) => {
    const { api, fetch } = setup({
      ok: true,
      pane_id: 'new-pane',
      chat: archivedChat,
    })
    if (path === 'archive') await api.archiveHerdrPane('p1')
    if (path === 'archive/reopen') await api.reopenHerdrArchive('a1')
    if (path === 'sleep') await api.sleepHerdrPane('p1')
    if (path === 'wake') await api.wakeHerdrPane('p1')
    expect(fetch).toHaveBeenCalledWith(
      `/api/herdr/${path}`,
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify(body),
        signal: expect.any(AbortSignal),
      }),
    )
  })

  it.each([
    [200, 'unsupported_agent'],
    [404, 'not_found'],
    [502, 'herdr_unavailable'],
  ])('preserves the desktop error code on HTTP %i', async (status, code) => {
    const { api } = setup(
      { error: { code, message: 'desktop message' } },
      status,
    )
    await expect(api.reopenHerdrArchive('a1')).rejects.toMatchObject({ code })
  })

  it('keeps the HTTP status for absent list routes', async () => {
    const { api } = setup({ error: 'Not found' }, 404)
    await expect(api.getHerdrArchive()).rejects.toMatchObject({ status: 404 })
    await expect(api.getHerdrSleeping()).rejects.toMatchObject({ status: 404 })
  })
})
