import {ulid} from '../../src/bridge/ulid'
import seed from '../../contracts/seed/coffee.json'
import errors from '../../contracts/errors.json'
import {optionsKey} from '../../contracts/price.mjs'
import {NoAnswer, type Req, type Res, type Socket, type SocketEvents, type Transport} from '../../src/api/transport'
import type {Accepting, Cart, CartStep, Catalog, HealthAnswer, Order, PaymentAttempt, Selection} from '../../src/api/schema'
import {Menu} from '../../src/state/menu'
import {START} from '../../src/state/state'

const id = (p: string) => `${p}_${ulid()}`
const refused = (code: string, body: object = {}): Res => ({status: errors.errors.find(e => e.code === code)!.http, body: {code, message: '', requestId: 'r', ...body}})
type Handler = (req: Req) => Res | Promise<Res>

/** 화면 흐름을 보는 데 필요한 만큼만 답하는 서버. 무엇이 몇 번 왔는지 적어 둔다 */
export class FakeServer implements Transport {
  /** 이 매장의 메뉴판. 켜기 전에 고치면 고친 것으로 시작한다 */
  readonly catalog = structuredClone(seed) as unknown as Catalog
  readonly calls: Req[] = []
  down = false
  accepting: Accepting = {open: true, reason: null, nextOpenAt: null}
  acceptMs: number | null = 100
  number = 100
  helpId = ''
  readonly soldOut = new Set<string>()
  readonly orders = new Map<string, Order>()
  readonly attempts = new Map<string, PaymentAttempt>()
  /** 다음에 올 요청 하나를 가로챈다. 이름은 `POST /v1/orders`처럼 */
  readonly next = new Map<string, Handler>()
  /** 서버가 저절로 고치지 않고 매니저에게 넘긴 승인 */
  readonly conflicts: Array<{attemptId: string; kind: 'LATE_APPROVAL' | 'AMOUNT_MISMATCH'}> = []
  private readonly answers = new Map<string, Res>()
  private readonly carts = new Map<string, Cart>()
  private readonly sessions = new Map<string, {cartId: string; open: boolean}>()
  private socket: SocketEvents | null = null
  /** 지금까지 알린 것. 뒤의 번호부터 달라고 하면 다시 준다 */
  private readonly told: string[] = []

  count(what: string): number {
    return this.sent(what).length
  }
  sent(what: string): Req[] {
    return this.calls.filter(c => this.name(c) === what)
  }
  private name({method, path}: Req): string {
    return `${method} ${path.split('?')[0]!.replace(/\/(coffee|[a-z]{3}_[0-9A-Z]{26})/g, '/:id')}`
  }
  fail(what: string, code: string, body: object = {}): void {
    this.next.set(what, () => refused(code, body))
  }
  /** 받아서 처리했지만 답은 못 간 것 */
  loseAnswer(what: string): void {
    this.next.set(what, async req => {
      this.handle(req)
      throw new NoAnswer('시험')
    })
  }
  /** 받아서 처리했지만 답은 돌려받은 것을 부를 때 간다 */
  hold(what: string): () => void {
    let answer = () => {}
    this.next.set(what, req => {
      const res = this.handle(req)
      return new Promise(r => (answer = () => r(res)))
    })
    return () => answer()
  }
  tell(type: string, data: object, entityId = 'x', revision: number | null = null): void {
    this.told.push(JSON.stringify({seq: this.told.length + 1, type, entityId, revision, data}))
    this.socket?.message(this.told.at(-1)!)
  }
  cut(): void {
    this.down = true
    this.close(1006)
  }
  close(code: number): void {
    this.socket?.close(code)
  }
  open(path: string, _protocols: string[], events: SocketEvents): Socket {
    const after = /after=(\d+)/.exec(path)
    setTimeout(() => {
      if (this.down) return events.close(1006)
      this.socket = events
      events.open()
      if (after) return this.told.slice(Number(after[1])).forEach(e => events.message(e))
      this.tell('snapshot', {role: 'KIOSK', snapshot: {handoff: null, helpRequest: null, refunds: [], soldOut: [...this.soldOut]}})
    }, 5)
    return {send: d => void (d === 'ping' && !this.down && events.message('pong')), close: () => void (this.socket = null)}
  }
  async request(req: Req): Promise<Res> {
    if (this.down) throw new NoAnswer('시험')
    this.calls.push(req)
    const what = this.name(req), special = this.next.get(what)
    if (special) {
      this.next.delete(what)
      return special(req)
    }
    return this.handle(req)
  }
  private handle(req: Req): Res {
    const key = req.headers['idempotency-key'], known = key && this.answers.get(key)
    if (known) return known
    const res = this.route(req)
    if (key) this.answers.set(key, res)
    return structuredClone(res)
  }

