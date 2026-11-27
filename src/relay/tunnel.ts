import { isAndroidNative } from '../nativeRuntime'
import { lanCandidateUrls, raceLanProbes } from './lanDirect'
import { nativeLanWebSocketFactory } from './nativeLanSocket'
import { LatencyTracker, type TransportLatency } from './latency'
import {
  E2ESession,
  FrameOrderError,
  type PairingConfig,
  type SessionState,
  type WebSocketFactory,
} from './e2eSession'

export type ConnectionState =
  'connecting' | 'connected' | 'reconnecting' | 'offline'
export type ActiveTransport = 'relay' | 'direct'
export interface TunnelSession {
  state: SessionState
  failure?: Error
  closeCode?: number
  onFrame?: (frame: any) => void
  onState?: (state: SessionState) => void
  connect(): Promise<void>
  send(frame: unknown): Promise<void>
  close(): void
}
interface RelayTunnelDependencies {
  isNative?: () => boolean
  createRelaySession?: () => TunnelSession
  createDirectSession?: (url: string) => TunnelSession
  addReprobeListener?: (
    name: 'online' | 'visible',
    listener: () => void,
  ) => () => void
  setReprobeInterval?: (
    listener: () => void,
    delay: number,
  ) => ReturnType<typeof setInterval>
  clearReprobeInterval?: (timer: ReturnType<typeof setInterval>) => void
  isVisible?: () => boolean
  now?: () => number
  sampledAt?: () => number
  /** Wall clock for link-drop timestamps. */
  clock?: () => number
  /** Network label for link drops (e.g. `wifi 4g`); undefined when unknown. */
  network?: () => string | undefined
}

/**
 * One ended tunnel session, in the shape `POST /api/mobile-relay/link-drops`
 * takes (desktop 0.4.1200 server.mjs): cause ≤40, at ≤40, route, lived in
 * seconds, network ≤120, detail ≤300.
 */
export interface LinkDrop {
  cause: string
  at: string
  route: ActiveTransport
  lived?: number
  network?: string
  detail?: string
}
/** The desktop reads at most the last 60 drops of a report. */
export const LINK_DROP_LIMIT = 60

/**
 * A request may go this long without a frame before it is given up. It is
 * longer than relay 1.5's 30 s resume window, inside which a desktop that
 * reconnects still answers.
 */
export const REQUEST_WATCHDOG_MS = 45_000
/** How long the session probe after a watchdog timeout may take. */
export const SESSION_PROBE_MS = 10_000
/** Margin past a caller's own timeout, so the caller's abort wins. */
const CALLER_TIMEOUT_MARGIN_MS = 5_000
const RECOVERY_TIMEOUT_MS = 45_000

const defaultNetwork = () => {
  const connection = (
    globalThis.navigator as
      | (Navigator & { connection?: { type?: string; effectiveType?: string } })
      | undefined
  )?.connection
  const label = [connection?.type, connection?.effectiveType]
    .filter((part): part is string => typeof part === 'string' && !!part)
    .join(' ')
  return label || undefined
}
export interface TunnelResponse {
  status: number
  headers: Record<string, string>
  bytes(): Promise<Uint8Array>
  text(): Promise<string>
  json<T = unknown>(): Promise<T>
}
export interface TunnelSocket {
  send(data: string | Uint8Array): void
  onMessage(listener: (data: string | Uint8Array) => void): () => void
  onClose(listener: () => void): () => void
  close(): void
  opened: Promise<void>
}
interface PendingHttp {
  session?: TunnelSession
  watchdog?: ReturnType<typeof setTimeout>
  removeAbortListener?: () => void
  sentAt?: number
  latencySampled?: boolean
  status?: number
  headers?: Record<string, string>
  chunks: Uint8Array[]
  resolve(value: TunnelResponse): void
  reject(error: Error): void
}
interface PendingSocket {
  session?: TunnelSession
  listeners: Set<(data: string | Uint8Array) => void>
  closeListeners: Set<() => void>
  resolve(): void
  reject(error: Error): void
}

