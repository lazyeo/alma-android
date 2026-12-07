import { describe, expect, it } from 'vitest'
import {
  abandonBranch,
  branchKey,
  createBranchRequests,
  shouldOpenBranch,
} from './threadBranch'

describe('branch requests', () => {
  const key = branchKey('desktop-1', 'thread-1')

  it('allows one branch per thread at a time', () => {
    const requests = createBranchRequests()
    const first = requests.start(key, '/d/desktop-1/t/thread-1')
    expect(first).toBeDefined()
    // A remounted screen for the same thread is refused while it runs.
    expect(requests.start(key, '/d/desktop-1/t/thread-1')).toBeUndefined()
    expect(
      requests.start(branchKey('desktop-1', 'thread-2'), '/x'),
    ).toBeDefined()
    requests.finish(first!)
    expect(requests.start(key, '/d/desktop-1/t/thread-1')).toBeDefined()
  })

  it('keeps a thread busy after its screen abandons the request', () => {
    const requests = createBranchRequests()
    const first = requests.start(key, '/a')!
    abandonBranch(first)
    expect(requests.start(key, '/a')).toBeUndefined()
    requests.finish(first)
    expect(requests.start(key, '/a')).toBeDefined()
  })

  it('ignores a finish from a request that is no longer the running one', () => {
    const requests = createBranchRequests()
    const first = requests.start(key, '/a')!
    requests.finish(first)
    const second = requests.start(key, '/a')!
    requests.finish(first)
    expect(requests.start(key, '/a')).toBeUndefined()
    requests.finish(second)
  })

  it('opens the branch only where the user still is', () => {
    const requests = createBranchRequests()
    const request = requests.start(key, '/d/desktop-1/t/thread-1')!
    expect(shouldOpenBranch(request, '/d/desktop-1/t/thread-1')).toBe(true)
    // They opened another thread or went back to the list.
    expect(shouldOpenBranch(request, '/d/desktop-1/t/thread-9')).toBe(false)
    expect(shouldOpenBranch(request, '/d/desktop-1')).toBe(false)
    abandonBranch(request)
    expect(shouldOpenBranch(request, '/d/desktop-1/t/thread-1')).toBe(false)
  })
})