  private route(req: Req): Res {
    const ok = (body: unknown = null): Res => ({status: 200, body}), at = req.path.split('?')[0]!.split('/'), b = req.body as never as Record<string, never>
    switch (this.name(req)) {
      case 'POST /v1/devices': return ok({deviceId: id('dev'), storeId: 'coffee', kind: 'KIOSK', label: '3번 키오스크', terminalId: 't3'})
      case 'POST /v1/devices/:id/token': return ok({accessToken: ulid(), expiresAt: new Date(Date.now() + 900_000).toISOString()})
      case 'POST /v1/devices/:id/heartbeat': return ok({serverTime: new Date().toISOString(), baseLevel: 1, catalogVersion: seed.catalogVersion, layoutVersion: seed.layout.layoutVersion, capabilities: this.capabilities, accepting: this.accepting, voice: this.models})
      case 'GET /v1/stores/:id/catalog': return ok({...this.catalog, photos: []})
      case 'GET /v1/stores/:id/layout': return ok(seed.layout)
      case 'GET /v1/stores/:id/stock': return ok({stock: [...this.soldOut].map(targetKey => ({targetKey, soldOut: true}))})
      case 'POST /v1/sessions': {
        if (!this.accepting.open) return refused('STORE_CLOSED')
        for (const s of this.sessions.values()) s.open = false
        const cart = this.cart(b['fulfillment'] ?? null), sessionId = id('ses')
        this.sessions.set(sessionId, {cartId: cart.cartId, open: true})
        return ok({sessionId, storeId: 'coffee', cartId: cart.cartId, cartRevision: cart.revision, catalogVersion: seed.catalogVersion, layoutVersion: seed.layout.layoutVersion, capabilities: this.capabilities, timers: START.timers})
      }
      case 'DELETE /v1/sessions/:id':
        this.sessions.get(at[3]!)!.open = false
        return ok()
      case 'GET /v1/carts/:id': return ok(this.carts.get(at[3]!))
      case 'POST /v1/carts/:id/commands': {
        const cart = this.carts.get(at[3]!)
        if (!cart) return refused('NOT_FOUND')
        if (b['expectedRevision'] !== cart.revision) return refused('CART_CHANGED', {currentRevision: cart.revision})
        const next = structuredClone(cart)
        for (const step of b['op'] === 'MANY' ? (b['commands'] as unknown as CartStep[]) : [b as never as CartStep]) this.change(next, step)
        if (next.lines.some(l => l.quantity > this.menu.item(l.itemId)!.maxQuantity)) return refused('QUANTITY_LIMIT')
        Object.assign(cart, next)
        cart.lastChange = {actionId: b['actionId']!, lineId: cart.lines.at(-1)?.lineId ?? null} as unknown as Cart['lastChange']
        return ok(cart)
      }
      case 'POST /v1/orders': {
        const cart = this.carts.get(b['cartId']!)!
        if (this.shut) return refused('STORE_CLOSED')
        if (this.soldIn(cart.lines)) return refused('SOLD_OUT', {diffs: []})
        const order = {
          orderId: id('ord'), storeId: 'coffee', storeLabel: '모은커피 시청점', channel: 'KIOSK', fulfillment: b['fulfillment'], status: 'PAYMENT_PENDING', revision: 1, lines: cart.lines, totalWon: cart.totalWon,
          payment: null, refund: null, ticket: null, paidAt: null,
        } as unknown as Order
        this.orders.set(order.orderId, order)
        return ok(order)
      }
      case 'GET /v1/orders/:id': return ok(this.orders.get(at[3]!))
      case 'GET /v1/orders/:id/receipt': return ok({orderId: at[3]})
      case 'POST /v1/orders/:id/payments': {
        if (this.shut) return refused('STORE_CLOSED')
        if (this.soldIn(this.orders.get(at[3]!)!.lines)) return refused('SOLD_OUT', {diffs: []})
        const a = {attemptId: id('pay'), orderId: at[3]!, method: b['method'], status: b['method'] === 'CASH' ? 'AWAITING_CASH' : 'AWAITING_CARD', amountWon: b['expectedAmountWon'], terminalId: b['terminalId'] ?? null} as unknown as PaymentAttempt
        this.attempts.set(a.attemptId, a)
        this.orders.get(at[3]!)!.payment = a
        return ok(a)
      }
      case 'POST /v1/orders/:id/payments/:id/result': {
        const a = this.attempts.get(at[5]!)!, live = ['AWAITING_CARD', 'PROCESSING', 'UNKNOWN'].includes(a.status), result = b['result'] as unknown as string
        if (result === 'APPROVED') {
          if (a.status === 'SUCCEEDED') return ok(a)
          if (!live || b['amountWon'] !== a.amountWon) {
            this.conflicts.push({attemptId: a.attemptId, kind: live ? 'AMOUNT_MISMATCH' : 'LATE_APPROVAL'})
            return ok(a)
          }
          a.status = 'SUCCEEDED'
          this.paid(at[3]!)
        } else if (live) a.status = result === 'CARD_READ' ? 'PROCESSING' : result === 'NO_RESULT' ? 'UNKNOWN' : result !== 'TIMEOUT' ? 'FAILED' : a.status === 'AWAITING_CARD' ? 'CANCELLED' : 'UNKNOWN'
        return ok(a)
      }
      case 'POST /v1/orders/:id/payments/:id/cancel': {
        const a = this.attempts.get(at[5]!)!
        if (!a.status.startsWith('AWAITING') && a.status !== 'CANCELLED') return refused('CARD_ALREADY_READ')
        a.status = 'CANCELLED'
        return ok(a)
      }
      case 'POST /v1/handoff-codes/claim': {
        // 넘어온 장바구니가 세션에 붙고, 세션이 갖고 있던 빈 것은 없어진다
        const s = this.sessions.get(b['sessionId']!)!
        if (!s.open) return refused('INVALID_REQUEST')
        this.carts.delete(s.cartId)
        const cart = this.cart('TAKEOUT')
        this.change(cart, {op: 'ADD', lines: [{itemId: 'latte', options: {temp: ['ice'], size: ['m']}, quantity: 1}]})
        s.cartId = cart.cartId
        return ok({handoffId: id('hof'), status: 'CLAIMED', cart})
      }
      case 'POST /v1/refunds/:id/result': return ok({})
      case 'POST /v1/help-requests': return ok({helpId: (this.helpId = id('hlp')), kind: b['kind'], status: 'NEW'})
      case 'POST /v1/help-requests/:id/cancel': return ok({})
      case 'POST /v1/devices/:id/connect-refs': return ok({connectRef: ulid(), url: 'https://app.example/k/1?c=1', expiresAt: ''})
      case 'POST /v1/handoffs/:id/decline':
      case 'POST /v1/handoffs/:id/release': return ok({})
    }
    return refused('NOT_FOUND')
  }
  /** 받아쓰기와 말뜻에 쓸 모델 */
  models: HealthAnswer['voice'] | null = null
  capabilities = {voice: true, handoff: true, handoffWays: ['NFC', 'QR'], camera: true, newLayout: true, preorder: false, appPayment: false, cash: true}