const join = (chunks: Uint8Array[]) => {
  const total = chunks.reduce((sum, c) => sum + c.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}
const randomId = () => crypto.randomUUID()

const abortError = (signal: AbortSignal) =>
  signal.reason ?? new DOMException('Aborted', 'AbortError')

const awaitWithSignal = <T>(
  promise: Promise<T>,
  signal?: AbortSignal,
): Promise<T> => {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(abortError(signal))
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError(signal))
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}

/**
 * The tunnel session carrying a request or socket went away before it was
 * answered; the tunnel is reconnecting, so callers treat it as offline.
 */
export class TunnelSessionLostError extends Error {
  override name = 'TunnelSessionLostError'
}

/**
 * A request went `REQUEST_WATCHDOG_MS` (or its caller's timeout) without a
 * frame. The session may still be fine (a slow route); a probe decides.
 */
export class TunnelRequestTimeoutError extends Error {
  override name = 'TunnelRequestTimeoutError'
  constructor(seconds: number) {
    super(`Request timed out: the desktop did not answer within ${seconds} s`)
  }
}

interface TunnelFetchInit {
  method?: string
  headers?: Record<string, string>
  body?: string | Uint8Array
  signal?: AbortSignal
  /**
   * The caller's own deadline; the watchdog then waits a little longer
   * instead of `REQUEST_WATCHDOG_MS`, so long routes are not cut short.
   */
  timeoutMs?: number
}

export class RelayTunnel {
  connectionState: ConnectionState = 'offline'
  onConnectionState?: (state: ConnectionState) => void
  activeTransport: ActiveTransport = 'relay'
  onActiveTransport?: (transport: ActiveTransport) => void
  latency: TransportLatency = { transport: 'relay', ms: null, sampledAt: 0 }
  onLatency?: (latency: TransportLatency) => void
  private relaySession?: TunnelSession
  private directSession?: TunnelSession
  private probing?: Promise<void>
  private http = new Map<string, PendingHttp>()
  private sockets = new Map<string, PendingSocket>()
  private reconnectAttempt = 0
  private reconnectTimer?: ReturnType<typeof setTimeout>
  private reprobeTimer?: ReturnType<typeof setInterval>
  private removeNetworkListeners: Array<() => void> = []
  private latencyTracker = new LatencyTracker()
  private closed = false
  private recoveryListeners = new Set<() => void>()
  private linkDrops: LinkDrop[] = []
  private readyAt = new WeakMap<TunnelSession, number>()
  /** Sessions this tunnel ended on purpose: replaced, not dropped. */
  private retiring = new WeakSet<TunnelSession>()
  /** Cause set by the tunnel itself before it ends a session. */
  private dropCause = new WeakMap<TunnelSession, LinkDrop['cause']>()
  private probes = new WeakMap<TunnelSession, Promise<void>>()

  constructor(
    private pairing: PairingConfig,
    private webSocketFactory?: WebSocketFactory,
    private dependencies: RelayTunnelDependencies = {},
  ) {
    const isVisible =
      dependencies.isVisible ??
      (() =>
        typeof document === 'undefined' ||
        document.visibilityState === 'visible')
    const reprobe = () => {
      if (!isVisible() || this.connectionState !== 'connected') return
      if (
        this.activeTransport === 'relay' &&
        (this.dependencies.isNative ?? isAndroidNative)()
      )
        void this.probeLan()
      else void this.probeLatency()
    }
    const addReprobeListener =
      dependencies.addReprobeListener ??
      ((name, listener) => {
        if (typeof window === 'undefined') return () => undefined
        if (name === 'online') {
          window.addEventListener('online', listener)
          return () => window.removeEventListener('online', listener)
        }
        const onVisibility = () => {
          if (document.visibilityState === 'visible') listener()
        }
        document.addEventListener('visibilitychange', onVisibility)
        return () =>
          document.removeEventListener('visibilitychange', onVisibility)
      })
    this.removeNetworkListeners.push(
      addReprobeListener('online', reprobe),
      addReprobeListener('visible', reprobe),
    )
    this.reprobeTimer = (dependencies.setReprobeInterval ?? setInterval)(
      reprobe,
      30_000,
    )
  }
  private setConnectionState(state: ConnectionState) {
    this.connectionState = state
    this.onConnectionState?.(state)
    if (state === 'connected') this.notifyRecoveryListeners()
  }

