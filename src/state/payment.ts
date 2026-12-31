import {ApiError, codeOf, type CancelReason, type PaymentReport} from '../api'
import type {Order, PaymentAttempt, PaymentStatus} from '../api/schema'
import type {BridgeEvents} from '../bridge/messages'
import {BridgeError} from '../bridge/types'
import type {Kiosk} from './kiosk'
import {Ledger, type Entry} from './ledger'
import {Printer} from './printer'
import {won} from './words'

type Finished = BridgeEvents['terminal.finished']
/** 결과를 모를 때 단말기에 다시 묻는 때(초). 그 뒤로는 30초마다 */
const ASK_AT = [2, 4, 8, 16, 30]
const ASK_EVERY = 30
/** 매장이 받기를 이만큼 기다린 뒤에 ‘결제는 됐어요’로 바꾼다 */
const ACCEPT_MS = 2000
const LONG_MS = 5 * 60_000
const POLL_MS = 2000
const TERMINAL_SEC = 120
/** 다시 켜졌을 때 번호를 이어서 보여 줄 만한 시간 */
const RECENT_MS = 10 * 60_000

type Timer = 'result' | 'accept' | 'long' | 'poll' | 'remind' | 'tell'

/**
 * 주문을 만들고 돈을 받는 일. 한 번에 하나씩 차례로 한다.
 * 카드를 읽은 뒤에는 무엇도 이 시도를 버리거나 새 시도를 만들지 못한다.
 */
export class Payments {
  readonly ledger: Ledger
  readonly printer: Printer
  cardIn = false
  /** 꽂혀 있지만 아직 읽지 않은 카드. 금액을 보내는 순간 읽는다 */
  private fresh = false
  private wanted = false
  /** 지금 손님의 시도 */
  private live: Entry | null = null
  private cashAttempt: PaymentAttempt | null = null
  private line: Promise<unknown> = Promise.resolve()
  private readonly chasing = new Set<string>()
  private readonly timers = new Map<Timer, ReturnType<typeof setTimeout>>()
  private readonly k: Kiosk
  constructor(k: Kiosk) {
    this.k = k
    this.ledger = new Ledger(k.api, k.db)
    this.printer = new Printer(k)
  }
  private run<T>(job: () => Promise<T>): Promise<T> {
    const next = this.line.then(job)
    this.line = next.catch(() => {})
    return next
  }
  private after(name: Timer, ms: number, job: () => void): void {
    clearTimeout(this.timers.get(name))
    this.timers.set(name, setTimeout(job, ms))
  }
  private stop(...names: Timer[]): void {
    for (const n of names) clearTimeout(this.timers.get(n))
  }
  private stopAll(): void {
    for (const t of this.timers.values()) clearTimeout(t)
    this.timers.clear()
  }

  // ── 주문을 굳히고 카드를 기다리기 ──

