/**
 * One Branch request from a thread screen. It outlives the screen that
 * started it: the desktop may answer after the user has left, and the
 * answer must then not move them.
 */
export interface BranchRequest {
  readonly key: string
  /** Where the user was when they tapped Branch. */
  readonly fromPath: string
  /** The screen that started it is gone or shows another thread. */
  abandoned: boolean
}

export function branchKey(desktopId: string, threadId: string) {
  return `${desktopId}\n${threadId}`
}

/**
 * Branch requests in flight, one per thread. Kept outside the screen so a
 * reopened thread (a new screen instance) cannot start a second branch
 * while the first is still on its way.
 */
export function createBranchRequests() {
  const running = new Map<string, BranchRequest>()
  return {
    /** A new request, or undefined when this thread already has one. */
    start(key: string, fromPath: string): BranchRequest | undefined {
      if (running.has(key)) return undefined
      const request: BranchRequest = { key, fromPath, abandoned: false }
      running.set(key, request)
      return request
    },
    finish(request: BranchRequest) {
      if (running.get(request.key) === request) running.delete(request.key)
    },
  }
}

export const branchRequests = createBranchRequests()

export function abandonBranch(request: BranchRequest) {
  request.abandoned = true
}

/** Open the new branch only if the user is still on the thread they branched. */
export function shouldOpenBranch(request: BranchRequest, currentPath: string) {
  return !request.abandoned && currentPath === request.fromPath
}
