import {ApiError, codeOf, Feed, type Api, type Db, type EndReason, type ServerEvent} from '../api'
import type {Accepting, Capabilities, HealthAnswer, Layout, LineDiff, Selection, Session} from '../api/schema'
import type {Bridge, BridgeEvent, Hello, LevelAdvisor} from '../bridge/types'
import {StartLevel} from '../levels/start'
import {Reader, type Voice} from '../read/reader'
import {Talk} from '../voice/talk'
import {CartDesk, type Source} from './cart'
import {Countdown} from './clock'
import {Handoffs} from './handoff'
import {Menu} from './menu'
import {Payments} from './payment'
import {Refunds} from './refund'
import {Staff} from './staff'
import {ASK_STAFF, asking, atHome, canPhone, cleared, cutWords, firstScreen, holding, isCut, nameOf, NO_CART, slow, START, takesCard, type Draft, type Level, type Screen, type State, type Toast} from './state'
import {Store} from './store'
import {josa, opensAt, won} from './words'

export interface Deps {
  api: Api
  bridge: Bridge
  db: Db
  voice: Voice
  advisor: LevelAdvisor
  cameraUse: {allow(on: boolean): void}
  /** 화면에 달린 카메라로 QR코드를 읽는 기기. 매장이 카메라를 끄면 QR코드도 읽지 않는다 */
  qrByCamera: boolean
  /** 서버가 이 기기를 더는 모른다 */
  revoked: () => void
  reload: () => void
}
const HEALTH_MS = 60_000
const ALIVE_MS = 10_000
const TOAST_MS = 5000
const FREE = new Set(['staff', 'uncall', 'close', 'low', 'hc', 'cashno', 'micoff'])
const OK = ['READY', 'BUSY']
/** 단말기를 거둔 것을 확인하는 동안 카드 화면에 더 두는 시간 */
const HOLD_MS = 2000

/** 매장 배치를 껐을 때 쓰는 기본 배치. 색과 첫 화면, 안내 문구는 매장 것 그대로다 */
const plain = (l: Layout): Layout => ({...l, tpl: 'top', blocks: [...l.blocks.filter(b => b.type === 'notice'), {id: 'menu', type: 'menu'}]})

export class Kiosk {
  readonly store = new Store<State>(START)
  readonly clock = new Countdown(this)
  readonly api: Api
  readonly bridge: Bridge
  readonly db: Db
  readonly cart = new CartDesk(this)
  readonly payments: Payments
  readonly handoffs = new Handoffs(this)
  readonly refunds = new Refunds(this)
  readonly staff = new Staff(this)
  readonly talk = new Talk(this)
  readonly reader: Reader
  readonly feed: Feed
  private readonly start: StartLevel
  private readonly deps: Deps
  hello: Hello | null = null
  session: Session | null = null
  /** 손님마다 하나씩 는다. 앞 손님 때 보낸 것의 늦은 답을 가려낸다 */
  visit = 0
  source: Source = 'TOUCH'
  private opening: Promise<Session | null> | null = null
  private toastTimer: ReturnType<typeof setTimeout> | undefined
  /** 재등록 뒤에도 같은 기기 프로그램을 쓴다. 이전 실행의 응답은 버린다. */
  private run: symbol | null = null
  /** 서버에 공개된 가장 새 판 */
  private newest = {catalog: 0, layout: 0}
  /** 메뉴판과 배치가 늦게 도착해도 새 요청의 결과를 덮지 않는다. */
  private menuRequest = 0
  private published: Layout | null = null
  private advisable = false
  private sent = ''
  private readonly commands = new Set<string>()
  private readonly stops: Array<() => void> = []

  constructor(deps: Deps) {
    this.deps = deps
    this.api = deps.api
    this.bridge = deps.bridge
    this.db = deps.db
    this.payments = new Payments(this)
    this.reader = new Reader(this, deps.voice)
    this.start = new StartLevel(deps.advisor)
    this.feed = new Feed(deps.api, deps.db, e => this.heard(e), open => void (open && this.caughtUp()))
  }
  get s(): State {
    return this.store.get()
  }
  get menu(): Menu {
    return this.s.menu!
  }
  get terminalId(): string | null {
    return this.hello?.terminal.terminalId ?? this.api.identity.current?.terminalId ?? null
  }
  /** 휴대폰을 받는 창과 태그를 켜 두는 화면. 카드 화면과 결제 중, 새 주문을 받지 않을 때는 끈다 */
  get reading(): boolean {
    const {busy, closed, screen} = this.s
    return !busy && !closed && !['card', 'cash', 'late'].includes(screen)
  }
  set = (patch: Partial<State>): void => this.store.set(patch)
  say(text: string): void {
    this.reader.say(text)
  }
  flash(toast: Toast, ms = TOAST_MS): void {
    clearTimeout(this.toastTimer)
    this.set({toast})
    this.toastTimer = setTimeout(() => this.s.toast === toast && this.set({toast: null}), ms)
  }
  /** 서버가 거절했거나 답하지 않았다. 서버가 정한 말을 그대로 보인다 */
  sorry(e: unknown): void {
    if (codeOf(e) === 'DEVICE_REVOKED') return this.deps.revoked()
    if (codeOf(e) === 'UPGRADE_REQUIRED') return this.set({blocked: true})
    const text = e instanceof ApiError ? e.screen : '연결이 잠깐 끊겼어요. 담은 메뉴는 그대로 있어요.'
    console.warn('서버', e)
    if (!text) return
    const [title = '', ...rest] = text.split(/(?<=\.) /)
    this.flash({title: title.replace(/\.$/, ''), text: rest.join(' ')})
    this.say(text)
  }

  // ── 켜기 ──

