import {voiceLine} from '../../contracts/order-now.tokens.json'
import hints from '../../contracts/voice-hints.json' with {type: 'json'}
import {plain} from '../../contracts/voice.mjs'
import {codeOf} from '../api'
import type {HealthAnswer, VoiceContext, VoiceOps, VoiceResult, VoiceThen} from '../api/schema'
import type {BridgeEvents} from '../bridge/messages'
import type {Kiosk} from '../state/kiosk'
import {priceText} from '../screens/Grid'
import {asking, canTalk, type Screen} from '../state/state'
import {won} from '../state/words'

const SILENCE_MS = 800
const MOST_MS = 15_000
/** 말이 끝나고 이만큼 지나면 기다리지 않는다. 늦게 온 답은 버린다 */
const ANSWER_MS = 4000
/** 앞의 말을 푸느라 이보다 오래 기다린 말은 하지 않는다. 한참 뒤에 엉뚱하게 담기지 않게 한다 */
const LATE_MS = 10_000
/** 알리는 창을 닫는 말. “아니요”처럼 그만두는 말(voice-hints.json)로도 닫는다 */
const SEEN = ['알겠어요', '알겠습니다', '알았어요', '그대로 둘게요', '닫아 주세요']
const THANKS = /^(?:네|예|응|아|어|음|아이고)*(?:고맙|고마워|감사)(?:습니다|합니다|해요|요)?$/
/** 직원을 부른 창에서 부르지 말라는 말 */
const NO_STAFF = /(?:직원|사람|부르|안).{0,6}(?:괜찮|됐|필요없|말|안불러|부르지)|^(?:아니에요|아니예요|아니요?|아뇨|아)*(?:이제)?(?:됐어요?|됐습니다|괜찮아요?|괜찮습니다|취소요?|취소해(?:줘요?|주세요))$/
/** 이만큼 아무 말이 없으면 그만 듣는다 */
const QUIET_MS = 30_000
const SCREEN: Partial<Record<Screen, VoiceContext['screen']>> = {idle: 'IDLE', kinds: 'KINDS', menu: 'MENU', option: 'OPTION', more: 'MORE', review: 'REVIEW', pay: 'PAY', fail: 'PAY', cash: 'CASH', done: 'DONE'}
type Heard = Pick<BridgeEvents['voice.heard'], 'utteranceId' | 'text' | 'similar'>

/** 말로 주문. 받아쓰기는 기기가, 무엇을 할지는 서버가 정한다. 여기서는 말뜻을 짐작하지 않는다 */
export class Talk {
  on = false
  models: HealthAnswer['voice'] | null = null
  private working = false
  /** 말한 차례대로 하나씩 푼다. 그만 들으면 turn 이 바뀌어, 줄 서 있던 말은 하지 않는다 */
  private line: Promise<void> = Promise.resolve()
  private turn = 0
  private readonly done = new Set<string>()
  /** 함께 말한 나머지. 앞의 일이 끝난 뒤 차례로 보인다 */
  private rest: VoiceThen = []
  private quiet: ReturnType<typeof setTimeout> | undefined
  private fade: ReturnType<typeof setTimeout> | undefined
  private readonly k: Kiosk
  constructor(k: Kiosk) {
    this.k = k
  }
  async start(): Promise<void> {
    const {k} = this
    if (!canTalk(k.s)) return
    if (this.on) return
    this.on = true
    k.set({heard: '', live: '', hearing: 'LISTENING', toast: null, point: null})
    k.say('듣고 있어요. 드시고 싶은 걸 말씀해 주세요.')
    this.awake()
    void k.open()
    try {
      await k.bridge.send('voice.start', {silenceMs: SILENCE_MS, maxMs: MOST_MS})
    } catch {
      this.stop()
      k.flash({title: '지금은 말로 주문할 수 없어요', text: '화면에서 골라 주세요'})
    }
  }
  stop(): void {
    clearTimeout(this.quiet)
    clearTimeout(this.fade)
    this.turn++
    this.rest = []
    if (!this.on) return
    this.on = false
    const {k} = this
    void k.bridge.send('voice.stop', {}).catch(() => {})
    k.set({hearing: 'OFF', heard: '', live: ''})
    if (k.s.screen === 'idle') k.dropSession()
  }
  private awake(): void {
    clearTimeout(this.quiet)
    this.quiet = setTimeout(() => this.stop(), QUIET_MS)
  }
  state({state}: BridgeEvents['voice.state']): void {
    // 첫 화면에는 시간을 재는 것이 없다. 지나가는 사람의 말로 계속 켜져 있지 않게 한다
    if (state === 'HEARING' && this.k.s.screen !== 'idle') {
      this.awake()
      if (this.on) this.k.clock.heard()
    }
    if (!this.on || this.working) return
    // 새로 말하기 시작했거나, 사람 말이 아니어서 아무것도 오지 않고 끝났으면 보이던 글을 지운다
    this.k.set({hearing: state, ...(state === 'HEARING' || (state === 'LISTENING' && this.k.s.hearing !== 'LISTENING') ? {live: ''} : {})})
  }
  /** 말하는 동안 받아 적은 글. 보여 주기만 한다 */
  partial({text}: BridgeEvents['voice.partial']): void {
    if (!this.on || this.working) return
    clearTimeout(this.fade)
    this.k.set({live: text})
  }
  /** 들은 글을 잠깐 두었다가 지운다 */
  private show(text: string): void {
    clearTimeout(this.fade)
    this.k.set({live: text})
    if (text) this.fade = setTimeout(() => this.k.set({live: ''}), voiceLine.heardMs)
  }