  private notifyRecoveryListeners() {
    for (const listener of this.recoveryListeners) listener()
  }

  /** A failed reconnect handshake does not consume a write's one retry. */
  async waitForRecovery() {
    const previous = this.activeSession()
    if (previous) await this.probes.get(previous)
    if (this.closed) throw new TunnelSessionLostError('Tunnel is closed')
    if (this.activeSession()?.state === 'ready') return
    await new Promise<void>((resolve, reject) => {
      const finish = (error?: Error) => {
        clearTimeout(timer)
        this.recoveryListeners.delete(check)
        if (error) reject(error)
        else resolve()
      }
      const check = () => {
        if (this.closed) finish(new TunnelSessionLostError('Tunnel is closed'))
        else if (this.activeSession()?.state === 'ready') finish()
      }
      const timer = setTimeout(
        () => finish(new TunnelRequestTimeoutError(RECOVERY_TIMEOUT_MS / 1000)),
        RECOVERY_TIMEOUT_MS,
      )
      this.recoveryListeners.add(check)
    })
  }

  private connecting?: Promise<void>

  /**
   * Concurrent callers (manager, fetches, sockets, reconnect timer) share one
   * attempt; otherwise each would start a session and orphan the previous one.
   */
  connect(): Promise<void> {
    if (this.closed)
      return Promise.reject(new TunnelSessionLostError('Tunnel is closed'))
    if (this.relaySession?.state === 'ready') return Promise.resolve()
    if (!this.connecting) {
      this.connecting = this.startSession().finally(() => {
        this.connecting = undefined
      })
    }
    return this.connecting
  }

  private async startSession() {
    // Retries keep whatever scheduleReconnect announced: `reconnecting` right
    // after a live session dropped, `offline` once an attempt has failed.
    if (!this.reconnectAttempt) this.setConnectionState('connecting')
    const session =
      this.dependencies.createRelaySession?.() ??
      new E2ESession(this.pairing, this.webSocketFactory)
    this.relaySession = session
    session.onFrame = (frame) => this.handle(session, frame)
    session.onState = (state: SessionState) => {
      // A superseded session must not drive the current one's lifecycle.
      if (this.relaySession !== session) return
      if (state === 'ready') {
        this.readyAt.set(session, this.clock())
        this.reconnectAttempt = 0
        this.setConnectionState('connected')
        void this.probeLan()
      }
      if ((state === 'closed' || state === 'failed') && !this.closed) {
        this.recordDrop(session, 'relay')
        this.scheduleReconnect()
        // The next session never answers this one's ids; settle them now so
        // callers retry instead of hanging, as a lost direct session does.
        this.failSessionOperations(
          session,
          new TunnelSessionLostError('Relay connection lost'),
        )
      }
    }
    await session.connect()
  }

  private setActiveTransport(transport: ActiveTransport) {
    if (this.activeTransport === transport) return
    this.activeTransport = transport
    this.latency = this.latencyTracker.current(transport)
    this.onActiveTransport?.(transport)
    this.onLatency?.(this.latency)
  }

  private transportForSession(session: TunnelSession): ActiveTransport {
    return session === this.directSession ? 'direct' : 'relay'
  }

  private recordLatency(session: TunnelSession, sentAt: number) {
    const ms = Math.max(
      0,
      (this.dependencies.now ?? performance.now.bind(performance))() - sentAt,
    )
    this.latency = this.latencyTracker.record(
      this.transportForSession(session),
      ms,
      (this.dependencies.sampledAt ?? Date.now)(),
    )
    if (this.latency.transport === this.activeTransport)
      this.onLatency?.(this.latency)
  }

  private activeSession() {
    return this.directSession?.state === 'ready'
      ? this.directSession
      : this.relaySession
  }

  private async probeLatency() {
    try {
      await this.fetchWithSession(this.activeSession(), '/__alma_lan__')
    } catch {
      // The regular connection lifecycle owns failures; probes are best effort.
    }
  }