  /** 메뉴판과 배치를 받고, 끝맺지 못한 결제를 확인한 뒤에 손님을 받는다 */
  async begin(): Promise<void> {
    this.run = Symbol()
    try {
      await this.prepare()
    } catch (e) {
      this.stop()
      throw e
    }
  }
  private async prepare(): Promise<void> {
    const [catalog, layout, stock] = await Promise.all([this.api.catalog(), this.api.layout(), this.api.stock()])
    this.published = layout
    this.set({menu: new Menu(catalog), layout, sold: new Set(stock.filter(t => t.soldOut).map(t => t.targetKey))})
    this.stops.push(this.bridge.onHello(h => this.greeted(h)), this.bridge.onEvent(e => this.device(e)))
    await this.payments.ledger.load()
    const {open} = this.payments.ledger
    await this.met(open.some(e => !e.left) ? 30_000 : open.length ? 10_000 : 3000)
    await this.report()
    this.set({level: this.s.read ? 4 : this.s.base})
    await this.payments.resume()
    this.set({phase: 'ready'})
    if (atHome(this.s)) this.payments.leaveCard()
    await this.refunds.resume()
    this.stops.push(this.api.link.onChange(lost => this.linked(lost)), this.store.subscribe(() => this.follow()))
    await this.feed.start()
    this.clock.start()
    const every = (ms: number, job: () => void) => {
      const t = setInterval(job, ms)
      this.stops.push(() => clearInterval(t))
    }
    // 지원이 끝난 판이면 새 판이 올라왔는지 다시 열어 본다
    every(HEALTH_MS, () => void (this.s.blocked && !holding(this.s) ? this.deps.reload() : this.report().catch(e => this.sorryQuietly(e))))
    const check = () => this.feed.check()
    // 받다 만 받아쓰기 모델도 이때 마저 받는다. 알려 주지 않는 기기에서는 다음에 상태를 알릴 때 받는다
    const back = () => {
      check()
      void this.report().catch(e => this.sorryQuietly(e))
    }
    addEventListener('offline', check)
    addEventListener('online', back)
    this.stops.push(() => (removeEventListener('offline', check), removeEventListener('online', back)))
    every(ALIVE_MS, () => void this.bridge.send('app.alive', {screen: this.s.screen}).catch(() => {}))
    every(1000, () => void this.handoffs.tick())
    this.follow()
  }
  /** 기기 프로그램이 붙을 때까지. 끝맺지 못한 결제가 있으면 단말기에 물어야 하므로 더 기다린다 */
  private met(ms: number): Promise<void> {
    return new Promise(done => {
      const t = setTimeout(done, ms), off = this.bridge.onHello(h => h && (clearTimeout(t), done()))
      this.stops.push(off)
    })
  }
  stop(): void {
    this.run = null
    this.sent = ''
    this.feed.stop()
    this.clock.stop()
    this.payments.stop()
    this.refunds.stop()
    this.start.watch(false)
    for (const f of this.stops.splice(0)) f()
  }
  private sorryQuietly(e: unknown): void {
    if (e instanceof ApiError && ['DEVICE_REVOKED', 'UPGRADE_REQUIRED'].includes(e.code)) this.sorry(e)
    else console.warn('기기 상태', e)
  }

  // ── 서버가 정한 것 ──

  private async report(): Promise<void> {
    const h = this.hello, m = this.talk.models, {told, newest, run} = this
    if (!run) return
    const answer = await this.api.health({
      appVersion: this.api.version, pendingResults: this.payments.ledger.pending,
      terminal: h?.terminal.status ?? 'ERROR', printer: h?.printer ?? 'ERROR', nfc: h?.nfc ?? 'NONE', qr: h?.qr ?? 'NONE',
      ...(m ? {voice: {state: h?.voice ?? 'ERROR', selfTestMs: this.selfTestMs}} : {}),
    }).catch(e => {
      if (run === this.run) throw e
      return null
    })
    if (!answer || run !== this.run) return
    this.api.identity.skew = Date.parse(answer.serverTime) - Date.now()
    const base = Math.min(4, Math.max(1, answer.baseLevel)) as Level
    // 묻는 동안에 공개 알림을 받았으면 앞서 요청한 판으로 돌아가지 않는다.
    if (this.newest === newest) this.newest = {catalog: answer.catalogVersion, layout: answer.layoutVersion}
    this.set({base, ...(atHome(this.s) && !this.s.read ? {level: base} : {})})
    this.allow(this.s.phase === 'ready' ? {...answer.capabilities, newLayout: this.s.caps.newLayout} : answer.capabilities)
    this.hear(answer.voice)
    // 묻는 사이에 알림이 왔으면 그것이 새것이다. 이 값을 모르는 옛 서버면 가진 값을 그대로 둔다
    if (answer.accepting && told === this.told) this.accept(answer.accepting)
    await this.refresh()
  }
  /** 주문을 받는지가 바뀌었다는 알림을 몇 번 받았는지 */
  private told = 0
  /** 주문을 받는지. 주문하는 손님이 없을 때만 화면을 바꾼다 */
  private accept({open, reason, nextOpenAt}: Accepting): void {
    const shut = reason === 'CLOSED_DATE' || reason === 'OUT_OF_HOURS'
    this.set({closed: open ? null : shut && nextOpenAt ? opensAt(Date.parse(nextOpenAt), Date.now() + this.api.identity.skew) : ASK_STAFF})
    if (this.s.screen !== (open ? 'closed' : 'idle')) return
    if (this.s.phase === 'ready') this.reset('HOME')
    else this.set({screen: open ? 'idle' : 'closed'})
  }
  /** 알림이 닿기 전에 서버가 먼저 거절했다. 까닭은 다시 물어서 적는다 */
  private refused(): void {
    this.set({closed: ASK_STAFF})
    this.reset('HOME')
    void this.report().catch(e => this.sorryQuietly(e))
  }
  /** 기능 스위치. 끄면 바로 사라지고 주문은 계속된다. 배치만 다음 손님부터 */
  private allow(caps: Capabilities): void {
    this.set({caps})
    if (!caps.voice) this.talk.stop()
    this.parts()
  }
  private selfTestMs: number | null = null
  /** 받아쓰기와 말뜻 모델을 메뉴판에 맞춰 켠다. 메뉴판이나 모델의 판이 바뀌면 다시 한다 */
  private hear(models: HealthAnswer['voice'] | null = this.talk.models): void {
    if (!this.run) return
    this.talk.models = models
    if (!models || !this.hello || this.hello.voice === 'NONE' || !this.s.caps.voice) return
    const {catalog} = this.menu, key = JSON.stringify([catalog.storeId, catalog.catalogVersion, models])
    if (key === this.sent) return
    this.sent = key
    this.bridge.send('voice.prepare', {catalogVersion: catalog.catalogVersion, catalog: catalog as unknown as Record<string, unknown>, stt: models.stt, nlu: models.nlu})
      .then(r => {
        if (this.sent !== key) return
        this.selfTestMs = r.selfTestMs
        // 모델을 못 받았거나 못 켰다. 다음에 서버에 상태를 알릴 때 다시 해 본다
        if (r.state === 'ERROR') this.sent = ''
      }, () => { if (this.sent === key) this.sent = '' })
  }
  /** 새 메뉴판과 배치는 손님이 없을 때 갈아 끼운다 */
  private async refresh(): Promise<void> {
    if (!atHome(this.s) || this.session || this.opening) return
    await this.use(this.newest.catalog, this.newest.layout, true)
  }
  private async use(catalog: number, layout: number, idle = false): Promise<void> {
    const {run, visit} = this
    if (!run) return
    const request = ++this.menuRequest
    const [c, l] = await Promise.all([
      this.menu.catalog.catalogVersion === catalog ? null : this.api.catalog(catalog), this.published!.layoutVersion === layout ? null : this.api.layout(layout),
    ])
    if (run !== this.run || request !== this.menuRequest || visit !== this.visit) return
    if (idle && (!atHome(this.s) || this.session || this.opening)) return
    if (c) {
      this.set({menu: new Menu(c)})
      this.hear()
    }
    if (l) this.published = l
    this.set({layout: this.s.caps.newLayout ? this.published : plain(this.published!)})
  }
  async reloadStock(): Promise<void> {
    try {
      this.set({sold: new Set((await this.api.stock()).filter(t => t.soldOut).map(t => t.targetKey))})
    } catch (e) {
      return void console.warn('품절', e)
    }
    await this.cart.sweep()
  }

