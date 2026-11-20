// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  getCachedSkillNames,
  peekSkillNames,
  useSkillNames,
} from './skillNamesCache'

const source = (result: () => Promise<Set<string>>) => ({
  listSkillNames: vi.fn(result),
})

describe('skill names cache', () => {
  it('asks each desktop once and shares the in-flight request', async () => {
    const one = source(async () => new Set(['code-review']))
    const two = source(async () => new Set(['other']))
    const [first, second] = await Promise.all([
      getCachedSkillNames(one),
      getCachedSkillNames(one),
    ])
    expect(first).toBe(second)
    expect(await getCachedSkillNames(one)).toEqual(new Set(['code-review']))
    expect(one.listSkillNames).toHaveBeenCalledTimes(1)
    expect(await getCachedSkillNames(two)).toEqual(new Set(['other']))
    expect(peekSkillNames(one)).toEqual(new Set(['code-review']))
  })

  it('asks again after a failure', async () => {
    const api = source(async () => new Set(['code-review']))
    api.listSkillNames.mockRejectedValueOnce(new Error('relay down'))
    await expect(getCachedSkillNames(api)).rejects.toThrow('relay down')
    expect(peekSkillNames(api)).toBeUndefined()
    expect(await getCachedSkillNames(api)).toEqual(new Set(['code-review']))
    expect(api.listSkillNames).toHaveBeenCalledTimes(2)
  })
})

describe('useSkillNames', () => {
  it('fetches only when wanted', async () => {
    const api = source(async () => new Set(['code-review']))
    const { result, rerender } = renderHook(
      ({ wanted }) => useSkillNames(api, wanted),
      { initialProps: { wanted: false } },
    )
    expect(result.current).toBeUndefined()
    expect(api.listSkillNames).not.toHaveBeenCalled()
    rerender({ wanted: true })
    await waitFor(() =>
      expect(result.current).toEqual(new Set(['code-review'])),
    )
    expect(api.listSkillNames).toHaveBeenCalledTimes(1)
  })

  it('reuses names already fetched for the desktop', async () => {
    const api = source(async () => new Set(['code-review']))
    await getCachedSkillNames(api)
    const { result } = renderHook(() => useSkillNames(api, true))
    expect(result.current).toEqual(new Set(['code-review']))
    await act(async () => {})
    expect(api.listSkillNames).toHaveBeenCalledTimes(1)
  })

  it('stays unknown when the request fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const api = source(async () => {
      throw new Error('relay down')
    })
    const { result } = renderHook(() => useSkillNames(api, true))
    await waitFor(() => expect(warn).toHaveBeenCalled())
    expect(result.current).toBeUndefined()
    warn.mockRestore()
  })
})