  /** 결제 방법 화면이 열렸다. ‘카드’를 누르지 않고 바로 꽂아도 받는다 */
  open(): Promise<void> {
    this.wanted = true
    return this.run(() => this.prepare(false))
  }
  private async order(): Promise<Order | null> {
    const {k} = this, {visit} = k, session = await k.open(), {cart, order} = k.s
    if (order) return order
    if (!session || !cart.fulfillment) return null
    const made = await k.api.createOrder({
      sessionId: session.sessionId, cartId: cart.cartId, expectedRevision: cart.revision, expectedTotalWon: cart.totalWon, fulfillment: cart.fulfillment,
      ...(k.handoffs.current ? {handoffId: k.handoffs.current} : {}),
    })
    if (visit !== k.visit) return null
    k.set({order: made, changed: []})
    return made
  }
  private async prepare(again: boolean): Promise<void> {
    const {k} = this
    if (!this.wanted || this.live) return
    try {
      const order = await this.order()
      if (!order || !this.wanted || !k.s.hardware.card) return
      const a = await k.api.startPayment(order.orderId, {method: 'TERMINAL_CARD', expectedAmountWon: order.totalWon, ...(k.terminalId ? {terminalId: k.terminalId} : {})})
      const entry = await this.ledger.add({attemptId: a.attemptId, orderId: order.orderId, amountWon: a.amountWon, terminalId: a.terminalId ?? k.terminalId ?? ''})
      this.live = entry
      await k.bridge.send('terminal.request', {attemptId: entry.attemptId, orderId: entry.orderId, amountWon: entry.amountWon, timeoutSec: TERMINAL_SEC})
      if (this.fresh) await this.reading(entry)
    } catch (e) {
      await this.trouble(e, again)
    }
  }
  private async trouble(e: unknown, again: boolean): Promise<void> {
    const {k} = this
    if (e instanceof BridgeError) {
      const stuck = this.live
      this.live = null
      if (stuck) void k.api.cancelPayment(stuck.orderId, stuck.attemptId, 'BACK').catch(() => {})
      if (e.code === 'BUSY' && !again) {
        await this.settleOld()
        return this.prepare(true)
      }
      // 단말기가 받았는지 모르는 시도는 적어 둔 채로 두고, 다시 붙었을 때 거둔다
      return k.set({hardware: {...k.s.hardware, card: false}})
    }
    if (codeOf(e) === 'PAYMENT_IN_PROGRESS' && !again && k.s.order) {
      // 거둔 것을 서버가 아직 모른다. 확인한 뒤에 한 번만 다시 만든다
      const {payment} = await k.api.order(k.s.order.orderId)
      if (payment?.status.startsWith('AWAITING')) {
        await k.api.cancelPayment(payment.orderId, payment.attemptId, 'BACK')
        return this.prepare(true)
      }
      if (payment) return this.unsure(this.ledger.get(payment.attemptId) ?? null)
    }
    if (codeOf(e) === 'ALREADY_PAID' && k.s.order) return this.approved(k.s.order.orderId)
    k.orderFailed(e)
  }

  /** 카드 대기를 거둔다. 이미 카드를 읽었으면 false 이고, 그 결제를 끝까지 기다린다 */
  close(reason: CancelReason): Promise<boolean> {
    this.wanted = false
    return this.run(() => this.halt(reason))
  }
  private async halt(reason: CancelReason): Promise<boolean> {
    const e = this.live, {k} = this
    if (!e) return !k.s.busy
    if (e.read) return false
    const r = await k.bridge.send('terminal.cancel', {attemptId: e.attemptId}).catch(() => null)
    if (r?.alreadyRead) await this.reading(e)
    if (e.read) return false
    if (this.live === e) this.live = null
    if (r) await this.ledger.drop(e.attemptId)
    if (!k.api.link.lost) await k.api.cancelPayment(e.orderId, e.attemptId, reason).catch(error => console.warn('결제 거두기', error))
    return true
  }

  // ── 현금 ──

  /** 카드 대기를 거두고 직원에게 받으러 와 달라고 한다. 도움 요청은 서버가 함께 만든다 */
  cash(): Promise<boolean> {
    this.wanted = false
    return this.run(async () => {
      const {k} = this
      if (!(await this.halt('BACK'))) return false
      try {
        const order = await this.order()
        if (!order) return false
        this.cashAttempt = await k.api.startPayment(order.orderId, {method: 'CASH', expectedAmountWon: order.totalWon})
        return true
      } catch (e) {
        k.orderFailed(e)
        return false
      }
    })
  }
  /** 직원이 그 사이에 받았으면 false */
  dropCash(): Promise<boolean> {
    return this.run(async () => {
      const a = this.cashAttempt
      this.cashAttempt = null
      if (!a) return true
      try {
        await this.k.api.cancelPayment(a.orderId, a.attemptId, 'BACK')
        return true
      } catch (e) {
        if (codeOf(e) !== 'ALREADY_PAID') return true
        this.approved(a.orderId)
        return false
      }
    })
  }

  // ── 단말기가 알려 주는 것 ──

  card({state, attemptId}: BridgeEvents['terminal.card']): void {
    const {live, k} = this
    if (state === 'REMOVED') {
      this.cardIn = this.fresh = false
      return this.removed()
    }
    this.cardIn = state === 'INSERTED'
    if (live && attemptId === live.attemptId) void this.reading(live)
    else {
      this.fresh = this.cardIn
      if (this.cardIn && (k.s.screen === 'pay' || k.s.screen === 'card')) void this.open()
    }
  }
  private async reading(e: Entry): Promise<void> {
    if (e.read) return
    e.read = true
    this.fresh = false
    const {k} = this
    if (this.live === e) {
      k.set({screen: 'card', busy: true, dialog: null, toast: null, point: null, cash: false, take: null})
      this.after('result', k.s.timers.resultWaitSec * 1000, () => void this.unsure(e))
    }
    await this.ledger.report(e, this.body(e, 'CARD_READ'))
  }
  private body(e: Entry, result: PaymentReport['result']): PaymentReport {
    return {result, amountWon: e.amountWon, terminalId: e.terminalId}
  }