  /** 잃으면 안 되는 일부터 적는다. 적지 못하면 던져서 이 알림을 다시 받게 한다 */
  private async heard(e: ServerEvent): Promise<void> {
    if (e.type === 'snapshot') for (const r of e.data.snapshot.refunds) await this.refunds.take(r)
    if (e.type === 'refund.changed' && e.data.status === 'PENDING' && e.data.terminal) await this.refunds.take({...e.data, terminal: e.data.terminal})
    try {
      this.event(e)
    } catch (error) {
      console.error('이벤트', e.type, error)
    }
  }
  private event(e: ServerEvent): void {
    const mine = 'orderId' in e.data && !!e.data.orderId && e.data.orderId === this.s.order?.orderId
    switch (e.type) {
      case 'snapshot': {
        const {handoff, helpRequest, soldOut} = e.data.snapshot
        this.set({sold: new Set(soldOut)})
        this.staff.changed(helpRequest)
        if (handoff) this.handoffs.pending(handoff)
        return void this.cart.sweep()
      }
      case 'order.accepted':
      case 'order.ready':
      case 'order.cancelled':
      case 'refund.changed':
        return void (mine && this.payments.look(e.data.orderId))
      case 'payment.changed':
        return this.payments.changed(e.data)
      case 'handoff.pending':
        return this.handoffs.pending(e.data)
      case 'handoff.changed':
        return this.handoffs.changed(e.data)
      case 'handoff.release_requested':
        return void this.handoffs.release(e.data)
      case 'help.changed':
        return this.staff.changed(e.data)
      case 'stock.changed': {
        const sold = new Set(this.s.sold)
        if (e.data.soldOut) sold.add(e.data.targetKey)
        else sold.delete(e.data.targetKey)
        this.set({sold})
        return void (e.data.soldOut && this.cart.sweep())
      }
      case 'layout.published':
        this.newest = {...this.newest, layout: e.data.layoutVersion}
        return void this.refresh().catch(x => console.warn('배치', x))
      case 'catalog.published':
        this.newest = {...this.newest, catalog: e.data.catalogVersion}
        return void this.refresh().catch(x => console.warn('메뉴판', x))
      case 'flags.changed':
        this.allow({...this.s.caps, voice: e.data.voice, handoff: e.data.handoff, camera: e.data.camera})
        // 꺼 둔 동안 메뉴판이 바뀌었다면 다시 켜는 즉시 그 판으로 듣는다.
        return this.hear()
      case 'accepting.changed':
        this.told++
        return this.accept(e.data)
      case 'device.command':
        return void this.command(e.data).catch(x => console.warn('직원의 부탁', x))
    }
  }
  private async command({commandId, type, orderId}: {commandId: string; type: 'REPRINT' | 'RESTART'; orderId: string | null}): Promise<void> {
    if (this.commands.has(commandId)) return
    this.commands.add(commandId)
    if (type === 'REPRINT') {
      if (orderId) await this.payments.printer.print(await this.api.order(orderId), commandId)
      return
    }
    // 결제하는 중이면 끝난 뒤에 다시 켠다
    if (holding(this.s)) return void setTimeout(() => (this.commands.delete(commandId), void this.command({commandId, type, orderId})), 5000)
    await this.bridge.send('app.restart', {reason: 'STAFF'}).catch(() => this.deps.reload())
  }

  // ── 끊김 ──

