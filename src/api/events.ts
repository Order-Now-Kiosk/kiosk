import type {Api, Flags} from './client'
import type {Db} from './db'
import type {Accepting, Handoff, HelpRequest, PaymentStatus, Stock} from './schema'
import type {Socket} from './transport'

export interface RefundRequest {
  refundId: string
  orderId: string
  amountWon: number
  terminal: {terminalTxId: string; approvalNo: string; approvedOn: string}
}
interface PendingHandoff {
  handoffId: string
  connectRef: string
  itemCount: number
  totalWon: number
  expiresAt: string
}
/** contracts/events.json 의 realtime 가운데 키오스크로 오는 것 */
interface Payloads {
  'snapshot': {role: 'KIOSK'; snapshot: {handoff: PendingHandoff | null; helpRequest: HelpRequest | null; refunds: RefundRequest[]; soldOut: string[]}}
  'order.accepted': {orderId: string; number: number}
  'order.ready': {orderId: string; number: number; counter: string | null}
  'order.cancelled': {orderId: string; number: number | null; reason: string}
  'payment.changed': {orderId: string; attemptId: string; status: PaymentStatus; amountWon: number}
  'refund.changed': {refundId: string; orderId: string; status: 'PENDING' | 'SUCCEEDED' | 'FAILED'; amountWon: number; terminal: RefundRequest['terminal'] | null}
  'handoff.pending': PendingHandoff
  'handoff.changed': {handoffId: string; status: Handoff['status']; currentOrderId: string | null}
  'handoff.release_requested': {handoffId: string; orderId: string; attemptId: string}
  'help.changed': HelpRequest
  'stock.changed': Stock
  'layout.published': {layoutVersion: number}
  'catalog.published': {catalogVersion: number}
  'flags.changed': Flags
  'accepting.changed': Accepting
  'device.command': {commandId: string; type: 'REPRINT' | 'RESTART'; orderId: string | null}
}
export type ServerEvent = {[K in keyof Payloads]: {type: K; data: Payloads[K]}}[keyof Payloads]
type Envelope = ServerEvent & {seq: number; entityId: string; revision: number | null}

const AGAIN_MS = [1000, 2000, 5000, 10_000]
const PING_MS = 25_000
const PONG_MS = 10_000
/** 기기에 적지 못했을 때 거기서부터 다시 받기까지 */
const REPLAY_MS = 5000
/** 토큰이 끝나서 서버가 닫았다 */
const UNAUTHENTICATED = 4401

/** 서버가 먼저 알려 주는 것. 끊기면 다시 붙고, 빠진 것은 마지막 seq 뒤부터 받는다 */
export class Feed {
  open = false
  private socket: Socket | null = null
  private tries = 0
  private expired = false
  private running = false
  private seq: number | undefined
  private ping: ReturnType<typeof setInterval> | undefined
  private pong: ReturnType<typeof setTimeout> | undefined
  private retry: ReturnType<typeof setTimeout> | undefined
  private turn = 0
  private queue: Promise<void> = Promise.resolve()
  /** 적지 못한 알림이 있다. 다시 받을 때까지 번호를 더 넘기지 않는다 */
  private missed = false
  private readonly revisions = new Map<string, number>()
  private readonly api: Api
  private readonly db: Db
  /** 잃으면 안 되는 일을 적지 못했으면 던진다. 그 알림부터 다시 받는다 */
  private readonly listen: (e: ServerEvent) => Promise<void>
  private readonly changed: (open: boolean) => void
  constructor(api: Api, db: Db, listen: (e: ServerEvent) => Promise<void>, changed: (open: boolean) => void) {
    this.api = api
    this.db = db
    this.listen = listen
    this.changed = changed
  }
  private get at() {
    return this.api.keyOf('seq')
  }
  async start(): Promise<void> {
    if (this.running) return
    this.running = true
    this.seq = await this.db.get<number>(this.at)
    void this.connect()
  }
  stop(): void {
    this.running = false
    this.drop()
  }
  /** 이것이 몇 번째 판까지 바뀌었다고 들었는지. 이보다 오래된 답은 지난 것이다 */
  revisionOf(entityId: string): number {
    return this.revisions.get(entityId) ?? 0
  }
  /** 인터넷이 바뀌었다고 한다. 정말 닿는지 바로 확인한다 */
  check(): void {
    if (!this.open) return this.hurry()
    this.api.link.down()
    this.beat()
  }
  private beat(): void {
    this.socket?.send('ping')
    this.pong ??= setTimeout(() => this.lose(), PONG_MS)
  }
  /** 기다리지 않고 바로 다시 붙어 본다 */
  hurry(): void {
    if (!this.running || this.open || this.socket) return
    clearTimeout(this.retry)
    void this.connect()
  }
  private async connect(): Promise<void> {
    const turn = ++this.turn, mine = () => this.running && turn === this.turn, fresh = this.expired
    this.missed = false
    try {
      const socket = await this.api.openEvents(this.seq, {
        open: () => {
          if (!mine()) return
          this.tries = 0
          this.open = true
          this.api.link.up()
          this.changed(true)
          this.ping = setInterval(() => {
            this.beat()
            void this.api.identity.token().then(accessToken => mine() && socket.send(JSON.stringify({type: 'auth', accessToken})), () => {})
          }, PING_MS)
        },
        message: data => mine() && this.receive(data),
        close: code => {
          if (!mine()) return
          this.expired = code === UNAUTHENTICATED
          this.lose()
        },
      }, fresh)
      if (!mine()) return socket.close()
      this.socket = socket
    } catch {
      if (mine()) this.lose()
    }
  }
  private receive(data: string): void {
    this.api.link.up()
    clearTimeout(this.pong)
    this.pong = undefined
    if (data === 'pong') return
    let e: Envelope
    try {
      e = JSON.parse(data) as Envelope
    } catch {
      return
    }
    if (typeof e.seq !== 'number') return
    const {turn} = this
    this.queue = this.queue.then(async () => {
      // 그 사이에 새로 붙었으면 처리한 것 뒤부터 다시 온다
      if (turn !== this.turn) return
      const last = this.revisions.get(e.entityId)
      if (e.revision === null || last === undefined || e.revision >= last) {
        if (e.revision !== null) this.revisions.set(e.entityId, e.revision)
        await this.listen(e)
      }
      if (this.missed || turn !== this.turn) return
      // 다 처리한 뒤에 적는다. 도중에 꺼지면 다시 받는다
      this.seq = e.seq
      await this.db.set(this.at, e.seq).catch(error => console.error('알림 번호', error))
    }).catch(error => {
      console.error('이벤트', e.type, error)
      if (turn === this.turn) this.replay()
    })
  }
  private replay(): void {
    if (this.missed) return
    this.missed = true
    this.retry = setTimeout(() => (this.drop(), void this.connect()), REPLAY_MS)
  }
  private drop(): void {
    this.turn++
    clearTimeout(this.retry)
    clearInterval(this.ping)
    clearTimeout(this.pong)
    this.pong = undefined
    this.socket?.close()
    this.socket = null
    if (this.open) {
      this.open = false
      this.changed(false)
    }
  }
  private lose(): void {
    this.drop()
    if (!this.running) return
    this.api.link.down()
    this.retry = setTimeout(() => void this.connect(), AGAIN_MS[Math.min(this.tries++, AGAIN_MS.length - 1)])
  }
}
