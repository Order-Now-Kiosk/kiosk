import {codeOf, type CancelReason, type PaymentReport} from '../api'
import type {Order, PaymentAttempt, PaymentStatus} from '../api/schema'
import type {BridgeEvents} from '../bridge/messages'
import {BridgeError} from '../bridge/types'
import type {Kiosk} from './kiosk'
import {Ledger, type Entry} from './ledger'
import {masked} from './pan'
import {Printer} from './printer'
import {atHome} from './state'
import {won} from './words'

type Finished = BridgeEvents['terminal.finished']
/** 결과를 모를 때 단말기에 다시 묻는 때(초). 그 뒤로는 30초마다 */
const ASK_AT = [2, 4, 8, 16, 30]
const ASK_EVERY = 30
/** 승인된 뒤 이만큼 기다려도 번호가 없으면 ‘결제는 됐어요’로 바꾼다 */
const ACCEPT_MS = 2000
const LONG_MS = 5 * 60_000
const POLL_MS = 2000
const TERMINAL_SEC = 120
/** 이만큼 지나면 단말기가 이 시도로 새 카드를 읽을 일이 없다 */
const EXPIRED_MS = (TERMINAL_SEC + 30) * 1000
/** 거둔 것을 확인하는 데 이보다 오래 걸리면 손님에게 말한다 */
const HOLD_MS = 2000
/** 꽂힌 카드를 단말기가 이만큼 안 읽으면 다시 꽂으라고 한다 */
const REINSERT_MS = 2000
/** 다시 켜졌을 때 그 손님이 아직 앞에 있을 만한 시간 */
const RECENT_MS = 10 * 60_000

type Timer = 'result' | 'accept' | 'long' | 'poll' | 'remind' | 'tell' | 'reinsert' | 'hold'
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
const recent = (at: number) => Date.now() - at < RECENT_MS

/**
 * 주문을 만들고 돈을 받는 일. 한 번에 하나씩 차례로 한다.
 * 앞의 시도가 끝났거나 거둔 것이 확실해야 다음 결제를 연다. 카드를 읽은 뒤에는 무엇도 그 시도를 버리지 못한다.
 */
export class Payments {
  readonly ledger: Ledger
  readonly printer: Printer
  private cardIn = false
  /** 카드를 두고 간 것을 직원에게 알렸다 */
  private told = false
  /** 카드를 받는 화면이다 */
  private wanted = false
  /** 가장 나중에 현금을 고른 것. 그 사이에 다른 것을 누르면 없던 일이 된다 */
  private cashing: object | null = null
  /** 지금 단말기에 걸려 있거나 화면이 기다리는 시도 */
  private live: Entry | null = null
  /** 거뒀는지 단말기에 묻고 있는 시도 */
  private asking: Entry | null = null
  private cashAttempt: PaymentAttempt | null = null
  private line: Promise<unknown> = Promise.resolve()
  private stopped = false
  private readonly chasing = new Set<string>()
  private readonly timers = new Map<Timer, ReturnType<typeof setTimeout>>()
  private readonly k: Kiosk
  constructor(k: Kiosk) {
    this.k = k
    this.ledger = new Ledger(k.api, k.db, {taken: (e, body, a) => this.reported(e, body, a), refused: (e, body) => this.refused(e, body)})
    this.printer = new Printer(k)
  }
  stop(): void {
    this.stopped = true
    this.stopAll()
    this.ledger.stop()
  }
  private run<T>(job: () => Promise<T>): Promise<T> {
    const next = this.line.then(job)
    this.line = next.catch(e => console.error('결제', e))
    return next
  }
  private after(name: Timer, ms: number, job: () => void): void {
    this.stopTimer(name)
    this.timers.set(name, setTimeout(job, ms))
  }
  private stopTimer(...names: Timer[]): void {
    for (const n of names) clearTimeout(this.timers.get(n))
  }
  private stopAll(): void {
    this.stopTimer(...this.timers.keys())
  }
  /** 지금 손님의 시도인지. 아니면 화면을 건드리지 않는다 */
  private mine(e: Entry): boolean {
    return this.live === e && !e.left
  }
  /** 이 손님이 뺄 카드가 있는지 */
  private get pull(): 'card' | null {
    return this.cardIn && !this.k.s.leftCard ? 'card' : null
  }

  // ── 주문을 굳히고 카드를 기다리기 ──