  /** 카드를 읽기 전이면 단말기를 거두고 가린다. 돌아오면 결제 방법부터 */
  private linked(lost: boolean): void {
    const {screen, busy} = this.s
    if (lost) {
      this.talk.stop()
      this.set({offline: true, ...(screen === 'card' && !busy ? {screen: 'pay'} : {})})
      if (!isCut(this.s)) return
      this.set({dialog: null, toast: null})
      return this.say(`지금은 여기서 주문할 수 없어요. ${cutWords(this.s)}`)
    }
    this.payments.ledger.hurry()
    this.feed.hurry()
    this.clock.restart()
    void (async () => {
      if (this.s.order) await this.payments.look(this.s.order.orderId)
      await this.cart.reload()
      await this.reloadStock()
      this.set({offline: false})
      this.handoffs.back()
      if (this.s.screen === 'pay' && !this.s.dialog) void this.payments.open()
    })()
  }
  /** 이벤트가 다시 붙었다. 빠뜨린 것이 있는지 지금 상태를 읽어 맞춘다 */
  private caughtUp(): void {
    void this.report().catch(e => this.sorryQuietly(e))
    if (this.s.order) void this.payments.look(this.s.order.orderId)
    else void this.cart.reload()
  }

  // ── 기기 ──

  private greeted(h: Hello | null): void {
    const before = this.hello
    this.hello = h
    if (h) this.payments.slot(h.cardInserted)
    this.parts()
    if (h?.headset !== undefined) this.listen(h.headset)
    if (this.s.phase !== 'ready' || !h) return
    if (!before) {
      this.sent = ''
      this.sentParts = ''
      this.follow()
      void this.payments.again()
    }
    this.hear()
    void this.report().catch(e => this.sorryQuietly(e))
  }
  /** 되는 부품에 맞춰 화면을 바꾼다 */
  parts(): void {
    const h = this.hello, {caps, screen, busy} = this.s, {qrByCamera, cameraUse} = this.deps, hadCard = this.s.hardware.card
    const card = !!h && OK.includes(h.terminal.status) && this.payments.ledger.safe, qr = h?.qr === 'READY' && (!qrByCamera || caps.camera)
    this.set({
      hardware: {card, printer: h?.printer ?? 'NONE', nfc: h?.nfc === 'READY', qr, voice: h?.voice === 'READY'},
      camera: {level: caps.camera && this.advisable, qr: qr && qrByCamera},
    })
    cameraUse.allow(caps.camera && this.s.cameraOn)
    if (this.talk.on && !this.s.hardware.voice) {
      this.talk.stop()
      this.flash({title: '지금은 말로 주문할 수 없어요', text: '화면에서 골라 주세요'})
    }
    if (this.s.dialog?.k === 'msg' && this.s.dialog.tap && !canPhone(this.s)) this.set({dialog: null})
    if (hadCard && !card && screen === 'card' && !busy) {
      this.set({screen: 'pay', dialog: null})
      this.flash({title: '카드를 받는 기계가 쉬고 있어요', text: '다른 방법으로 내 주세요'})
    }
    if (card && !hadCard) this.payments.freed()
    void this.advise()
  }
  /** 카메라와 추천 모델이 둘 다 되는지. 모델은 카메라를 쓰는 매장에서만 받는다 */
  private async advise(): Promise<void> {
    const able = this.s.caps.camera && this.s.cameraOn ? await this.deps.advisor.available().catch(() => false) : this.advisable
    if (able === this.advisable) return
    this.advisable = able
    this.set({camera: {...this.s.camera, level: this.s.caps.camera && able}})
  }
  /** 이어폰을 꽂으면 소리 안내와 한 번에 하나씩 묻는 화면이 켜진다. 빼도 담은 메뉴는 그대로 둔다 */
  private listen(on: boolean): void {
    if (this.s.read === on) return
    this.set({read: on})
    if (on) {
      if (!holding(this.s) && this.s.level !== 4 && this.s.menu) this.level(4)
      return this.reader.on()
    }
    this.reader.off()
    if (atHome(this.s)) this.set({level: this.s.base})
  }
  private device(e: BridgeEvent): void {
    switch (e.type) {
      case 'terminal.card': return this.payments.card(e.payload)
      case 'terminal.finished': return void this.payments.finished(e.payload)
      case 'printer.taken': return this.payments.taken(e.payload.orderId)
      case 'keypad.pressed': return this.reader.key(e.payload.key)
      case 'qr.scanned': return this.handoffs.scanned(e.payload.text)
      case 'voice.state': return this.talk.state(e.payload)
      case 'voice.partial': return this.talk.partial(e.payload)
      case 'voice.heard': return void this.talk.heard(e.payload)
    }
  }
  private sentParts = ''
  /** 화면이 바뀔 때마다 불빛, 읽는 창, 귀로 찾는 소리를 맞춘다 */
  private follow(): void {
    this.payments.follow()
    const {s} = this, idle = s.screen === 'idle'
    this.start.watch(idle && s.camera.level && s.cameraOn && !s.read && !s.offline)
    // 줄이 보이지 않는 화면에서는 듣지도 않는다
    if (s.busy || isCut(s) || ['card', 'cash', 'fail', 'done', 'late', 'void'].includes(s.screen)) this.talk.stop()
    // 이 불이 켜진 동안 꽂은 카드만 이 결제의 것으로 친다. 거절된 뒤에 다른 카드를 먼저 꽂는 손님도 받는다
    const waits = (takesCard(s) || (s.screen === 'fail' && !s.take && !s.offline)) && s.hardware.card
    const led = s.take === 'paper' ? ['PAPER', 'PULSE'] : s.take === 'card' || s.leftCard || (waits && !s.busy) ? ['CARD', 'PULSE'] : s.busy ? ['CARD', 'SOLID'] : idle && canPhone(s) && !s.offline ? [s.hardware.nfc ? 'NFC' : 'QR', 'SOLID'] : ['NONE', 'OFF']
    const sound = !s.read || s.busy ? null : s.take === 'paper' ? 'PAPER' : s.take === 'card' || s.leftCard || s.screen === 'card' ? 'CARD' : null
    const qr = this.hello?.qr === 'READY' ? s.hardware.qr && s.caps.handoff && this.reading && !s.offline : null
    const now = JSON.stringify([led, sound, qr])
    if (now === this.sentParts || !this.hello) return
    const was = this.sentParts ? (JSON.parse(this.sentParts) as [string[], string | null, boolean | null]) : null
    this.sentParts = now
    const quiet = () => {}
    if (led.join() !== was?.[0].join()) this.bridge.send('led.set', {target: led[0] as 'CARD', mode: led[1] as 'PULSE'}).catch(quiet)
    if (sound !== (was ? was[1] : null)) this.bridge.send('sound.play', {target: (sound ?? was?.[1] ?? 'CARD') as 'CARD', repeatMs: sound ? 2200 : 0}).catch(quiet)
    if (qr !== null && qr !== was?.[2]) this.bridge.send('qr.set', {on: qr}).catch(quiet)
    void this.handoffs.tick()
  }

