import { describe, expect, it, vi } from 'vitest'
import {
  AlmaApi,
  AlmaHttpError,
  IDEMPOTENCY_KEY_HEADER,
} from '../relay/almaApi'
import { TunnelSessionLostError } from '../relay/tunnel'
import { parseRewindPoints } from './rewind'

const MINI = '0123456789abcdef'

const reply = (value: unknown, status = 200) => ({
  status,
  text: async () => (typeof value === 'string' ? value : JSON.stringify(value)),
  json: async () => value,
})

function setup(value: unknown, status = 200) {
  const fetch = vi.fn().mockResolvedValue(reply(value, status))
  const waitForRecovery = vi.fn().mockResolvedValue(undefined)
  return {
    fetch,
    waitForRecovery,
    api: new AlmaApi({ fetch, openWebSocket: vi.fn(), waitForRecovery }),
  }
}

describe('Herdr rewind API', () => {
  it('reads points with a short deadline', async () => {
    const body = {
      supported: true,
      conversation: true,
      code: false,
      points: [],
    }
    const { api, fetch } = setup(body)
    await expect(api.getHerdrRewindPoints('w1:p1')).resolves.toEqual(body)
    expect(fetch).toHaveBeenCalledWith(
      '/api/herdr/rewind/points?pane=w1%3Ap1',
      expect.objectContaining({
        method: 'GET',
        timeoutMs: 10_000,
        signal: expect.any(AbortSignal),
      }),
    )
  })

  it.each([404, 405, 501])(
    'answers unsupported points on HTTP %i',
    async (status) => {
      const { api } = setup('Not Found', status)
      const points = parseRewindPoints(await api.getHerdrRewindPoints('p1'))
      expect(points).toMatchObject({
        supported: false,
        reason: 'unsupported_endpoint',
        points: [],
      })
    },
  )

  it('lets other point failures through', async () => {
    const { api } = setup({ error: { code: 'bad_request' } }, 400)
    await expect(api.getHerdrRewindPoints('')).rejects.toBeInstanceOf(
      AlmaHttpError,
    )
  })

  it('reads a preview and throws its error envelope with the code', async () => {
    const changes = { files: 1, insertions: 2, deletions: 0, paths: ['a.ts'] }
    const ok = setup({ changes })
    await expect(ok.api.getHerdrRewindPreview('w1:p1', 'u 1')).resolves.toEqual(
      { changes },
    )
    expect(ok.fetch).toHaveBeenCalledWith(
      '/api/herdr/rewind/preview?pane=w1%3Ap1&message=u+1',
      expect.objectContaining({ method: 'GET', timeoutMs: 10_000 }),
    )

    const failed = setup({
      changes: null,
      error: { code: 'failed', message: 'git' },
    })
    await expect(
      failed.api.getHerdrRewindPreview('p1', 'u1'),
    ).rejects.toMatchObject({ code: 'failed', message: 'git' })
  })

  it('posts the rewind with the resume deadline and an idempotency key', async () => {
    const answer = {
      ok: true,
      text: 'hi',
      images: [],
      conversation: true,
      code: false,
    }
    const { api, fetch } = setup(answer)
    await expect(
      api.rewindHerdr('w1:p1', 'u1', 'conversation'),
    ).resolves.toEqual(answer)
    expect(fetch).toHaveBeenCalledWith(
      '/api/herdr/rewind',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          pane_id: 'w1:p1',
          message_id: 'u1',
          mode: 'conversation',
        }),
        timeoutMs: 120_000,
        headers: expect.objectContaining({
          [IDEMPOTENCY_KEY_HEADER]: expect.any(String),
        }),
      }),
    )
  })

  it('goes through the computers proxy for another computer', async () => {
    const { api, fetch } = setup({})
    const mini = api.forHerdrComputer(MINI)
    await mini.getHerdrRewindPoints('w1:p1')
    await mini.getHerdrRewindPreview('w1:p1', 'u1')
    await mini.rewindHerdr('w1:p1', 'u1', 'both')
    expect(fetch.mock.calls.map(([path]) => path)).toEqual([
      `/api/herdr/computers/${MINI}/rewind/points?pane=w1%3Ap1`,
      `/api/herdr/computers/${MINI}/rewind/preview?pane=w1%3Ap1&message=u1`,
      `/api/herdr/computers/${MINI}/rewind`,
    ])
  })

  it('throws the desktop code from a 200 error envelope', async () => {
    const { api } = setup({ error: { code: 'agent_busy', message: 'working' } })
    await expect(api.rewindHerdr('p1', 'u1', 'both')).rejects.toMatchObject({
      code: 'agent_busy',
      message: 'working',
    })
  })

  it('keeps the code and status of a 502', async () => {
    const { api } = setup(
      { error: { code: 'herdr_unavailable', message: 'down' } },
      502,
    )
    const error = await api.rewindHerdr('p1', 'u1', 'both').catch((e) => e)
    expect(error).toBeInstanceOf(AlmaHttpError)
    expect(error).toMatchObject({ status: 502, code: 'herdr_unavailable' })
  })

  it('reports a 404 rewind as an unsupported endpoint', async () => {
    const { api } = setup('Not Found', 404)
    await expect(api.rewindHerdr('p1', 'u1', 'both')).rejects.toMatchObject({
      status: 404,
    })
  })

  it('retries a lost rewind once under the same idempotency key', async () => {
    const { api, fetch, waitForRecovery } = setup({ ok: true, text: 'hi' })
    fetch.mockRejectedValueOnce(new TunnelSessionLostError('lost'))
    await expect(api.rewindHerdr('p1', 'u1', 'both')).resolves.toMatchObject({
      ok: true,
    })
    expect(waitForRecovery).toHaveBeenCalledOnce()
    expect(fetch).toHaveBeenCalledTimes(2)
    const keys = fetch.mock.calls.map(
      ([, init]) => init.headers[IDEMPOTENCY_KEY_HEADER],
    )
    expect(keys[0]).toEqual(expect.any(String))
    expect(keys[1]).toBe(keys[0])
  })

  it('surfaces the loss when the retry fails too', async () => {
    const { api, fetch } = setup({})
    const lost = new TunnelSessionLostError('lost')
    fetch.mockRejectedValueOnce(lost).mockRejectedValueOnce(new Error('again'))
    await expect(api.rewindHerdr('p1', 'u1', 'both')).rejects.toBe(lost)
  })
})