  finished = async (f: Finished): Promise<void> => {
    const e = this.ledger.get(f.attemptId), {k} = this
    if (!e || e.done) return
    const mine = this.live === e
    switch (f.result) {
      case 'CANCELLED':
        // 우리가 거둔 것은 이미 지웠다. 남아 있으면 단말기에서 누가 취소를 눌렀다
        if (e.read || !mine) return
        this.live = null
        await this.ledger.drop(e.attemptId)
        await k.api.cancelPayment(e.orderId, e.attemptId, 'BACK').catch(() => {})
        return void (this.wanted && this.open())
      case 'TIMEOUT':
        if (mine) this.live = null
        await this.ledger.report(e, this.body(e, 'TIMEOUT'))
        return void (mine && this.wanted && this.open())
      case 'NO_RESULT':
        return this.unsure(e)
    }
    const {attemptId: _, ...report} = f
    this.stop('result')
    await this.ledger.report(e, report as PaymentReport)
    if (!mine) return
    this.live = null
    if (f.result === 'APPROVED') this.approved(e.orderId)
    else this.declined()
  }

  // ── 결과를 모를 때 ──

  /** 승인됐는지 모른다. 새 결제를 만들지 않고, 단말기에 계속 묻는다 */
  private async unsure(e: Entry | null): Promise<void> {
    const {k} = this
    if (e && e.done) return
    this.stop('result')
    if ((!e || this.live === e) && !k.s.unknown) {
      k.set({screen: 'late', busy: false, unknown: true, dialog: null, toast: null, take: this.cardIn ? 'card' : null})
      k.say('결제를 확인하고 있어요. 다시 결제하지 마세요.')
      this.waiting()
      this.cardLeft()
    }
    if (!e) return
    await this.ledger.report(e, this.body(e, 'NO_RESULT'))
    void this.chase(e)
  }
  private async chase(e: Entry): Promise<void> {
    if (this.chasing.has(e.attemptId)) return
    this.chasing.add(e.attemptId)
    // 매니저가 확인해 끝냈으면 적어 둔 것이 지워진다
    for (let n = 0, was = 0; !e.done && this.ledger.get(e.attemptId) === e; n++) {
      const at = ASK_AT[n] ?? was + ASK_EVERY
      await new Promise(r => setTimeout(r, (at - was) * 1000))
      was = at
      await this.ask(e)
    }
    this.chasing.delete(e.attemptId)
  }
  private async ask(e: Entry): Promise<void> {
    const {k} = this
    if (e.done || !k.hello?.terminal.supportsInquiry) return
    const r = await k.bridge.send('terminal.last', {attemptId: e.attemptId}).catch(() => null), f = r?.finished as Finished | null | undefined
    if (f && f.result !== 'NO_RESULT') return this.finished(f)
    // 단말기 회사가 거래가 없다고 확정했을 때만 돈이 나가지 않았다고 말한다
    if (!r?.confirmedNone || e.done) return
    await this.ledger.report(e, this.body(e, 'NOT_FOUND'))
    if (this.live !== e) return
    this.live = null
    this.declined()
  }
  /** 5분이 지나면 직원을 저절로 부른다 */
  private waiting(): void {
    const {k} = this
    this.after('long', LONG_MS, () => {
      if (k.s.screen !== 'late') return
      k.set({waitedLong: true})
      void k.staff.call({kind: 'HELP'})
      k.say('직원이 확인해 드릴게요. 다시 결제하지 마세요.')
    })
  }

  // ── 결과가 나왔다 ──