  paid(orderId: string): void {
    const o = this.orders.get(orderId)!
    if (o.paidAt) return
    o.paidAt = new Date().toISOString()
    o.status = 'ACCEPTANCE_PENDING'
    o.revision++
    if (this.acceptMs !== null) setTimeout(() => this.accept(orderId), this.acceptMs)
  }
  accept(orderId: string): void {
    const o = this.orders.get(orderId)!
    if (o.status !== 'ACCEPTANCE_PENDING') return
    o.status = 'ACCEPTED'
    o.revision++
    o.ticket = {number: ++this.number, counter: null} as Order['ticket']
    this.tell('order.accepted', {orderId, number: this.number})
  }
  /** 매장이 닫혔다. 이 키오스크만 멈춘 것이면 하던 주문은 받는다 */
  private get shut(): boolean {
    return !this.accepting.open && this.accepting.reason !== 'DEVICE_PAUSED'
  }
  /** 주문을 받는지 바꾸고 알린다 */
  accepts(reason: Accepting['reason'], nextOpenAt: string | null = null): void {
    this.accepting = {open: !reason, reason, nextOpenAt}
    this.tell('accepting.changed', this.accepting)
  }
  private get menu(): Menu {
    return new Menu(this.catalog)
  }
  private soldIn(lines: Selection[]): boolean {
    return lines.some(l => this.menu.soldOut(this.soldOut, l))
  }
  private line({itemId, options, quantity}: Selection, lineId = id('lin')): Cart['lines'][number] {
    const item = this.menu.item(itemId)!, unitPriceWon = this.menu.unitPrice(item, options)
    return {lineId, itemId, name: item.name, easyName: item.easyName, options, optionLabels: [], easyOptionLabels: [], quantity, unitPriceWon, lineAmountWon: unitPriceWon * quantity, soldOut: false}
  }
  private cart(fulfillment: Cart['fulfillment']): Cart {
    const cart: Cart = {cartId: id('crt'), storeId: 'coffee', revision: 1, fulfillment, lines: [], itemCount: 0, totalWon: 0, lastChange: null, lockedByHandoffId: null}
    this.carts.set(cart.cartId, cart)
    return cart
  }
  private change(cart: Cart, step: CartStep): void {
    if (step.op === 'ADD') for (const l of step.lines) {
      const old = cart.lines.find(o => o.itemId === l.itemId && optionsKey(o.options) === optionsKey(l.options))
      if (old) Object.assign(old, this.line({...old, quantity: old.quantity + l.quantity}, old.lineId))
      else cart.lines.push(this.line(l))
    }
    if (step.op === 'CLEAR') cart.lines = []
    if (step.op === 'REMOVE') cart.lines = cart.lines.filter(l => l.lineId !== step.lineId)
    if (step.op === 'SET_QUANTITY') cart.lines = cart.lines.map(l => (l.lineId === step.lineId ? this.line({...l, quantity: step.quantity}, l.lineId) : l))
    if (step.op === 'SET_OPTIONS') cart.lines = cart.lines.map(l => (l.lineId === step.lineId ? this.line({...l, options: step.options}, l.lineId) : l))
    if (step.op === 'SET_FULFILLMENT') cart.fulfillment = step.fulfillment
    cart.revision++
    cart.itemCount = cart.lines.reduce((n, l) => n + l.quantity, 0)
    cart.totalWon = cart.lines.reduce((n, l) => n + l.lineAmountWon, 0)
  }
}