  /** 결제 방법 화면이 열렸다. ‘카드’를 누르지 않고 바로 꽂아도 받는다 */
  open(): Promise<void> {
    this.wanted = true
    this.cashing = null
    this.tellIfHeld()
    return this.run(() => this.prepare(false))
  }
  private async order(): Promise<Order | null> {
    const {k} = this, {visit} = k, session = await k.open(), {cart, order} = k.s
    if (visit !== k.visit) return null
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
    const {k} = this, {visit} = k
    if (!this.wanted || this.live) return
    if (k.s.leftCard) return this.askPull()
    let e: Entry
    try {
      const order = await this.order()
      if (!order || !this.wanted || !k.s.hardware.card) return
      const a = await k.api.startPayment(order.orderId, {method: 'TERMINAL_CARD', expectedAmountWon: order.totalWon, ...(k.terminalId ? {terminalId: k.terminalId} : {})})
      e = await this.ledger.add({attemptId: a.attemptId, orderId: order.orderId, amountWon: a.amountWon, terminalId: a.terminalId ?? k.terminalId ?? ''})
    } catch (error) {
      return this.trouble(error, again)
    }
    // 단말기에 보내기 전에 손님이 마음을 바꿨다
    if (!this.wanted || visit !== k.visit) return this.drop(e, 'BACK')
    this.live = e
    try {
      await k.bridge.send('terminal.request', {attemptId: e.attemptId, orderId: e.orderId, amountWon: e.amountWon, timeoutSec: TERMINAL_SEC})
    } catch (error) {
      return this.unsent(e, error instanceof BridgeError ? error.code : 'DISCONNECTED', again)
    }
    this.reinsert()
  }
  /** 단말기가 요청을 받지 않았거나, 받았는지 모른다 */
  private async unsent(e: Entry, code: BridgeError['code'], again: boolean): Promise<void> {
    const {k} = this
    // 답만 끊긴 것이면 벌써 카드를 읽었을 수 있다. 단말기에 물어본 뒤에 정한다
    if (code === 'DISCONNECTED') {
      if (!(await this.takeBack(e, 'BACK'))) return
    } else if (e.read || e.done) return
    else await this.drop(e, 'BACK')
    if (!again && (code === 'BUSY' || code === 'DISCONNECTED')) {
      if (code === 'BUSY') await this.settle()
      return this.prepare(true)
    }
    k.set({hardware: {...k.s.hardware, card: false}})
  }
  private async trouble(e: unknown, again: boolean): Promise<void> {
    const {k} = this
    if (codeOf(e) === 'PAYMENT_IN_PROGRESS' && !again && k.s.order) {
      // 거둔 것을 서버가 아직 모르거나, 다시 켜기 전의 시도가 남아 있다
      const payment = (await k.api.order(k.s.order.orderId).catch(() => null))?.payment, known = payment && this.ledger.get(payment.attemptId)
      if (payment?.status.startsWith('AWAITING')) {
        if (known && !known.done) {
          this.live = known
          if (!(await this.takeBack(known, 'BACK'))) return
        } else await k.api.cancelPayment(payment.orderId, payment.attemptId, 'BACK').catch(error => console.warn('결제 거두기', error))
        return this.prepare(true)
      }
      if (known?.done) return this.doubt()
      if (payment) return this.unsure((this.live = known ?? null))
    }
    if (codeOf(e) === 'ALREADY_PAID' && k.s.order) return this.approved(k.s.order.orderId)
    k.orderFailed(e)
  }

  // ── 거두기 ──

