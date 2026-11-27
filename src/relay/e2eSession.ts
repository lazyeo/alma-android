import {
  base64url,
  constantTimeEqual,
  createKeyPair,
  decodeInnerFrame,
  deriveSessionKeys,
  encodeInnerFrame,
  fromBase64url,
  openBytes,
  routingId,
  sealBytes,
} from './crypto'
import { diagnoseRelayFailure } from './relayDiagnosis'

// The relay answers an offline desktop with a failed upgrade, but a desktop
// whose relay link is half-dead can accept the socket and never reply.
export const HANDSHAKE_TIMEOUT_MS = 15_000

export type SessionState = 'init' | 'await-hi' | 'ready' | 'failed' | 'closed'
export interface RelayWebSocket {
  binaryType: string
  readyState: number
  send(data: string | ArrayBuffer | Uint8Array): void
  close(code?: number, reason?: string): void
  addEventListener(
    type: string,
    listener: (event: any) => void,
    options?: { once?: boolean },
  ): void
}
export type WebSocketFactory = (url: string) => RelayWebSocket
export interface SessionEndpoint {
  url: string
  handshakeTimeoutMs?: number
}
export interface E2ESessionOptions {
  binaryFrames?: boolean
}
export interface PairingConfig {
  relayUrl: string
  connectCode: string
  deviceName?: string
}

/**
 * The sender's counter carried in the last 8 bytes of the 12-byte IV
 * (inverse of `makeCounterIv`).
 */
export function frameCounter(wire: Uint8Array): bigint {
  if (wire.length < 12) throw new Error('Encrypted relay frame is too short')
  return new DataView(wire.buffer, wire.byteOffset, 12).getBigUint64(4, false)
}

/**
 * A desktop→phone frame arrived out of sequence. Relay 1.5 keeps the phone
 * socket open across a desktop reconnect and may lose frames that were in
 * flight; the gap is only visible here, so the session must end.
 */
export class FrameOrderError extends Error {
  override name = 'FrameOrderError'
  constructor(expected: bigint, got: bigint) {
    super(`E2E frame out of order (expected #${expected}, got #${got})`)
  }
}

const asBytes = async (data: unknown): Promise<Uint8Array> => {
  if (data instanceof Uint8Array) return data
  if (data instanceof ArrayBuffer) return new Uint8Array(data)
  if (typeof Blob !== 'undefined' && data instanceof Blob)
    return new Uint8Array(await data.arrayBuffer())
  if (typeof Buffer !== 'undefined' && Buffer.isBuffer(data))
    return new Uint8Array(data)
  throw new Error('Unsupported relay frame')
}

export class E2ESession {
  state: SessionState = 'init'
  /** Why the session last failed; read by the tunnel's link-drop log. */
  failure?: Error
  /** WebSocket close code when a ready session's socket closed. */
  closeCode?: number
  onFrame?: (frame: any) => void
  onState?: (state: SessionState) => void
  private socket?: RelayWebSocket
  private keys?: Awaited<ReturnType<typeof deriveSessionKeys>>
  private sendCounter = 0n
  // The desktop numbers its frames from 0, one per frame (checked live on
  // 0.4.1200: 69 frames over HTTP and /ws/threads read 0…68).
  private receiveCounter = 0n
  private binary = false
  private receiveChain = Promise.resolve()
  private sendChain = Promise.resolve()
  private outbox: unknown[] = []
  private connectPromise?: Promise<void>

  constructor(
    private pairing: PairingConfig,
    private webSocketFactory: WebSocketFactory = (url) => new WebSocket(url),
    private diagnose: (probeUrl: string) => Promise<Error> = (url) =>
      diagnoseRelayFailure(url),
    private endpoint?: SessionEndpoint,
    private options: E2ESessionOptions = {},
  ) {}

  get binaryFrames(): boolean {
    return this.binary
  }

  private setState(state: SessionState) {
    this.state = state
    this.onState?.(state)
  }

  async connect(): Promise<void> {
    if (this.state === 'ready') return
    if (this.connectPromise) return this.connectPromise
    this.connectPromise = this.doConnect().finally(() => {
      this.connectPromise = undefined
    })
    return this.connectPromise
  }

