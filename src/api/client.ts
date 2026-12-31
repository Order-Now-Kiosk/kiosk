import {ulid} from '../bridge/ulid'
import type {Db} from './db'
import {DeviceIdentity} from './device'
import {ApiError} from './errors'
import {Link} from './link'
import type {
  Capabilities, Cart, CartCommand, Catalog, ConnectRef, Handoff, HealthAnswer, HealthReport, HelpRequest, Layout, Order, PaymentAttempt, Receipt, Refund, Session, Stock, VoiceContext, VoiceResult,
} from './schema'
import type {Socket, SocketEvents, Transport} from './transport'

export const newKey = (prefix: string) => `${prefix}_${ulid()}`
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
const AGAIN_MS = [1000, 3000]

interface Call {
  body?: unknown
  /** 바꾸는 요청에는 꼭 넣는다. 다시 보낼 때 같은 값을 쓴다 */
  key?: string
  ifMatch?: string
  open?: boolean
  /** 답이 없거나 서버 잘못일 때 다시 보낼지 */
  again?: boolean
}
export interface PaymentReport {
  result: 'CARD_READ' | 'APPROVED' | 'DECLINED' | 'TIMEOUT' | 'NO_RESULT' | 'NOT_FOUND'
  amountWon: number
  terminalId: string
  terminalTxId?: string | null
  approvalNo?: string | null
  approvedAt?: string | null
  cardName?: string | null
  maskedPan?: string | null
  declineCode?: string | null
}
export type CancelReason = 'BACK' | 'CART_CHANGED' | 'TIMEOUT' | 'HOME' | 'HANDOFF_RELEASED'
export type EndReason = 'DONE' | 'HOME' | 'IDLE' | 'RESTART'

/** 계약(contracts/openapi.yaml)의 요청 가운데 키오스크가 부르는 것 */
export class Api {
  readonly identity: DeviceIdentity
  readonly link = new Link()
  readonly base: string
  readonly version: string
  private readonly transport: Transport
  constructor(transport: Transport, base: string, db: Db, version: string) {
    this.transport = transport
    this.base = base
    this.version = version
    this.identity = new DeviceIdentity(db, base, (path, body, key) => this.call('POST', path, {body, ...(key ? {key} : {}), open: true}))
  }

  async call<T>(method: string, path: string, {body, key, ifMatch, open, again = method === 'GET' || !!key}: Call = {}): Promise<T> {
    let signed = false, slowed = false
    for (let n = 0; ; n++) {
      try {
        const headers: Record<string, string> = {'x-client': `kiosk/${this.version}`}
        if (key) headers['idempotency-key'] = key
        if (ifMatch) headers['if-match'] = ifMatch
        if (!open) headers['authorization'] = `Bearer ${await this.identity.token()}`
        const res = await this.transport.request({method, path, headers, body})
        this.link.up()
        if (res.status < 300) return res.body as T
        throw new ApiError(res.status, res.body)
      } catch (e) {
        if (e instanceof ApiError) {
          if (e.code === 'UNAUTHENTICATED' && !open && !signed) {
            signed = true
            await this.identity.token(true)
            n--
            continue
          }
          if (e.code === 'RATE_LIMITED' && !slowed) {
            slowed = true
            await wait((e.body.retryAfterSec ?? 1) * 1000)
            n--
            continue
          }
          if (e.code !== 'INTERNAL') throw e
        } else this.link.down()
        const ms = AGAIN_MS[n]
        if (!again || ms === undefined) throw e
        await wait(ms)
      }
    }
  }
  private post<T>(path: string, body: unknown, key: string): Promise<T> {
    return this.call('POST', path, {body, key})
  }
  /** 이 서버의 이 기기 것만 가려 적는 이름 */
  keyOf(name: string): string {
    return `${name}|${this.base}|${this.device.deviceId}`
  }
  private get device() {
    return this.identity.current!
  }

  catalog = async (version?: number): Promise<Catalog> => {
    const c = await this.call<Catalog>('GET', `/v1/stores/${this.device.storeId}/catalog${version ? `?version=${version}` : ''}`), full = (u: string) => new URL(u, this.base + '/').href
    return {...c, photos: c.photos.map(p => ({...p, url400: full(p.url400), url1200: full(p.url1200)}))}
  }
  layout = (version?: number) => this.call<Layout>('GET', `/v1/stores/${this.device.storeId}/layout${version ? `?version=${version}` : ''}`)
  stock = async () => (await this.call<{stock: Stock[]}>('GET', `/v1/stores/${this.device.storeId}/stock`)).stock
  health = (report: HealthReport) => this.call<HealthAnswer>('POST', `/v1/devices/${this.device.deviceId}/heartbeat`, {body: report})

