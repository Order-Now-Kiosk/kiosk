import {ApiError, codeOf, newKey, type ServerEvent} from '../api'
import type {ConnectRef, Handoff} from '../api/schema'
import type {Kiosk} from './kiosk'
import {holding, type State} from './state'

type Data<T extends ServerEvent['type']> = Extract<ServerEvent, {type: T}>['data']
const REF_MS = 50_000
const QR = /^ON1\/([a-z0-9-]+)\/([A-Za-z0-9_-]{22})$/

const SORRY = {
  busy: ['지금 고르던 주문이 있어요', '다 마치거나 ‘처음으로’를 누른 뒤 다시 대 주세요.'],
  store: ['다른 매장에서 고른 메뉴예요', '앱에서 매장을 확인해 주세요.'],
  notOurs: ['주문 앱의 QR코드를 대 주세요', '앱에서 ‘매장에서 카드로 낼게요’를 누르면 나와요.'],
  old: ['시간이 지났어요', '휴대폰을 다시 대 주세요.'],
} as const

/** 담은 메뉴, 고르던 옵션, 대답을 기다리는 창이 있으면 다른 손님이 쓰고 있는 것이다 */
const using = ({s, cart}: Kiosk) =>
  !!holding(s) || cart.waiting > 0 || (!['done', 'void'].includes(s.screen) && (s.cart.lines.length > 0 || !!s.draft || !!s.order || ['ask', 'alt', 'which', 'info'].includes(s.dialog?.k ?? '')))

/** 휴대폰에서 고른 메뉴 받기. NFC 는 서버가, QR코드는 키오스크의 읽는 창이 알려 준다 */
export class Handoffs {
  /** 지금 화면의 주문이 휴대폰에서 넘어온 것이면 그 번호 */
  current: string | null = null
  /** 그 주문을 받은 QR코드. 휴대폰을 계속 대고 있으면 또 읽힌다 */
  private from: string | null = null
  private ref: ConnectRef | null = null
  private refAt = 0
  private asking = false
  private taking: object | null = null
  /** 답을 못 들은 받기. 다시 이어지면 같은 열쇠로 한 번 더 묻는다 */
  private unsure: (() => void) | null = null
  private readonly k: Kiosk
  constructor(k: Kiosk) {
    this.k = k
  }

  // ── NFC 태그의 주소 ──

  /** 태그에 싣는 주소는 50초마다, 그리고 한 번 쓰면 바꾼다. 받을 수 없는 동안에는 비운다 */
  async tick(): Promise<void> {
    const {k} = this, on = k.s.phase === 'ready' && k.s.hardware.nfc && k.s.caps.handoff && !k.s.offline && k.reading
    if (!on) {
      if (this.ref && k.s.hardware.nfc) void k.bridge.send('nfc.set', {url: null}).catch(() => {})
      this.ref = null
      return
    }
    if (this.asking || (this.ref && Date.now() - this.refAt < REF_MS)) return
    this.asking = true
    try {
      const ref = await k.api.connectRef()
      this.ref = ref
      this.refAt = Date.now()
      await k.bridge.send('nfc.set', {url: ref.url})
    } catch (e) {
      console.warn('휴대폰 대는 곳', e)
      this.refAt = Date.now() - REF_MS + 5000
    } finally {
      this.asking = false
    }
  }
  private used(): void {
    this.refAt = 0
    void this.tick()
  }

  // ── 받기 ──