  heard(said: Heard): Promise<void> {
    const {k, turn} = this, {visit} = k, at = Date.now()
    if (!this.on || this.done.has(said.utteranceId)) return Promise.resolve()
    this.done.add(said.utteranceId)
    if (!said.text) return Promise.resolve()
    const fresh = () => visit === k.visit && turn === this.turn
    return this.line = this.line.then(() => (fresh() && Date.now() - at < LATE_MS ? this.take(said, fresh) : undefined)).catch(() => {})
  }
  private async take({utteranceId, text, similar}: Heard, fresh: () => boolean): Promise<void> {
    const {k} = this
    if (!text) return
    const act = this.seen(text)
    if (act) {
      k.act(act, undefined, 'VOICE')
      return this.show(text)
    }
    this.working = true
    clearTimeout(this.fade)
    k.set({live: text, hearing: 'WRITING'})
    try {
      const r = await this.within(this.resolve({utteranceId, text, similar}))
      // 그 사이에 손님이 직접 바꿨으면 따르지 않는다
      if (fresh() && r.expectedRevision === k.s.cart.revision) {
        if (r.next === 'RETRY') k.say(r.speak)
        else {
          this.awake()
          k.clock.touched()
          k.set({toast: null, point: null})
          await this.follow(r)
        }
      }
    } catch (e) {
      if (fresh()) this.failed(e)
    } finally {
      if (fresh() && this.on && this.k.s.live === text) this.show(text)
      this.working = false
      if (this.on) k.set({hearing: 'LISTENING'})
    }
  }
  /** 창의 ‘알겠어요’, ‘네’, ‘부르기 취소’를 말로 누른 것인가 */
  private seen(text: string): 'close' | 'uncall' | null {
    const d = this.k.s.dialog, {yes, no} = hints.short, is = (words: string[]) => words.some(w => plain(w) === plain(text)), thanks = THANKS.test(plain(text))
    if (d?.k === 'msg' && d.help) return NO_STAFF.test(plain(text)) ? 'uncall' : is([...SEEN, ...yes]) || thanks ? 'close' : null
    if (d?.k === 'msg') return d.time && is(yes) ? 'close' : null
    // 담거나 직원을 부르겠느냐는 단추가 함께 있으면 “네”가 무엇에 한 대답인지 알 수 없다
    return d?.k === 'info' && (is([...SEEN, ...no]) || thanks || (!d.staff && !d.add && !d.items.length && !d.lines.length && is(yes))) ? 'close' : null
  }
  private within<T>(job: Promise<T>): Promise<T> {
    return Promise.race([job, new Promise<never>((_, no) => setTimeout(() => no(new Error('VOICE_TIMEOUT')), ANSWER_MS))])
  }
  private async resolve({utteranceId, text, similar}: Heard): Promise<VoiceResult> {
    const {k, models} = this, session = await k.open()
    if (!session) throw new Error('세션 없음')
    const {s} = k, {draft} = s, device = models?.nlu === 'DEVICE', told = s.dialog?.k === 'info' ? s.dialog.question : null
    // 값을 알려 주는 창이나 직원을 부른 창이 위에 떠 있어도, 아래에서 묻던 것에 답할 수 있다
    const d = asking(s.dialog), other = told ?? (d?.k === 'which' ? d.q.questionId : null)
    // 해석기가 아는 물음은 선택지를 묻는 것과 권하는 것뿐이다. 알림과 ‘어떤 메뉴로 드릴까요?’에 하는 말은 서버가 앞의 말을 기억해 먼저 푼다
    const asked = d?.k === 'ask' ? {questionId: d.q.questionId, groupId: d.q.groupId, optionIds: d.q.options.map(o => o.optionId)} : d?.k === 'alt' ? {questionId: d.q.questionId, groupId: null, optionIds: []} : null
    const about = {
      screen: SCREEN[s.screen] ?? 'MENU',
      focus: draft && !draft.lineId ? {itemId: draft.itemId, options: draft.options} : null,
      pending: other ? {questionId: other, groupId: null, optionIds: []} : asked,
      // 담은 메뉴를 고치는 화면이면 “큰 컵으로 바꿔 주세요”는 그 줄을 두고 한 말이다
      lastChange: draft?.lineId && s.cart.lastChange ? {...s.cart.lastChange, lineId: draft.lineId, addedQuantity: 0} : s.cart.lastChange,
    }
    const ops = device ? ((await k.bridge.send('voice.interpret', {utteranceId, text: text!, context: {...about, pending: asked, cart: s.cart}})).ops as VoiceOps) : null
    return k.api.resolveVoice({
      sessionId: session.sessionId, cartId: s.cart.cartId, expectedRevision: s.cart.revision, utteranceId, catalogVersion: k.menu.catalog.catalogVersion,
      ...about, text: text!, similar: similar ?? null, ops, stt: models?.stt ?? null, nlu: device ? (models.modelVersion ?? 'DEVICE') : null,
    })
  }
  /** 답이 안 왔다. 못 알아들은 것과 같이 화면은 그대로 두고, 화면을 못 보는 손님에게만 말한다(say) */
  private failed(e: unknown): void {
    const {k} = this
    if (codeOf(e) !== 'VOICE_UNAVAILABLE') return k.say('잘 못 들었어요. 다시 말씀해 주세요.')
    this.stop()
    k.set({hardware: {...k.s.hardware, voice: false}})
    k.sorry(e)
  }