  private async doConnect(): Promise<void> {
    let url: URL
    let probeUrl: URL | undefined
    if (this.endpoint) {
      url = new URL(this.endpoint.url)
    } else {
      const id = await routingId(this.pairing.connectCode)
      url = new URL(this.pairing.relayUrl)
      url.protocol = url.protocol === 'http:' ? 'ws:' : 'wss:'
      url.pathname = `/c/${id}/__alma_e2e__`
      probeUrl = new URL(url)
      probeUrl.protocol = url.protocol === 'ws:' ? 'http:' : 'https:'
    }
    const pair = await createKeyPair()
    const nonce = crypto.getRandomValues(new Uint8Array(16))
    const socket = this.webSocketFactory(url.toString())
    this.failure = undefined
    this.closeCode = undefined
    this.sendCounter = 0n
    this.receiveCounter = 0n
    this.sendChain = Promise.resolve()
    this.socket = socket
    socket.binaryType = 'arraybuffer'
    this.setState('await-hi')
    return new Promise<void>((resolve, reject) => {
      let settled = false
      let opened = false
      let diagnosing = false
      const timer = setTimeout(() => {
        fail(new Error('Desktop did not respond'))
      }, this.endpoint?.handshakeTimeoutMs ?? HANDSHAKE_TIMEOUT_MS)
      const fail = (error: Error) => {
        clearTimeout(timer)
        if (this.socket !== socket) return
        if (this.state === 'failed' || this.state === 'closed') {
          if (!settled) reject(error)
          settled = true
          return
        }
        settled = true
        this.failure = error
        this.setState('failed')
        reject(error)
        // A ready session that fails (bad frame, gap) would otherwise keep
        // its socket open beside the tunnel's replacement session.
        socket.close()
      }
      socket.addEventListener(
        'open',
        () => {
          opened = true
          socket.send(
            JSON.stringify({
              t: 'hi',
              epk: base64url(pair.publicKey),
              n: base64url(nonce),
              ...(this.options.binaryFrames === false ? {} : { bin: 1 }),
            }),
          )
        },
        { once: true },
      )
      socket.addEventListener(
        'error',
        () => {
          // A failed upgrade gives no reason; probe the relay to name it.
          if (opened || this.state !== 'await-hi')
            return fail(new Error('Relay connection failed'))
          if (!probeUrl) return fail(new Error('Direct connection failed'))
          diagnosing = true
          clearTimeout(timer)
          void this.diagnose(probeUrl.toString())
            .catch(() => new Error('Relay connection failed'))
            .then(fail)
        },
        { once: true },
      )
      socket.addEventListener('close', (event) => {
        if (diagnosing || this.socket !== socket) return
        if (this.state === 'ready' && typeof event?.code === 'number')
          this.closeCode = event.code
        // Closing before the responder's hi means the handshake can never finish.
        if (this.state === 'await-hi') fail(new Error('Desktop is offline'))
        else if (this.state !== 'failed') this.setState('closed')
      })
      socket.addEventListener('message', (event) => {
        this.receiveChain = this.receiveChain
          .then(async () => {
            if (this.socket !== socket) return
            if (this.state === 'await-hi') {
              if (typeof event.data !== 'string')
                throw new Error('Expected text handshake frame')
              const frame = JSON.parse(event.data)
              if (frame.t === 'err')
                throw new Error(frame.message || 'Relay authentication failed')
              if (frame.t !== 'hi')
                throw new Error('Unexpected handshake frame')
              this.binary =
                this.options.binaryFrames !== false && frame.bin === 1
              const responderPublic = fromBase64url(frame.epk)
              const responderNonce = fromBase64url(frame.n)
              this.keys = await deriveSessionKeys({
                connectCode: this.pairing.connectCode,
                myPrivateKey: pair.privateKey,
                peerPublic: responderPublic,
                initiatorPublic: pair.publicKey,
                responderPublic,
                initiatorNonce: nonce,
                responderNonce,
              })
              if (this.state !== 'await-hi' || this.socket !== socket) return
              if (
                !constantTimeEqual(
                  fromBase64url(frame.cr),
                  this.keys.confirmResponder,
                )
              ) {
                socket.send(
                  JSON.stringify({ t: 'err', message: 'auth-failed' }),
                )
                throw new Error('Relay authentication failed')
              }
              socket.send(
                JSON.stringify({
                  t: 'ok',
                  ci: base64url(this.keys.confirmInitiator),
                }),
              )
              clearTimeout(timer)
              settled = true
              this.setState('ready')
              for (const queued of this.outbox.splice(0))
                await this.send(queued)
              resolve()
              return
            }
            if (this.state === 'ready' && this.keys) {
              const wire = await asBytes(event.data)
              const counter = frameCounter(wire)
              if (counter !== this.receiveCounter)
                throw new FrameOrderError(this.receiveCounter, counter)
              const plaintext = await openBytes(this.keys.s2c, wire)
              if (this.state !== 'ready' || this.socket !== socket) return
              this.receiveCounter++
              this.onFrame?.(decodeInnerFrame(plaintext))
            }
          })
          .catch(fail)
      })
    })
  }

  send(frame: unknown): Promise<void> {
    if (this.state !== 'ready' || !this.keys || !this.socket) {
      this.outbox.push(frame)
      return this.connect()
    }
    const { socket, keys } = this
    const next = this.sendChain.then(async () => {
      if (this.state !== 'ready' || this.socket !== socket)
        throw new Error('Session unavailable')
      const plaintext = encodeInnerFrame(
        frame as Record<string, unknown>,
        this.binary,
      )
      try {
        const wire = await sealBytes(keys.c2s, this.sendCounter++, plaintext)
        if (this.state !== 'ready' || this.socket !== socket)
          throw new Error('Session unavailable')
        socket.send(wire)
      } catch (error) {
        if (this.state === 'ready' && this.socket === socket) {
          this.failure =
            error instanceof Error ? error : new Error(String(error))
          this.setState('failed')
          socket.close()
        }
        throw error
      }
    })
    this.sendChain = next.catch(() => undefined)
    return next
  }

  close() {
    this.setState('closed')
    this.socket?.close()
  }
}