  private probeLan(): Promise<void> {
    if (
      !(this.dependencies.isNative ?? isAndroidNative)() ||
      this.closed ||
      this.directSession?.state === 'ready'
    )
      return Promise.resolve()
    if (!this.probing)
      this.probing = this.runLanProbe().finally(() => {
        this.probing = undefined
      })
    return this.probing
  }

  private async runLanProbe() {
    try {
      const response = await this.fetchWithSession(
        this.relaySession,
        '/__alma_lan__',
      )
      if (response.status < 200 || response.status >= 300) return
      const urls = lanCandidateUrls(await response.json())
      const winner = await raceLanProbes(
        urls,
        async (url) => {
          const session =
            this.dependencies.createDirectSession?.(url) ??
            new E2ESession(this.pairing, nativeLanWebSocketFactory, undefined, {
              url,
              handshakeTimeoutMs: 1_500,
            })
          session.onFrame = (frame) => this.handle(session, frame)
          session.onState = (state) => {
            if (
              this.directSession === session &&
              (state === 'closed' || state === 'failed')
            ) {
              this.directSession = undefined
              this.setActiveTransport('relay')
            }
          }
          await session.connect()
          return session
        },
        (session) => session.close(),
      )
      if (!winner || this.closed) return winner?.close()
      winner.onState = (state) => {
        if (
          this.directSession === winner &&
          (state === 'closed' || state === 'failed')
        ) {
          if (!this.closed) this.recordDrop(winner, 'direct')
          this.directSession = undefined
          this.failSessionOperations(
            winner,
            new TunnelSessionLostError('Direct connection lost'),
          )
          this.setActiveTransport('relay')
        }
      }
      if (this.directSession) {
        this.retiring.add(this.directSession)
        this.directSession.close()
      }
      this.readyAt.set(winner, this.clock())
      this.directSession = winner
      this.setActiveTransport('direct')
    } catch {
      // Direct transport is opportunistic; relay remains the active fallback.
    }
  }

  private clock() {
    return (this.dependencies.clock ?? Date.now)()
  }

  /** Logs the end of a session that was up; handshake failures are not drops. */
  private recordDrop(session: TunnelSession, route: ActiveTransport) {
    const readyAt = this.readyAt.get(session)
    if (readyAt === undefined || this.retiring.has(session)) return
    this.readyAt.delete(session)
    const failure = session.failure
    const cause =
      this.dropCause.get(session) ??
      (failure instanceof FrameOrderError
        ? 'frame-gap'
        : failure
          ? failure.message.slice(0, 40)
          : 'closed')
    const detail =
      failure?.message ??
      (session.closeCode !== undefined
        ? `socket closed (code ${session.closeCode})`
        : undefined)
    const network = (this.dependencies.network ?? defaultNetwork)()
    const now = this.clock()
    this.linkDrops.push({
      cause,
      at: new Date(now).toISOString(),
      route,
      lived: Math.max(0, Math.round((now - readyAt) / 1000)),
      ...(network ? { network: network.slice(0, 120) } : {}),
      ...(detail && detail !== cause ? { detail: detail.slice(0, 300) } : {}),
    })
    if (this.linkDrops.length > LINK_DROP_LIMIT)
      this.linkDrops.splice(0, this.linkDrops.length - LINK_DROP_LIMIT)
  }

  get lastLinkDrop() {
    return this.linkDrops.at(-1)
  }

  /** Hands over the drops logged so far, for reporting to the desktop. */
  drainLinkDrops(): LinkDrop[] {
    return this.linkDrops.splice(0)
  }

  /** Puts back drops whose report failed, ahead of newer ones. */
  restoreLinkDrops(drops: LinkDrop[]) {
    this.linkDrops = [...drops, ...this.linkDrops].slice(-LINK_DROP_LIMIT)
  }

  private takeHttp(id: string) {
    const pending = this.http.get(id)
    if (!pending) return undefined
    this.http.delete(id)
    clearTimeout(pending.watchdog)
    pending.removeAbortListener?.()
    return pending
  }