  /** 카드 대기를 거둔다. 이미 카드를 읽었으면 false 이고, 그 결제를 끝까지 기다린다 */
  close(reason: CancelReason): Promise<boolean> {
    this.wanted = false
    this.cashing = null
    this.tellIfHeld()
    return this.run(() => this.halt(reason))
  }
  private halt(reason: CancelReason): Promise<boolean> {
    return this.live ? this.takeBack(this.live, reason) : Promise.resolve(!this.k.s.busy)
  }
  /** 거둔 것이 확실해지거나 카드를 읽은 것을 알 때까지 묻는다. 그동안 다른 결제는 시작하지 않는다 */
  private async takeBack(e: Entry, reason: CancelReason): Promise<boolean> {
    this.asking = e
    if (!e.left) this.tellIfHeld()
    while (!(await this.recall(e, reason)) && !this.stopped) {
      if (e.left && Date.now() - e.at > EXPIRED_MS) {
        void this.chase(e)
        break
      }
      await wait(POLL_MS)
    }
    this.asking = null
    this.stopTimer('hold')
    const {k} = this, d = k.s.dialog
    if (d?.k === 'msg' && d.about === 'terminal') k.set({dialog: null})
    if (this.live === e && (!e.read || e.left)) this.live = null
    if (e.left && e.read) void this.chase(e)
    return !e.read && !this.stopped
  }
  /** 한 번 거둬 본다. 거뒀거나 읽은 것을 알게 됐으면 true */
  private async recall(e: Entry, reason: CancelReason): Promise<boolean> {
    const known = () => e.read || e.done
    if (known()) return true
    // 단말기가 없는 기기에는 걸려 있을 것도 없다
    const none = this.k.hello?.terminal.status === 'NONE'
    const r = none ? {cancelled: true, alreadyRead: false} : await this.k.bridge.send('terminal.cancel', {attemptId: e.attemptId}).catch(() => null)
    if (known() || this.stopped) return true
    if (r?.alreadyRead) await this.reading(e)
    else if (r?.cancelled) await this.drop(e, reason)
    else if (r) await this.ask(e)
    return known()
  }
  /** 카드를 읽지 않은 것이 확실한 시도를 끝낸다 */
  private async drop(e: Entry, reason: CancelReason): Promise<void> {
    const {api} = this.k
    if (this.live === e) this.live = null
    await this.ledger.end(e)
    if (!api.link.lost) await api.cancelPayment(e.orderId, e.attemptId, reason).catch(error => console.warn('결제 거두기', error))
  }
  private tellIfHeld(): void {
    if (!this.asking) return
    this.after('hold', HOLD_MS, () => {
      const {k} = this, title = '카드 받는 기계를 확인하고 있어요', text = '확인되면 이어서 할게요. 조금만 기다려 주세요.'
      if (!this.asking || k.s.busy || atHome(k.s)) return
      k.set({dialog: {k: 'msg', title, text, no: '알겠어요', yes: '직원 부르기', onYes: {a: 'staff'}, about: 'terminal'}, toast: null})
      k.say(`${title}. ${text}`)
    })
  }

  // ── 현금 ──