  // ── 손님 한 명 ──

  /** 세션은 처음 누를 때 만든다. 화면은 기다리지 않고 넘어간다 */
  open(fulfillment?: 'DINE_IN' | 'TAKEOUT'): Promise<Session | null> {
    if (this.session) return Promise.resolve(this.session)
    return (this.opening ??= this.enter(this.visit, fulfillment).finally(() => (this.opening = null)))
  }
  private async enter(visit: number, fulfillment?: 'DINE_IN' | 'TAKEOUT'): Promise<Session | null> {
    try {
      const session = await this.api.startSession(fulfillment)
      if (visit === this.visit) this.allow(session.capabilities)
      if (visit === this.visit) await this.use(session.catalogVersion, session.layoutVersion)
      if (visit !== this.visit) {
        void this.api.endSession(session.sessionId, 'HOME').catch(() => {})
        return null
      }
      this.session = session
      this.set({timers: session.timers, cart: {...NO_CART, cartId: session.cartId, storeId: session.storeId, revision: session.cartRevision, fulfillment: fulfillment ?? null}})
      return session
    } catch (e) {
      if (visit !== this.visit) return null
      if (codeOf(e) === 'STORE_CLOSED') this.refused()
      else this.sorry(e)
      return null
    }
  }
  /** 담는 곳을 새로 받는다. 서버는 앞의 세션을 닫고, 거기 붙은 휴대폰 주문은 휴대폰으로 돌려보낸다 */
  async renew(): Promise<void> {
    this.session = null
    await this.open(this.s.cart.fulfillment ?? undefined)
  }
  /** 첫 화면에서 연 세션을 쓰지 않게 됐다 */
  dropSession(): void {
    if (this.session || this.opening) this.visit++
    if (this.session) void this.api.endSession(this.session.sessionId, 'HOME').catch(() => {})
    this.session = null
    this.set({cart: NO_CART})
  }
  /** 다음 손님을 위해 모두 지우고 첫 화면으로 */
  reset(reason: EndReason): void {
    const {session} = this, released = this.handoffs.current !== null
    this.visit++
    this.session = null
    this.handoffs.forget()
    this.staff.forget()
    this.talk.stop()
    clearTimeout(this.toastTimer)
    const left = this.payments.leave(reason === 'IDLE' ? 'TIMEOUT' : 'HOME')
    this.set(cleared(this.s))
    this.source = 'TOUCH'
    this.clock.restart()
    this.deps.cameraUse.allow(this.s.caps.camera)
    this.payments.leaveCard()
    void left.then(() => session && this.api.endSession(session.sessionId, reason)).catch(e => console.warn('끝내기', e)).then(() => this.refresh()).catch(() => {})
    if (released) void this.handoffs.tick()
  }
  /** 30분 넘게 쓰지 않아 서버가 세션을 닫았다 */
  expired(): void {
    this.reset('IDLE')
    this.set({dialog: {k: 'msg', title: '처음부터 다시 골라 주세요', text: '오랫동안 누르지 않아서 담은 메뉴가 지워졌어요.', no: '확인'}})
    this.say('처음부터 다시 골라 주세요.')
  }

  // ── 결제로 가기 ──

  /** 주문을 못 만들었다. 무엇이 달라졌는지 먼저 보이고, 손님이 다시 누르게 한다 */
  orderFailed(e: unknown): void {
    const code = codeOf(e), back: Screen = slow(this.s) ? 'more' : 'review', diffs: LineDiff[] = e instanceof ApiError ? e.body.diffs ?? [] : []
    if (code === 'PAYMENT_METHOD_UNAVAILABLE') {
      this.set({dialog: null})
      return this.sorry(e)
    }
    if (['QUOTE_CHANGED', 'SOLD_OUT', 'MENU_CHANGED', 'CART_CHANGED', 'EMPTY_CART'].includes(code)) {
      this.set({screen: back, dialog: null, order: null, changed: diffs, morePage: null})
      this.sorry(e)
      void this.cart.reload().then(async () => {
        if (code === 'QUOTE_CHANGED' || code === 'MENU_CHANGED') {
          const {catalogVersion} = await this.api.catalog().catch(() => this.menu.catalog)
          await this.use(catalogVersion, this.published!.layoutVersion).catch(() => {})
        }
        await this.reloadStock()
      })
      return
    }
    if (code === 'SESSION_EXPIRED' || code === 'NOT_FOUND') return this.expired()
    if (code === 'STORE_CLOSED') return this.refused()
    if (this.s.screen === 'card') this.set({screen: 'pay'})
    this.sorry(e)
  }
  /** 60초 동안 카드를 넣지 않았다. 앞의 대기를 거두고 결제 방법 화면이 새로 기다린다. 거둔 것을 바로 알 수 없어도 손님을 붙들지 않는다 */
  async cardTimeout(): Promise<void> {
    if (this.s.busy) return
    const {visit} = this, closed = await Promise.race([this.payments.close('TIMEOUT'), new Promise<true>(r => setTimeout(() => r(true), HOLD_MS))])
    if (!closed || visit !== this.visit || this.s.screen !== 'card') return
    this.set({screen: 'pay', dialog: null})
    this.clock.restart()
    this.flash({title: '카드를 넣지 않아서 앞 화면으로 왔어요'})
    this.say('카드를 넣지 않아서 앞 화면으로 왔어요.')
    void this.payments.open()
  }

  // ── 누르기 ──