  private declined(): void {
    const {k} = this
    this.stop('result', 'long')
    if (!k.s.cart.lines.length) {
      // 다시 켜진 뒤라 담은 메뉴가 남아 있지 않다
      const title = '결제가 안 됐어요', text = '돈은 나가지 않았어요. 처음부터 다시 골라 주세요.'
      k.reset('RESTART')
      k.set({dialog: {k: 'msg', title, text, no: '확인'}})
      return k.say(`${title}. ${text}`)
    }
    k.set({screen: 'fail', busy: false, unknown: false, waitedLong: false, dialog: null, toast: null, take: this.cardIn ? 'card' : null, nag: false})
    k.say('이 카드로는 결제가 안 됐어요. 돈은 나가지 않았어요.')
    this.cardLeft()
  }
  /** 돈은 받았다. 매장이 주문을 받아 번호를 줄 때까지 기다린다 */
  private approved(orderId: string): void {
    const {k} = this
    this.stop('result')
    this.cashAttempt = null
    if (k.s.order?.orderId !== orderId) return
    void k.db.set(k.api.keyOf('paid'), {orderId, at: Date.now(), phone: k.s.phone, cash: k.s.cash})
    if (k.s.screen === 'late') k.set({unknown: false})
    this.after('accept', ACCEPT_MS, () => {
      if (k.s.order?.orderId !== orderId || k.s.screen === 'done' || k.s.screen === 'void') return
      if (k.s.screen !== 'late') {
        k.set({screen: 'late', busy: false, dialog: null, toast: null, take: this.cardIn ? 'card' : null})
        k.say('결제는 됐어요. 매장에 주문을 넣고 있어요. 다시 결제하지 마세요.')
        this.waiting()
      }
      this.cardLeft()
    })
    // 보통은 order.accepted 가 먼저 온다. 알림을 놓쳤을 때를 위해 가끔 물어본다
    const poll = (n: number) => this.after('poll', POLL_MS, () => {
      if (!k.feed.open || n % 5 === 0) void this.look(orderId)
      poll(n + 1)
    })
    poll(1)
  }
  /** 서버에서 결제가 바뀌었다. 직원이 현금을 받았거나, 매니저가 모르던 결과를 확인했다 */
  changed({orderId, attemptId, status}: {orderId: string; attemptId: string; status: PaymentStatus}): void {
    const {k, live} = this
    if (k.s.order?.orderId !== orderId) return
    if (status === 'SUCCEEDED' && attemptId === this.cashAttempt?.attemptId) return this.approved(orderId)
    if (!live || live.attemptId !== attemptId || !k.s.unknown || (status !== 'SUCCEEDED' && status !== 'FAILED')) return
    this.live = null
    void this.ledger.drop(attemptId)
    if (status === 'SUCCEEDED') this.approved(orderId)
    else this.declined()
  }
  /** 이 주문이 어떻게 됐는지 서버에 묻고 화면을 맞춘다 */
  async look(orderId: string): Promise<void> {
    const {k} = this
    if (k.s.order?.orderId !== orderId) return
    const order = await k.api.order(orderId).catch(() => null)
    if (!order || k.s.order?.orderId !== orderId) return
    if (order.status === 'CANCELLED') {
      if (order.paidAt) this.voided(order)
    } else if (order.ticket) this.accepted(order)
    else if (order.paidAt && k.s.screen !== 'done') {
      const waiting = k.s.screen === 'late' && !k.s.unknown
      if (!waiting && !this.live) this.approved(orderId)
    }
  }
  private accepted(order: Order): void {
    const {k} = this
    if (k.s.screen === 'done') return k.set({order})
    this.stop('result', 'accept', 'long', 'poll')
    this.live = this.cashAttempt = null
    k.set({order, screen: 'done', busy: false, unknown: false, waitedLong: false, dialog: null, toast: null, point: null, nag: false, noPaper: false, take: this.cardIn ? 'card' : null})
    k.say(`주문이 들어갔어요. 번호는 ${order.ticket!.number}번이에요.`)
    if (this.cardIn) this.cardLeft()
    else void this.paper()
  }
  private voided(order: Order): void {
    const {k} = this, back = order.refund?.status === 'SUCCEEDED', was = k.s.screen === 'void' && k.s.order?.refund?.status === 'SUCCEEDED'
    this.stop('result', 'accept', 'long', 'poll')
    this.live = null
    void k.db.remove(k.api.keyOf('paid'))
    if (k.s.screen !== 'void') this.k.clock.restart()
    k.set({order, screen: 'void', busy: false, unknown: false, dialog: null, toast: null, take: null})
    if (back && !was) k.say(`주문이 취소됐어요. 낸 돈 ${won(order.totalWon)}은 돌려 드렸어요.`)
  }