  /** 카드 대기를 거두고 직원에게 받으러 와 달라고 한다. 도움 요청은 서버가 함께 만든다 */
  cash(): Promise<boolean> {
    const {k} = this, me = (this.cashing = {})
    this.wanted = false
    this.tellIfHeld()
    return this.run(async () => {
      if (!(await this.halt('BACK')) || this.cashing !== me) return false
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
    const {k} = this, e = attemptId ? this.ledger.get(attemptId) : undefined
    if (state === 'REMOVED') return this.removed()
    if (state === 'INSERTED') this.cardIn = true
    if (e && !e.done) return void this.reading(e)
    if (!this.cardIn || k.s.phase !== 'ready') return
    if (atHome(k.s)) return this.leaveCard()
    if (this.live) this.reinsert()
    else if (this.wanted) void this.open()
  }
  /** 기기 프로그램이 다시 붙으며 알려 준 카드 자리. 끊긴 사이에 뺐거나 꽂았을 수 있다 */
  slot(inserted: boolean): void {
    if (inserted === this.cardIn) return
    this.card({state: inserted ? 'INSERTED' : 'REMOVED', attemptId: null})
  }
  private async reading(e: Entry): Promise<void> {
    if (e.read) return
    e.read = true
    const {k} = this
    if (this.mine(e)) {
      this.wanted = false
      k.set({screen: 'card', busy: true, dialog: null, toast: null, point: null, cash: false, take: null})
      this.after('result', k.s.timers.resultWaitSec * 1000, () => void this.unsure(e))
    }
    await this.ledger.report(e, this.body(e, 'CARD_READ'))
  }
  private body(e: Entry, result: PaymentReport['result']): PaymentReport {
    return {result, amountWon: e.amountWon, terminalId: e.terminalId}
  }

  finished = async ({attemptId, ...f}: Finished): Promise<void> => {
    const e = this.ledger.get(attemptId)
    if (!e) return console.error('모르는 결제의 결과', attemptId, f.result)
    const report = {...f, maskedPan: masked(f.maskedPan)} as PaymentReport
    if (e.done) {
      // 끝낸 시도에 뒤늦게 온 승인. 화면은 그대로 두고, 어떻게 할지는 매니저가 정한다
      if (f.result === 'APPROVED' && e.approvedTx !== (f.terminalTxId ?? '')) await this.ledger.report(e, report)
      return
    }
    // 읽었다는 알림이 빠지고 결과가 먼저 왔다
    if (!e.read && f.result !== 'CANCELLED' && f.result !== 'TIMEOUT') void this.reading(e)
    switch (f.result) {
      case 'NO_RESULT':
        return this.unsure(e)
      case 'CANCELLED':
      case 'TIMEOUT':
        // 카드를 읽은 뒤라면 돈이 나갔는지 모르는 것이다
        if (e.read) return this.unsure(e)
        if (f.result === 'TIMEOUT') await this.ledger.report(e, this.body(e, 'TIMEOUT'))
        else await this.drop(e, 'BACK')
        if (this.live === e) this.live = null
        return void (!this.live && this.wanted && this.open())
      case 'DECLINED':
        await this.ledger.report(e, report)
        if (!this.mine(e)) return this.freed()
        this.live = null
        return this.declined()
      case 'APPROVED':
        if (this.mine(e)) {
          this.stopTimer('result')
          // 결제됐는지는 서버의 답이 정한다. 서버에 닿지 않을 때만 단말기의 승인을 믿는다
          if (f.amountWon === e.amountWon) this.after('accept', ACCEPT_MS, () => this.approved(e.orderId, 0))
          else this.doubt()
        }
        await this.ledger.report(e, report)
        if (!this.mine(e)) this.freed()
    }
  }
  /** 앞 손님의 결제가 끝나 단말기가 비었다. 기다리던 손님의 카드를 받는다 */
  private freed(): void {
    if (!this.wanted || this.live) return
    this.k.parts()
    void this.open()
  }
  private reported(e: Entry, {result}: PaymentReport, {status}: PaymentAttempt): void {
    if (result !== 'APPROVED' || !this.mine(e)) return
    if (status === 'SUCCEEDED') this.approved(e.orderId)
    else this.doubt()
  }
  private refused(e: Entry, {result}: PaymentReport): void {
    if (result === 'APPROVED' && this.mine(e)) return this.doubt()
    if (result !== 'CARD_READ') void this.k.staff.report(e.orderId)
  }

  // ── 결과를 모를 때 ──

  /** 승인됐는지 모른다. 새 결제를 만들지 않고, 단말기에 계속 묻는다 */
  private async unsure(e: Entry | null): Promise<void> {
    const {k} = this
    if (e?.done) return
    if ((!e || this.mine(e)) && !k.s.unknown) {
      this.stopTimer('result')
      k.set({screen: 'late', busy: false, unknown: true, dialog: null, toast: null, take: this.pull})
      k.say('결제를 확인하고 있어요. 다시 결제하지 마세요.')
      this.waiting()
      this.cardLeft()
    }
    if (!e) return
    if (!e.lost) await this.ledger.report(e, this.body(e, 'NO_RESULT'))
    void this.chase(e)
  }
  /** 단말기는 승인이라는데 서버는 그렇게 치지 않는다. 결제됐다고도, 다시 결제하라고도 하지 않고 직원을 부른다 */
  private doubt(): void {
    const {k} = this
    this.stopTimer('result', 'accept', 'poll', 'long')
    if (k.s.unknown && k.s.waitedLong) return
    void k.db.remove(k.api.keyOf('paid'))
    k.set({screen: 'late', busy: false, unknown: true, waitedLong: true, dialog: null, toast: null, take: this.pull})
    k.say('결제를 확인하고 있어요. 직원이 확인해 드릴게요. 다시 결제하지 마세요.')
    void k.staff.call({kind: 'HELP'})
    this.cardLeft()
  }
  private async chase(e: Entry): Promise<void> {
    if (this.chasing.has(e.attemptId)) return
    this.chasing.add(e.attemptId)
    // 매니저가 확인해 끝내면 e.done 이 켜진다
    for (let n = 0, was = 0; !e.done && !this.stopped; n++) {
      const at = ASK_AT[n] ?? was + ASK_EVERY
      await wait((at - was) * 1000)
      was = at
      if (await this.recall(e, 'HOME')) await this.ask(e)
    }
    this.chasing.delete(e.attemptId)
  }
  private async ask(e: Entry): Promise<void> {
    const {k} = this
    if (e.done || this.stopped || !k.hello?.terminal.supportsInquiry) return
    const r = await k.bridge.send('terminal.last', {attemptId: e.attemptId}).catch(() => null), f = r?.finished as Finished | null | undefined
    if (e.done) return
    if (f && (f.result === 'APPROVED' || f.result === 'DECLINED' || (!e.read && f.result !== 'NO_RESULT'))) return this.finished(f)
    // 단말기 회사가 거래가 없다고 확정했을 때만 돈이 나가지 않았다고 말한다
    if (!r?.confirmedNone) return
    await this.ledger.report(e, this.body(e, 'NOT_FOUND'))
    if (!this.mine(e)) return this.freed()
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
    this.stopTimer('result', 'accept', 'long')
    if (!k.s.cart.lines.length) {
      // 다시 켜진 뒤라 담은 메뉴가 남아 있지 않다
      const title = '결제가 안 됐어요', text = '돈은 나가지 않았어요. 처음부터 다시 골라 주세요.'
      k.reset('RESTART')
      k.set({dialog: {k: 'msg', title, text, no: '확인'}})
      return k.say(`${title}. ${text}`)
    }
    k.set({screen: 'fail', busy: false, unknown: false, waitedLong: false, dialog: null, toast: null, take: this.pull, nag: false})
    k.say('이 카드로는 결제가 안 됐어요. 돈은 나가지 않았어요.')
    this.cardLeft()
  }
  /** 돈은 받았다. 매장이 주문을 받아 번호를 줄 때까지 기다린다 */
  private approved(orderId: string, patience = ACCEPT_MS): void {
    const {k} = this
    if (k.s.order?.orderId !== orderId) return
    this.stopTimer('result')
    this.cashAttempt = null
    void k.db.set(k.api.keyOf('paid'), {orderId, at: Date.now(), phone: k.s.phone, cash: k.s.cash})
    if (k.s.screen === 'late') k.set({unknown: false, waitedLong: false})
    this.after('accept', patience, () => {
      if (k.s.order?.orderId !== orderId || k.s.screen === 'done' || k.s.screen === 'void') return
      if (k.s.screen !== 'late') {
        k.set({screen: 'late', busy: false, dialog: null, toast: null, take: this.pull})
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
    const {k, live} = this, e = this.ledger.get(attemptId)
    if (status !== 'SUCCEEDED' && status !== 'FAILED') return
    if (e && !e.done) void this.ledger.end(e)
    if (k.s.order?.orderId !== orderId) return
    if (status === 'SUCCEEDED' && attemptId === this.cashAttempt?.attemptId) return this.approved(orderId)
    if (!k.s.unknown || (live && live.attemptId !== attemptId)) return
    this.live = null
    if (status === 'SUCCEEDED') this.approved(orderId)
    else this.declined()
  }
  /** 이 주문이 어떻게 됐는지 서버에 묻고 화면을 맞춘다. 뒤늦게 온 옛 답은 버린다 */
  async look(orderId: string): Promise<void> {
    const {k} = this
    if (k.s.order?.orderId !== orderId) return
    const order = await k.api.order(orderId).catch(() => null)
    if (!order || k.s.order?.orderId !== orderId || order.revision < k.s.order.revision) return
    const waiting = k.s.screen === 'late' && !k.s.unknown
    if (order.status === 'CANCELLED') {
      if (order.paidAt) this.voided(order)
    } else if (order.ticket) this.accepted(order)
    else if (order.paidAt && !waiting && k.s.screen !== 'done') this.approved(orderId)
    else if (order.payment && k.s.unknown) this.changed(order.payment)
  }
  private accepted(order: Order): void {
    const {k} = this
    if (k.s.screen === 'done') return k.set({order})
    this.stopTimer('result', 'accept', 'long', 'poll')
    this.live = this.cashAttempt = null
    k.set({
      order, screen: 'done', busy: false, unknown: false, waitedLong: false, dialog: null, toast: null, point: null, nag: false, noPaper: false, take: this.pull,
      ...(k.s.cash && !k.staff.called ? {help: null} : {}),
    })
    k.say(`주문이 들어갔어요. 번호는 ${order.ticket!.number}번이에요.`)
    if (k.s.take === 'card') this.cardLeft()
    else void this.paper()
  }
  private voided(order: Order): void {
    const {k} = this, back = order.refund?.status === 'SUCCEEDED', was = k.s.screen === 'void' && k.s.order?.refund?.status === 'SUCCEEDED'
    this.stopTimer('result', 'accept', 'long', 'poll')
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
    this.tellStaff((k.s.read ? 20 : cardLeftStaffSec) * 1000)
  }
  private tellStaff(ms: number): void {
    if (this.told) return
    this.after('tell', ms, () => {
      this.told = true
      void this.k.staff.call({kind: 'CARD_LEFT'})
    })
  }
  /** 손님이 바뀌었는데 카드가 꽂혀 있다. 누구 것인지 모르므로 뺄 때까지 이 카드로는 결제하지 않는다 */
  leaveCard(): void {
    const {k} = this
    if (!this.cardIn) return
    k.set({leftCard: true})
    this.askPull()
    this.tellStaff(k.s.timers.cardLeftStaffSec * 1000)
  }
  askPull(title = '카드가 아직 꽂혀 있어요', text = '카드를 빼 주세요.'): void {
    const {k} = this
    k.set({dialog: {k: 'msg', title, text, no: '확인', about: 'card'}, toast: null})
    k.say(`${title}. ${text}`)
  }
  /** 금액보다 먼저 꽂은 카드는 다시 꽂아야 읽는 단말기가 있다 */
  private reinsert(): void {
    this.after('reinsert', REINSERT_MS, () => {
      const e = this.live
      if (this.cardIn && e && this.mine(e) && !e.read && !e.done) this.askPull('카드를 뺐다가 다시 꽂아 주세요', '아직 카드를 읽지 못했어요.')
    })
  }
  private removed(): void {
    const {k} = this, d = k.s.dialog
    this.cardIn = this.told = false
    this.stopTimer('remind', 'tell', 'reinsert')
    if (d?.k === 'msg' && d.about === 'card') k.set({dialog: null})
    if (k.s.leftCard) {
      k.set({leftCard: false})
      if (this.wanted) void this.open()
    }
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
    const e = this.live, {k} = this
    this.stopAll()
    this.wanted = false
    if (e && (e.read || e.done)) this.live = null
    const marked = this.ledger.leave()
    if (e?.read) void this.chase(e)
    void k.db.remove(k.api.keyOf('paid'))
    void this.dropCash()
    await marked
    await this.close(reason)
  }
  /** 지난번에 끝맺지 못한 결제부터 확인한다. 아직 앞에 있을 손님의 것만 화면에 되살리고, 나머지는 뒤에서 묻는다 */
  async resume(): Promise<void> {
    this.stopped = false
    const {k} = this, paid = await k.db.get<{orderId: string; at: number; phone: boolean; cash: boolean}>(k.api.keyOf('paid'))
    const last = this.ledger.all().filter(e => !e.left && recent(e.at) && (!e.done || e.approvedTx !== null)).at(-1)
    // 카드를 읽었다고 적기 전에 꺼졌을 수 있다
    if (last) await this.recall(last, 'HOME')
    const e = last?.read ? last : null, orderId = e?.orderId ?? (paid && recent(paid.at) ? paid.orderId : null)
    const order = orderId ? await k.api.order(orderId).catch(() => null) : null
    if (order && order.status !== 'CANCELLED' && order.status !== 'PICKED_UP') {
      // 화면을 먼저 되살린다. 단말기나 서버가 바로 답하면 그 손님에게 이어서 알려야 한다
      const known = !e || !!order.paidAt
      this.live = e
      k.set({order, screen: 'late', unknown: !known, phone: paid?.phone ?? false, cash: paid?.cash ?? false, take: this.pull})
      if (order.ticket) this.accepted(order)
      else if (known) this.approved(order.orderId)
      else if (e.done && !e.reports.length) this.doubt()
      else this.waiting()
    }
    await this.ledger.leave(this.live)
    this.ledger.start()
    void this.again()
  }
  /** 기기 프로그램이 다시 붙었다. 끊긴 사이의 일을 묻고, 카드를 받던 화면이면 새로 기다린다 */
  again(): Promise<void> {
    return this.run(async () => {
      await this.settle()
      await this.prepare(false)
    })
  }
  private async settle(): Promise<void> {
    for (const e of this.ledger.open) {
      await this.takeBack(e, e.left ? 'HOME' : 'BACK')
      if (!e.read || e.done) continue
      await this.ask(e)
      void this.chase(e)
    }
  }
}