  private go(screen: Screen, more: Partial<State> = {}): void {
    this.set({screen, toast: null, ...more})
  }
  /** 옵션 화면에서 빠진 묶음으로 옮겨 테두리를 친다 */
  look(groupId: string): void {
    const {draft} = this.s, item = draft && this.menu.item(draft.itemId)
    if (!draft || !item) return
    const need = this.menu.groups(item, draft.options), g = need.find(x => x.groupId === groupId)
    if (!g) return
    const n = need.filter(x => x.min).indexOf(g)
    this.set({look: {groupId, n: (this.s.look?.n ?? 0) + 1}, extras: n < 0 && this.s.level > 2, ...(slow(this.s) ? {question: n < 0 ? 99 : n} : {})})
    this.say(g.question ?? `${josa(g.easyName, '을', '를')} 골라 주세요`)
  }
  private draft(itemId: string, back: Screen): Draft {
    const item = this.menu.item(itemId)!
    return {itemId, options: this.s.level === 1 ? this.menu.defaults(item) : {}, quantity: 1, lineId: null, part: false, back}
  }
  /** 물어본 메뉴를 담겠다고 했다. 고를 것이 남았으면 고르는 화면으로 */
  private want({itemId, options, quantity}: Selection): void {
    const item = this.menu.item(itemId)
    if (!item) return
    if (this.s.screen === 'done') this.reset('DONE')
    const d = {...this.draft(itemId, 'menu'), quantity}
    d.options = {...d.options, ...options}
    const missing = this.menu.missing(this.s.sold, item, d.options)
    this.set({dialog: null, heard: ''})
    if (!missing.length && !slow(this.s)) return void this.cart.add([{itemId, options: this.menu.clean(item, d.options), quantity}], {spoken: true})
    const n = missing[0] ? this.menu.groups(item, d.options).filter(g => g.min).indexOf(missing[0]) : 99
    this.go('option', {draft: d, question: n, extras: false, look: null, category: Math.max(0, this.menu.categories.findIndex(c => c.itemIds.includes(itemId)))})
  }
  /** 첫 화면을 처음 눌렀다. 직접 고른 것이 없으면 방금 본 추천, 그것도 없으면 매장 설정으로 */
  private welcome(least: Level = 1): Partial<State> {
    if (this.s.screen !== 'idle' || this.s.read) return {}
    return {level: Math.max(least, this.start.take() ?? this.s.base) as Level}
  }