  pending({handoffId, connectRef}: Data<'handoff.pending'>): void {
    const {k} = this
    this.used()
    if (this.current === handoffId) return
    // 까닭은 앱이 말한다. 고르고 있는 손님의 화면은 건드리지 않는다
    if (using(k) || this.taking || k.s.closed) return void k.api.declineHandoff(handoffId).catch(() => {})
    const key = newKey('hof')
    void this.take(sessionId => k.api.claimHandoff(handoffId, sessionId, connectRef, key))
  }
  /** 읽은 QR코드. 우리 것이 아니면 내용을 열지도 기록하지도 않는다 */
  scanned(text: string): void {
    const {k} = this, m = QR.exec(text)
    if (!k.s.caps.handoff || k.s.offline || k.s.closed || this.taking || text === this.from) return
    if (!m) return this.sorry('notOurs')
    if (m[1] !== k.menu.catalog.storeId) return this.sorry('store')
    if (using(k)) return this.sorry('busy')
    const key = newKey('hof')
    void this.take(sessionId => k.api.claimCode(sessionId, m[2]!, key), text)
  }
  /** 고르던 창은 닫지 않고 알림으로 말한다. 휴대폰을 대라는 창이나 앞의 까닭은 새 까닭으로 바꾼다 */
  private sorry(why: keyof typeof SORRY): void {
    const {k} = this, [title, text] = SORRY[why]
    if (k.s.busy || k.s.screen === 'card') return
    if (k.s.dialog && !(k.s.dialog.k === 'msg' && k.s.dialog.tap)) k.flash({title, text})
    else k.set({dialog: {k: 'msg', title, text, no: '확인', tap: true}, toast: null})
    k.say(`${title}. ${text}`)
  }
  private async take(claim: (sessionId: string) => Promise<Handoff>, from: string | null = null): Promise<void> {
    const {k} = this, me = (this.taking = {})
    if (k.s.screen === 'done' || k.s.screen === 'void') k.reset('DONE')
    this.taking = me
    this.unsure = null
    const {visit} = k, here = () => visit === k.visit
    try {
      const h = await k.cart.alone(async () => {
        const session = await k.open()
        if (!session || !here()) return null
        const h = await claim(session.sessionId)
        if (here() && !using(k)) {
          this.show(h)
          this.from = from
          return h
        }
        // 답을 기다리는 사이에 다른 것을 고르기 시작했거나 손님이 바뀌었다. 휴대폰으로 돌려보낸다
        await k.api.releaseHandoff(h.handoffId).catch(e => console.warn('돌려보내기', e))
        if (here()) await k.renew()
        if (here()) this.sorry('busy')
        return null
      })
      if (h) await this.received()
    } catch (e) {
      if (!here()) return
      if (!(e instanceof ApiError)) {
        // 넘어왔는지 모른다. 됐다고 하지 않고, 이어지면 다시 묻는다
        this.unsure = () => using(k) || void this.take(claim, from)
        k.sorry(e)
        return
      }
      const code = codeOf(e)
      if (code === 'DEVICE_BUSY') this.sorry('busy')
      else if (code === 'DEVICE_MISMATCH') this.sorry('store')
      else if (code === 'HANDOFF_EXPIRED') this.sorry('old')
      else if (code === 'INVALID_REQUEST') this.sorry('notOurs')
      else k.sorry(e)
      if (k.s.screen === 'idle') k.dropSession()
    } finally {
      if (this.taking === me) this.taking = null
    }
  }
  private show(h: Handoff): void {
    const {k} = this, {level, read} = k.s, big = h.textLevel && h.textLevel > level && !read ? (h.textLevel as State['level']) : level
    this.current = h.handoffId
    k.source = 'TOUCH'
    k.set({
      cart: h.cart, phone: true, level: big, screen: 'card', draft: null, dialog: null, toast: null, undo: null, point: null, changed: [], order: null, look: null, extras: false,
    })
    k.clock.restart()
  }
  private async received(): Promise<void> {
    const {k} = this
    if (await k.cart.again()) return
    if (!k.s.cart.fulfillment) return k.set({screen: 'pay', dialog: {k: 'dine', then: 'card'}})
    k.say('휴대폰 주문을 받았어요. 아직 결제 전이에요. 카드를 꽂아 주세요.')
    if (!k.s.hardware.card) k.set({screen: 'pay'})
    await k.payments.open()
  }
  back(): void {
    const again = this.unsure
    this.unsure = null
    again?.()
  }
  /** 넘어왔는지 모르는 채로 손님이 다른 것을 담는다. 담는 곳을 새로 받아서, 넘어온 것이 있으면 휴대폰으로 돌아가게 한다 */
  async giveUp(): Promise<void> {
    if (!this.unsure) return
    this.unsure = null
    await this.k.renew()
  }
  /** 손님이 바뀌었다 */
  forget(): void {
    this.current = this.from = this.taking = this.unsure = null
  }

  // ── 휴대폰으로 되가져가기 ──

  /** 앱에서 ‘휴대폰에서 메뉴 고치기’를 눌렀다. 카드를 이미 읽었으면 그대로 결제한다 */
  async release({handoffId}: Data<'handoff.release_requested'>): Promise<void> {
    const {k} = this
    if (this.current !== handoffId || !(await k.payments.close('HANDOFF_RELEASED'))) return
    if (this.current === handoffId) this.gone()
  }
  changed({handoffId, status}: Data<'handoff.changed'>): void {
    if (this.current === handoffId && ['RELEASED', 'CANCELLED', 'EXPIRED'].includes(status) && !holding(this.k.s) && !['done', 'void'].includes(this.k.s.screen)) this.gone()
  }
  private gone(): void {
    this.k.reset('HOME')
    this.k.flash({title: '메뉴를 휴대폰으로 돌려보냈어요'})
  }
}