  startSession = (fulfillment?: 'DINE_IN' | 'TAKEOUT') => this.post<Session>('/v1/sessions', {storeId: this.device.storeId, channel: 'KIOSK', ...(fulfillment ? {fulfillment} : {})}, newKey('ses'))
  endSession = (id: string, reason: EndReason) => this.call<void>('DELETE', `/v1/sessions/${id}?reason=${reason}`, {key: newKey('end')})
  cart = (id: string) => this.call<Cart>('GET', `/v1/carts/${id}`)
  changeCart = (id: string, command: CartCommand) => this.post<Cart>(`/v1/carts/${id}/commands`, command, command.actionId)

  createOrder = (body: {sessionId: string; cartId: string; expectedRevision: number; expectedTotalWon: number; fulfillment: 'DINE_IN' | 'TAKEOUT'; handoffId?: string}) => this.post<Order>('/v1/orders', body, newKey('ord'))
  order = (id: string) => this.call<Order>('GET', `/v1/orders/${id}`)
  receipt = (id: string) => this.call<Receipt>('GET', `/v1/orders/${id}/receipt`)
  cancelOrder = (id: string, reason: 'CART_CHANGED' | 'LEFT' | 'TIMEOUT') => this.post<Order>(`/v1/orders/${id}/cancel`, {reason}, newKey('can'))
  startPayment = (orderId: string, body: {method: 'TERMINAL_CARD' | 'CASH'; expectedAmountWon: number; terminalId?: string}) => this.post<PaymentAttempt>(`/v1/orders/${orderId}/payments`, body, newKey('pay'))
  payment = (orderId: string, attemptId: string) => this.call<PaymentAttempt>('GET', `/v1/orders/${orderId}/payments/${attemptId}`)
  /** 다시 보내는 것은 장부가 한다. 닿지 않으면 바로 알려야 화면이 까닭을 말한다 */
  reportPayment = (orderId: string, attemptId: string, report: PaymentReport, key: string) => this.call<PaymentAttempt>('POST', `/v1/orders/${orderId}/payments/${attemptId}/result`, {body: report, key, again: false})
  cancelPayment = (orderId: string, attemptId: string, reason: CancelReason) => this.post<PaymentAttempt>(`/v1/orders/${orderId}/payments/${attemptId}/cancel`, {reason}, newKey('stop'))
  reportRefund = (refundId: string, body: {result: 'REFUNDED' | 'REJECTED'; terminalTxId: string | null}, key: string) => this.post<Refund>(`/v1/refunds/${refundId}/result`, body, key)

  callStaff = (body: {kind: 'HELP' | 'BRING' | 'CARD_LEFT'; step: string; sessionId?: string; askedText?: string; orderId?: string; itemCount?: number}) => this.post<HelpRequest>('/v1/help-requests', body, newKey('hlp'))
  cancelHelp = (id: string) => this.post<HelpRequest>(`/v1/help-requests/${id}/cancel`, undefined, newKey('hlp'))

  connectRef = () => this.post<ConnectRef>(`/v1/devices/${this.device.deviceId}/connect-refs`, undefined, newKey('ref'))
  handoff = (id: string) => this.call<Handoff>('GET', `/v1/handoffs/${id}`)
  claimHandoff = (id: string, sessionId: string, connectRef: string, key: string) => this.post<Handoff>(`/v1/handoffs/${id}/claim`, {sessionId, connectRef}, key)
  claimCode = (sessionId: string, code: string, key: string) => this.post<Handoff>('/v1/handoff-codes/claim', {sessionId, code}, key)
  declineHandoff = (id: string) => this.post<Handoff>(`/v1/handoffs/${id}/decline`, {reason: 'DEVICE_BUSY'}, newKey('hof'))
  releaseHandoff = (id: string) => this.post<Handoff>(`/v1/handoffs/${id}/release`, {by: 'KIOSK'}, newKey('hof'))

  resolveVoice = (body: VoiceContext) => this.call<VoiceResult>('POST', '/v1/voice/resolve', {body})
  answerVoice = (questionId: string, body: {optionId?: string; accepted?: boolean}) => this.post<VoiceResult>(`/v1/voice/questions/${questionId}/answer`, body, newKey('ans'))

  /** fresh 면 갖고 있던 토큰을 버리고 새로 받아 붙는다 */
  async openEvents(after: number | undefined, events: SocketEvents, fresh = false): Promise<Socket> {
    const token = await this.identity.token(fresh)
    return this.transport.open(`/v1/stores/${this.device.storeId}/events${after === undefined ? '' : `?after=${after}`}`, ['ordernow.v1', `bearer.${token}`], events)
  }
}
export type Flags = Pick<Capabilities, 'voice' | 'handoff' | 'camera' | 'newLayout'>