  /** 누른 것, 키패드, 말이 모두 이리로 온다 */
  act = (a: string, v?: string, source: Source = 'TOUCH'): void => {
    const {s} = this
    if (s.phase !== 'ready') return
    if (!FREE.has(a) && holding(s)) return s.busy ? undefined : this.say(holding(s))
    this.source = source
    this.clock.touched()
    if (s.point) this.set({point: null})
    this.actions[a]?.(v ?? '')
  }
  private readonly actions: Record<string, (v: string) => void> = {
    home: () => {
      const {s} = this, n = s.cart.itemCount
      if (s.screen === 'done' || s.screen === 'void') return this.reset('DONE')
      if (!n) return this.reset('HOME')
      this.set({dialog: {k: 'msg', title: '처음부터 다시 할까요?', text: `담은 메뉴 ${n}개가 모두 지워져요.`, no: '계속 주문하기', yes: '지우고 처음으로', onYes: {a: 'reset'}, soft: true}})
    },
    reset: () => this.reset(this.s.screen === 'done' || this.s.screen === 'void' ? 'DONE' : 'HOME'),
    start: v => {
      const fulfillment = v as 'DINE_IN' | 'TAKEOUT'
      this.set({...this.welcome(), cart: {...this.s.cart, fulfillment}})
      this.go(firstScreen(this.s))
      if (this.session) void this.fulfill(fulfillment)
      else void this.open(fulfillment)
    },
    startbig: () => {
      this.set(this.welcome(3))
      this.go('kinds')
      void this.open()
      this.askDine(null)
    },
    dine: v => {
      const d = this.s.dialog, then = d?.k === 'dine' ? d.then : null
      this.set({dialog: null})
      void this.fulfill(v as 'DINE_IN' | 'TAKEOUT').then(ok => ok && then && this.act(then, undefined, this.source))
    },
    flip: () => {
      const to = this.s.cart.fulfillment === 'TAKEOUT' ? 'DINE_IN' : 'TAKEOUT'
      void this.fulfill(to).then(ok => ok && this.say(`${to === 'TAKEOUT' ? '포장으로' : '먹고 가기로'} 바꿨어요.`))
    },
    cam: () => {
      const cameraOn = !this.s.cameraOn
      this.set({cameraOn})
      this.deps.cameraUse.allow(cameraOn && this.s.caps.camera)
    },
    so: v => {
      const i = this.menu.item(v)
      if (!i) return
      const name = josa(nameOf(this.s, i), '은', '는')
      this.flash({title: `${name} 오늘 다 팔렸어요`, text: '다른 메뉴를 골라 주세요'}, 3500)
      this.say(`${name} 오늘 다 팔렸어요.`)
    },
    kinds: () => this.go('kinds', {kindPage: 0, draft: null}),
    kp: v => this.set({kindPage: Math.max(0, this.s.kindPage + Number(v))}),
    mp: v => this.set({morePage: Number(v)}),
    cat: v => this.go('menu', {category: Number(v), itemAt: 0}),
    page: v => this.set({itemAt: Math.max(0, Number(v))}),
    ad: v => {
      const b = this.s.layout!.blocks.find(x => x.id === v)
      if (b?.type === 'banner') this.choose(b.itemId, b.options)
    },
    item: v => this.choose(v),
    opt: v => this.pick(v, false),
    ans: v => this.pick(v, true),
    moreopt: () => this.set({extras: !this.s.extras}),
    back: () => {
      const {s} = this
      if (s.extras) return this.set({extras: false})
      if (slow(s) && s.question > 0) return this.set({question: Math.min(s.question, this.needs()) - 1})
      this.go(s.draft?.lineId ? s.draft.back : 'menu', {draft: null, look: null})
    },
    restart: () => this.go('kinds', {draft: null, extras: false, look: null}),
    add: () => {
      const {draft: d} = this.s, item = d && this.menu.item(d.itemId)
      if (!d || !item) return
      const missing = this.menu.missing(this.s.sold, item, d.options)[0]
      if (missing) return this.look(missing.groupId)
      const options = this.menu.clean(item, d.options)
      if (this.adding) return
      this.adding = true
      const done = d.lineId ? this.cart.edit({...d, options, lineId: d.lineId}) : this.cart.add([{itemId: d.itemId, options, quantity: d.quantity}])
      void done.finally(() => (this.adding = false))
    },
    inc: v => this.step(v, 1),
    dec: v => this.step(v, -1),
    del: v => void this.cart.drop(v),
    clear: () => void this.cart.clear(),
    fix: v => this.fix(v),
    tfix: v => this.fix(v),
    fixone: v => this.edit(v, true),
    fixall: v => this.edit(v, false),
    refix: v => {
      const l = this.s.cart.lines.find(x => x.lineId === v), item = l && this.menu.item(l.itemId), hit = item && this.menu.gone(this.s.sold, item, l.options)[0]
      if (!l || !hit) return
      this.edit(v, false)
      this.look(hit[0].groupId)
    },
    tundo: () => void this.cart.undo(),
    tomenu: () => this.go(!slow(this.s) ? firstScreen(this.s) : this.s.cart.lines.length ? 'more' : 'kinds'),
    more: () => this.go('more'),
    review: () => this.go(slow(this.s) ? 'more' : 'review', {dialog: null}),
    pay: () => void this.pay('pay'),
    card: () => void this.pay('card'),
    tocard: () => {
      this.set({dialog: null})
      void this.pay('card')
    },
    cash: () => {
      if (!this.s.cart.lines.length) return this.go(slow(this.s) ? 'more' : 'review')
      const show = () => {
        this.set({dialog: {k: 'cash'}})
        this.say(`현금은 직원이 받아요. ${won(this.s.order?.totalWon ?? this.s.cart.totalWon)}을 준비하고 여기서 기다려 주세요.`)
      }
      if (this.s.screen === 'pay') return show()
      void this.pay('pay').then(ok => ok && show())
    },
    cashcall: () => void this.payments.cash(),
    cashno: () => {
      if (this.s.screen !== 'cash') return
      void this.payments.dropCash().then(ok => {
        if (!ok) return
        this.set({cash: false, screen: 'pay', ...(this.staff.called ? {} : {help: null})})
        void this.pay(this.s.hardware.card ? 'card' : 'pay')
      })
    },
    num: () => this.say(`번호는 ${this.s.order?.ticket?.number ?? ''}번이에요.`),
    bring: () => {
      if (this.s.brought) return
      this.set({brought: true})
      void this.staff.call({kind: 'BRING'}).then(ok => {
        if (ok) return this.say('직원에게 알렸어요. 음식이 나오면 가져다 드릴게요.')
        this.set({brought: false})
        this.unreachable()
      })
    },
    low: () => this.set({low: !this.s.low, itemAt: 0, kindPage: 0, morePage: null}),
    hc: () => this.set({contrast: !this.s.contrast}),
    levels: () => this.set({dialog: {k: 'levels'}}),
    level: v => this.level(Number(v) as Level),
    mic: () => {
      if (this.s.screen === 'idle') this.set(this.welcome())
      void this.talk.start()
    },
    micoff: () => {
      this.talk.stop()
      this.say('그만 들을게요.')
    },
    askans: v => void this.talk.answer({optionId: v}),
    askno: () => void this.talk.answer({accepted: false}),
    altyes: () => void this.talk.answer({accepted: true}),
    altno: () => void this.talk.answer({accepted: false}),
    infoadd: () => {
      const d = this.s.dialog
      if (d?.k === 'info' && d.add) this.want(d.add)
    },
    infopick: v => this.want({itemId: v, options: {}, quantity: 1}),
    staff: v => this.callStaff(v),
    uncall: () => {
      const d = this.s.dialog
      this.set({dialog: (d?.k === 'msg' && d.back) || null})
      void this.staff.cancel()
      this.flash({title: '직원 부르기를 취소했어요'}, 3000)
      this.say('직원 부르기를 취소했어요.')
    },
    nfc: () => {
      const {hardware: {nfc, qr}, camera} = this.s
      // 카메라를 안 쓰기로 했어도, QR코드를 대겠다고 누르면 다시 켠다
      if (camera.qr && !nfc && !this.s.cameraOn) {
        this.set({cameraOn: true})
        this.deps.cameraUse.allow(true)
      }
      const what = nfc && qr ? '휴대폰이나 앱의\nQR코드를 대 주세요' : nfc ? '휴대폰을 대 주세요' : '앱의 QR코드를 대 주세요', where = camera.qr && !nfc ? '화면 위쪽 카메라에' : '화면 왼쪽 아래에'
      this.set({dialog: {k: 'msg', title: `${where}\n${what}`, text: '앱에서 고른 메뉴가 여기로 넘어와요. 결제는 그다음에 해요.', no: '닫기', tap: true}})
    },
    close: () => {
      const d = this.s.dialog
      this.set({dialog: (d && 'back' in d && d.back) || null, heard: ''})
      if (d?.k === 'cash') void this.payments.open()
      if (d?.k === 'info' && !d.back) this.talk.next()
      if (d?.k === 'msg' && d.about !== 'card' && this.s.leftCard && atHome(this.s)) this.payments.askPull()
    },
  }
  private adding = false