  /** 되물은 것에 눌러서 답했다. 말로 답한 것과 같은 결과가 나온다 */
  async answer(body: {optionId?: string; accepted?: boolean}): Promise<void> {
    const {k} = this, d = k.s.dialog, {visit} = k, question = !d ? null : 'q' in d ? d.q.questionId : d.k === 'info' ? d.question : null
    if (this.working || !question) return
    this.working = true
    try {
      const r = await k.api.answerVoice(question, body)
      if (visit === k.visit) await this.follow(r)
    } catch (e) {
      if (visit !== k.visit) return
      this.rest = []
      k.set({dialog: null, heard: ''})
      k.sorry(e)
    } finally {
      this.working = false
    }
  }
  /** 창을 닫았다. 함께 말한 것이 남았으면 이어서 보인다 */
  next(): void {
    const t = this.rest.shift()
    if (t?.next === 'RETRY') return this.next()
    if (t) this.side(t, '')
  }

  private async follow(r: VoiceResult): Promise<void> {
    const {k} = this
    k.source = 'VOICE'
    if ('then' in r && r.then) this.rest = [...r.then]
    // 묻던 메뉴를 그만뒀으면 남은 것도 서버가 정한다. 담은 것이 없으면 결제는 빠진다
    else if (r.next === 'TELL' && r.topic === 'KEPT') this.rest = []
    switch (r.next) {
      case 'ADD':
        if (await k.cart.add(r.lines.map(l => l.selection), {actionId: r.actionId, spoken: true})) this.next()
        else this.rest = []
        return
      case 'CHANGE':
        if (await k.cart.change(r.commands, r.label, r.actionId)) {
          k.say(r.speak)
          this.next()
        } else this.rest = []
        return
      case 'UNDO':
        return void (await k.cart.undo(r.undoOf, r.actionId))
      case 'ASK':
      case 'OFFER':
        k.set({dialog: r.next === 'ASK' ? {k: 'ask', q: r} : {k: 'alt', q: r}, heard: r.heardText, toast: null})
        return k.say(r.speak)
      case 'TELL': {
        const {questionId, items} = r
        if (r.topic !== 'WHICH_ITEM' || !questionId || !items?.length) return this.side(r, r.heardText)
        k.set({dialog: {k: 'which', q: {...r, questionId, items}}, heard: r.heardText, toast: null})
        return k.say(r.speak)
      }
      default:
        return this.side(r, r.heardText)
    }
  }
  private askAgain(d: NonNullable<ReturnType<typeof asking>>): void {
    this.k.set({dialog: d})
    this.k.say(d.q.speak)
  }
  /** 담은 메뉴를 바꾸지 않는 것들 */
  private side(r: VoiceThen[number] | Extract<VoiceResult, {next: 'TELL' | 'POINT' | 'OPEN_PAYMENT' | 'STAFF' | 'RETRY'}>, heard: string): void {
    const {k} = this, ask = asking(k.s.dialog), topic = 'topic' in r ? r.topic : null
    switch (r.next) {
      case 'TELL':
      case 'RETRY': {
        // 고르던 메뉴가 있는데 “메뉴를 골라 주세요”라고 하면 헷갈린다. 묻던 것을 다시 묻는다
        if (topic === 'EMPTY_CART' && ask) return this.askAgain(ask)
        // 그만두겠다는 말은 창을 닫는 것으로, 모르는 말은 아래 한 줄로 답한다. 새 창을 띄우지 않는다
        if (topic === 'KEPT') k.set({dialog: null, heard: ''})
        if (topic === 'KEPT' || topic === 'OTHER') {
          this.show(topic === 'KEPT' ? r.title ?? r.speak : r.speak)
          break
        }
        const tell = r.next === 'TELL' && 'utteranceId' in r ? r : null
        k.set({heard, toast: null, dialog: {
          k: 'info', title: r.title ?? r.speak, text: r.text ?? '', items: tell?.items ?? [], add: tell?.addable ?? null,
          staff: 'staffSuggested' in r && !!r.staffSuggested, asked: heard, back: ask,
          question: tell?.questionId ?? null, lines: tell?.lineIds ?? [],
        }})
        break
      }
      // 묻던 것이 남았으면 그 창을 둔 채 다시 묻는다. 고르던 메뉴를 잃지 않게 한다
      case 'POINT':
        if (ask) return this.askAgain(ask)
        k.set({dialog: null, heard: '', point: r.target === 'PAY_BUTTON' ? '여기를 누르세요' : null})
        if (r.target !== 'PAY_BUTTON') k.flash({title: r.speak})
        break
      case 'OPEN_PAYMENT':
        if (ask) return this.askAgain(ask)
        k.set({dialog: null, heard: ''})
        return k.act({REVIEW: 'review', PAY: 'pay', CARD: 'card', CASH: 'cash'}[r.screen ?? 'PAY'], undefined, 'VOICE')
      case 'STAFF':
        return k.act('staff', 'askedText' in r ? r.askedText : undefined, 'VOICE')
    }
    // 묻던 것이 아래에 있으면 메뉴를 눌러 고를 수 없어 읽어 주지 않는다. 이름과 값을 여기서 말한다
    const shown = ask && r.next === 'TELL' && 'items' in r && r.items && r.items.length > 1 ? r.items.flatMap(id => k.menu.item(id) ?? []).filter(i => !r.speak.includes(won(i.priceWon))) : []
    k.say([r.speak, ...shown.map(i => `${i.easyName} ${priceText(i.priceWon, k.menu.varies(i), 4)}.`)].join(' '))
    // 묻던 것을 그만뒀다. 메뉴와 함께 물어본 것이 있었으면 지금 답한다
    if (topic === 'KEPT') this.next()
  }
}