  /**
   * After a request timed out, ask the same session for the cheapest route.
   * No answer either means frames are being lost (relay resume can drop them
   * without closing anything), so the session ends and the tunnel reconnects.
   */
  private probeSession(session: TunnelSession) {
    if (this.probes.has(session) || session.state !== 'ready') return
    const probe = this.fetchWithSession(session, '/__alma_lan__', {
      watchdogMs: SESSION_PROBE_MS,
      probe: true,
    })
      .then(() => undefined)
      .catch((error) => {
        if (!(error instanceof TunnelRequestTimeoutError) || this.closed) return
        if (session.state !== 'ready') return
        this.dropCause.set(session, 'watchdog')
        session.close()
      })
      .finally(() => this.probes.delete(session))
    this.probes.set(session, probe)
  }

  private failSessionOperations(session: TunnelSession, error: Error) {
    for (const [id, pending] of this.http)
      if (pending.session === session) {
        this.takeHttp(id)
        pending.reject(error)
      }
    for (const [id, pending] of this.sockets)
      if (pending.session === session) {
        this.sockets.delete(id)
        pending.reject(error)
        for (const listener of pending.closeListeners) listener()
      }
  }

  private scheduleReconnect() {
    if (this.reconnectTimer || this.closed) return
    this.setConnectionState(
      this.connectionState === 'connected' ? 'reconnecting' : 'offline',
    )
    const delay =
      Math.min(30_000, 500 * 2 ** this.reconnectAttempt++) + Math.random() * 250
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined
      this.connect().catch(() => this.scheduleReconnect())
    }, delay)
  }

  private handle(session: TunnelSession, frame: any) {
    if (frame.t?.startsWith('h')) {
      const pending = this.http.get(frame.id)
      if (!pending || pending.session !== session) return
      if (frame.t === 'hres') {
        if (!pending.latencySampled && pending.sentAt !== undefined) {
          pending.latencySampled = true
          this.recordLatency(session, pending.sentAt)
        }
        pending.status = frame.status
        pending.headers = frame.headers ?? {}
      }
      if (frame.t === 'hchunk') pending.chunks.push(frame.b)
      if (frame.t === 'herr') {
        this.takeHttp(frame.id)
        pending.reject(new Error(frame.message || 'Tunnel request failed'))
      }
      if (frame.t === 'hend') {
        this.takeHttp(frame.id)
        const body = join(pending.chunks)
        const text = new TextDecoder().decode(body)
        pending.resolve({
          status: pending.status ?? 0,
          headers: pending.headers ?? {},
          bytes: async () => body.slice(),
          text: async () => text,
          json: async <T>() => JSON.parse(text) as T,
        })
      }
      return
    }
    const socket = this.sockets.get(frame.id)
    if (!socket || socket.session !== session) return
    if (frame.t === 'wopened') socket.resolve()
    if (frame.t === 'werr') {
      socket.reject(new Error(frame.message || 'Tunnel socket failed'))
      for (const listener of socket.closeListeners) listener()
      this.sockets.delete(frame.id)
    }
    if (frame.t === 'wmsg')
      for (const listener of socket.listeners) listener(frame.s ?? frame.b)
    if (frame.t === 'wclose') {
      for (const listener of socket.closeListeners) listener()
      this.sockets.delete(frame.id)
    }
  }

  async fetch(
    path: string,
    init: TunnelFetchInit = {},
  ): Promise<TunnelResponse> {
    if (init.signal?.aborted) throw abortError(init.signal)
    if (this.closed) throw new TunnelSessionLostError('Tunnel is closed')
    const previous = this.activeSession()
    const probe = previous ? this.probes.get(previous) : undefined
    if (probe) await awaitWithSignal(probe, init.signal)
    if (this.closed) throw new TunnelSessionLostError('Tunnel is closed')
    await awaitWithSignal(this.connect(), init.signal)
    if (this.closed) throw new TunnelSessionLostError('Tunnel is closed')
    const { timeoutMs, ...rest } = init
    return this.fetchWithSession(this.activeSession(), path, {
      ...rest,
      watchdogMs:
        timeoutMs === undefined
          ? REQUEST_WATCHDOG_MS
          : timeoutMs + CALLER_TIMEOUT_MARGIN_MS,
    })
  }

  private fetchWithSession(
    session: TunnelSession | undefined,
    path: string,
    init: Omit<TunnelFetchInit, 'timeoutMs'> & {
      watchdogMs?: number
      /** A session probe: its own timeout must not start another probe. */
      probe?: boolean
    } = {},
  ): Promise<TunnelResponse> {
    if (init.signal?.aborted) return Promise.reject(abortError(init.signal))
    if (!session || session.state !== 'ready')
      return Promise.reject(
        new TunnelSessionLostError('Tunnel session unavailable'),
      )
    const id = randomId()
    const watchdogMs = init.watchdogMs ?? REQUEST_WATCHDOG_MS
    return new Promise<TunnelResponse>((resolve, reject) => {
      const pending: PendingHttp = { session, chunks: [], resolve, reject }
      this.http.set(id, pending)
      const onAbort = () => {
        if (!this.takeHttp(id)) return
        if (session.state === 'ready')
          void session.send({ t: 'hcancel', id }).catch(() => undefined)
        reject(init.signal?.reason ?? new DOMException('Aborted', 'AbortError'))
      }
      pending.watchdog = setTimeout(() => {
        if (!this.takeHttp(id)) return
        if (session.state === 'ready')
          void session.send({ t: 'hcancel', id }).catch(() => undefined)
        reject(new TunnelRequestTimeoutError(Math.round(watchdogMs / 1000)))
        if (!init.probe) this.probeSession(session)
      }, watchdogMs)
      pending.removeAbortListener = () =>
        init.signal?.removeEventListener('abort', onAbort)
      init.signal?.addEventListener('abort', onAbort, { once: true })
      const body =
        typeof init.body === 'string'
          ? new TextEncoder().encode(init.body)
          : init.body
      pending.sentAt = (
        this.dependencies.now ?? performance.now.bind(performance)
      )()
      session
        ?.send({
          t: 'hreq',
          id,
          method: init.method ?? 'GET',
          path,
          headers: init.headers ?? {},
          ...(body ? { b: body } : {}),
        })
        .catch((error) => {
          this.takeHttp(id)
          reject(error)
        })
    })
  }

  openWebSocket(path: string): TunnelSocket {
    const id = randomId()
    let resolve!: () => void, reject!: (error: Error) => void
    const opened = new Promise<void>((r, j) => {
      resolve = r
      reject = j
    })
    const pending: PendingSocket = {
      listeners: new Set(),
      closeListeners: new Set(),
      resolve,
      reject,
    }
    this.sockets.set(id, pending)
    this.connect()
      .then(() => {
        // Closed before the session came up: never open it on the desktop.
        if (this.sockets.has(id)) {
          pending.session = this.activeSession()
          return pending.session?.send({ t: 'wopen', id, path })
        }
      })
      .catch(reject)
    /**
     * A non-ready E2ESession reconnects itself when sent to, outside this
     * tunnel's backoff; socket frames therefore only go to a ready session.
     */
    const sendReady = (frame: unknown) => {
      const session = pending.session
      if (session?.state !== 'ready') return
      void session.send(frame).catch(() => undefined)
    }
    return {
      opened,
      send: (data) =>
        sendReady(
          typeof data === 'string'
            ? { t: 'wmsg', id, s: data }
            : { t: 'wmsg', id, b: data },
        ),
      onMessage: (listener) => {
        pending.listeners.add(listener)
        return () => pending.listeners.delete(listener)
      },
      onClose: (listener) => {
        pending.closeListeners.add(listener)
        return () => pending.closeListeners.delete(listener)
      },
      close: () => {
        if (this.sockets.delete(id)) sendReady({ t: 'wclose', id })
      },
    }
  }

  close() {
    this.closed = true
    this.notifyRecoveryListeners()
    for (const [id, pending] of this.http) {
      this.takeHttp(id)
      pending.reject(new TunnelSessionLostError('Tunnel is closed'))
    }
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    if (this.reprobeTimer)
      (this.dependencies.clearReprobeInterval ?? clearInterval)(
        this.reprobeTimer,
      )
    for (const remove of this.removeNetworkListeners.splice(0)) remove()
    this.directSession?.close()
    this.relaySession?.close()
  }
}