  private needs(): number {
    const {draft} = this.s, item = draft && this.menu.item(draft.itemId)
    return item && draft ? this.menu.groups(item, draft.options).filter(g => g.min).length : 0
  }
  private choose(itemId: string, options: Selection['options'] = {}): void {
    const {s} = this, item = this.menu.item(itemId)
    if (!item) return
    if (this.menu.soldOut(s.sold, item)) return this.act('so', itemId, this.source)
    if (!this.menu.has(item) && !slow(s)) return void this.cart.add([{itemId, options: {}, quantity: 1}])
    const d = this.draft(itemId, s.screen)
    this.go('option', {draft: {...d, options: {...d.options, ...options}}, question: 0, extras: false, look: null})
  }
  private pick(v: string, next: boolean): void {
    const {s} = this, [groupId = '', optionId = ''] = v.split(':'), d = s.draft, item = d && this.menu.item(d.itemId), g = item && this.menu.groups(item, d.options).find(x => x.groupId === groupId)
    if (!d || !item || !g) return
    const now = d.options[groupId] ?? [], on = now.includes(optionId)
    const ids = g.max > 1 ? (on ? now.filter(x => x !== optionId) : now.length < g.max ? [...now, optionId] : now) : on && !g.min && !g.defaultOptionId ? [] : [optionId]
    const {[groupId]: _, ...rest} = d.options
    this.set({draft: {...d, options: ids.length ? {...rest, [groupId]: ids} : rest}, look: null, ...(next ? {question: s.question + 1} : {})})
  }
  private step(v: string, by: 1 | -1): void {
    const {draft: d, cart} = this.s
    if (v === 'draft') {
      const max = d ? this.menu.item(d.itemId)?.maxQuantity ?? 20 : 0
      if (d) this.set({draft: {...d, quantity: Math.max(1, Math.min(max, d.quantity + by))}})
      return
    }
    const l = cart.lines.find(x => x.lineId === v)
    if (l && l.quantity + by < 1) return void this.cart.drop(v)
    this.cart.step(v, by)
  }
  /** 같은 메뉴가 여러 개면 하나만 바꿀지 먼저 묻는다 */
  private fix(lineId: string): void {
    const l = this.s.cart.lines.find(x => x.lineId === lineId)
    if (!l) return
    if (l.quantity > 1) this.set({toast: null, dialog: {k: 'howmany', lineId}})
    else this.edit(lineId, false)
  }
  private edit(lineId: string, part: boolean): void {
    const {s} = this, l = s.cart.lines.find(x => x.lineId === lineId)
    if (!l || !this.menu.item(l.itemId)) return
    const back = ['pay', 'card'].includes(s.screen) ? 'review' : s.screen
    this.go('option', {dialog: null, draft: {itemId: l.itemId, options: l.options, quantity: part ? 1 : l.quantity, lineId, part, back}, question: 0, extras: false, look: null})
  }
  private async fulfill(fulfillment: 'DINE_IN' | 'TAKEOUT'): Promise<boolean> {
    if (this.s.cart.fulfillment === fulfillment && this.session) return true
    return !!(await this.cart.send(() => ({op: 'SET_FULFILLMENT', fulfillment})))
  }
  private askDine(then: 'pay' | 'card' | null): void {
    this.set({dialog: {k: 'dine', then}})
    this.say('어디서 드세요? 먹고 가기, 포장하기 중에 골라 주세요.')
  }
  /** 품절된 선택이 남았으면 그것부터, 먹고 갈지 안 정했으면 그것부터 묻는다 */
  private async pay(to: 'pay' | 'card'): Promise<boolean> {
    const {s, visit} = this
    if (!s.cart.lines.length) return this.go(slow(s) ? 'more' : 'review'), false
    if ((await this.cart.again()) || visit !== this.visit) return false
    if (!this.s.cart.fulfillment) return this.askDine(to), false
    const card = to === 'card' && this.s.hardware.card
    this.go(card ? 'card' : 'pay', {take: null, dialog: null, cash: false})
    this.clock.restart()
    if (card) this.say('화면 아래에 카드를 꽂아 주세요.')
    void this.payments.open()
    return true
  }
  /** 한 번 부르면 직원이 끝낼 때까지 같은 요청이다. 물어보던 창은 닫지 않고 돌아온다 */
  private callStaff(said: string): void {
    const {s} = this, d = s.dialog, asked = said || (d?.k === 'info' && d.staff ? d.asked : d?.k === 'ask' || d?.k === 'alt' ? s.heard : '')
    const title = s.help === 'new' ? '이미 직원을 불렀어요' : s.help === 'coming' ? '직원이 가고 있어요' : '직원을 불렀어요'
    const back = d?.k === 'msg' && d.help ? d.back ?? null : d?.k === 'cash' ? d : asking(d), already = !!s.help
    this.set({
      help: s.help ?? 'new', toast: null,
      dialog: {k: 'msg', help: s.screen !== 'cash', title, text: `금방 도와드릴게요.${s.cart.itemCount && s.screen !== 'done' ? ' 담은 메뉴는 그대로 있어요.' : ''}`, no: '확인', back},
    })
    this.say(`${title}. 금방 도와드릴게요.`)
    if (already && !asked) return
    const {visit} = this
    void this.staff.call({kind: 'HELP', ...(asked ? {asked} : {})}).then(ok => {
      if (ok || visit !== this.visit) return
      this.set({help: s.help, dialog: back})
      this.unreachable()
    })
  }
  private unreachable(): void {
    this.flash({title: '직원에게 알리지 못했어요', text: '계산대로 와 주세요'}, 7000)
    this.say('직원에게 알리지 못했어요. 계산대로 와 주세요.')
  }
  /** 글자 크기를 바꾼다. 화면도 짝을 맞춰 옮기고 담은 메뉴와 고르던 것은 그대로 둔다 */
  private level(n: Level): void {
    const {s} = this
    if (n === s.level) return this.set({dialog: null})
    const d = s.draft, item = d && this.menu.item(d.itemId)
    let {screen} = s
    if (screen === 'review' && n === 4) screen = 'more'
    else if (screen === 'more' && n < 4) screen = 'review'
    else if (screen === 'kinds' && n < 3) screen = 'menu'
    else if (screen === 'menu' && n > 2) screen = 'kinds'
    this.set({
      level: n, screen, dialog: null, itemAt: 0, kindPage: 0, question: 0, extras: false, look: null,
      ...(d && item ? {draft: {...d, options: n === 1 ? {...this.menu.defaults(item), ...d.options} : d.options, back: d.lineId ? (n === 4 ? 'more' : 'review') : d.back}} : {}),
    })
  }
}