  // ── 카드와 종이 챙기기 ──

  private cardLeft(): void {
    const {k} = this
    if (k.s.take !== 'card') return
    const {cardLeftRemindSec, cardLeftStaffSec} = k.s.timers
    this.after('remind', (k.s.read ? 12 : cardLeftRemindSec) * 1000, () => {
      k.set({nag: true})
      k.say('카드가 아직 꽂혀 있어요. 카드를 빼 주세요.')
    })
    this.after('tell', (k.s.read ? 20 : cardLeftStaffSec) * 1000, () => void k.staff.call({kind: 'CARD_LEFT'}))
  }
  private removed(): void {
    const {k} = this
    this.stop('remind', 'tell')
    if (k.s.take !== 'card') return
    k.set({take: null, nag: false})
    k.clock.restart()
    if (k.s.screen === 'done') void this.paper()
    else if (k.s.screen === 'fail') k.say('다른 카드로 다시 하시거나, 다른 방법을 고르세요.')
  }
  /** 번호표는 카드를 뺀 뒤에 나온다. 휴대폰 주문은 번호가 휴대폰에 있다 */
  private async paper(): Promise<void> {
    const {k} = this, {order, phone} = k.s
    if (!order) return
    const paper = phone ? 'NONE' : await this.printer.print(order)
    void k.db.remove(k.api.keyOf('paid'))
    if (k.s.order?.orderId !== order.orderId || paper === 'NONE') return
    k.set(paper === 'PRINTED' ? {take: 'paper'} : {noPaper: true})
    k.clock.restart()
    if (paper === 'PRINTED') k.say('번호표를 뽑아 주세요.')
  }
  taken(orderId: string): void {
    const {k} = this
    if (k.s.order?.orderId !== orderId || k.s.take !== 'paper') return
    k.set({take: null})
    k.clock.restart()
  }

  // ── 손님이 바뀌거나 다시 켜졌을 때 ──

  /** 이 손님의 화면이 끝났다. 결과를 모르는 결제는 뒤에서 계속 묻는다 */
  async leave(reason: CancelReason): Promise<void> {
    this.stopAll()
    void this.k.db.remove(this.k.api.keyOf('paid'))
    void this.dropCash()
    await this.close(reason)
    this.live = null
  }
  /** 지난번에 끝맺지 못한 결제부터 확인한다. 새 손님은 그다음이다 */
  async resume(left: Entry[]): Promise<void> {
    const {k} = this, paid = await k.db.get<{orderId: string; at: number; phone: boolean; cash: boolean}>(k.api.keyOf('paid'))
    const open = left.find(e => e.read && !e.done), orderId = open?.orderId ?? (paid && Date.now() - paid.at < RECENT_MS ? paid.orderId : null)
    const order = orderId ? await k.api.order(orderId).catch(() => null) : null
    if (order && order.status !== 'CANCELLED' && order.status !== 'PICKED_UP') {
      // 화면을 먼저 되살린다. 단말기가 바로 답하면 그 손님에게 이어서 알려야 한다
      k.set({order, screen: 'late', unknown: !!open, phone: paid?.phone ?? false, cash: paid?.cash ?? false, take: this.cardIn ? 'card' : null})
      if (order.ticket) this.accepted(order)
      else if (open) {
        this.live = open
        this.waiting()
      } else this.approved(order.orderId)
    }
    await this.settleOld()
  }
  /** 기기 프로그램이 다시 붙었다. 끊긴 사이의 일을 바로 묻는다 */
  async settleOld(): Promise<void> {
    const {k} = this
    for (const e of this.ledger.all()) {
      if (e.done) continue
      if (!e.read && e !== this.live) {
        const r = await k.bridge.send('terminal.cancel', {attemptId: e.attemptId}).catch(() => null)
        if (!r) continue
        if (!r.alreadyRead) {
          await this.ledger.drop(e.attemptId)
          void k.api.cancelPayment(e.orderId, e.attemptId, 'HOME').catch(error => {
            if (!(error instanceof ApiError)) console.warn('결제 거두기', error)
          })
          continue
        }
        await this.ledger.report(e, this.body(e, 'CARD_READ'))
      }
      if (!e.read) continue
      await this.ask(e)
      void this.chase(e)
    }
  }
}
