// 모의 기기 프로그램. 화면 안의 모의 기기(local.ts)와 Node 프로그램(bridge/mock.mjs)이 이 파일을 함께 쓴다.
// Node 가 그대로 읽을 수 있게, 값을 가져오는 줄에는 확장자를 붙인다.
import contract from '../../contracts/device-bridge.json' with {type: 'json'}
import {ulid} from './ulid.ts'
import {correct, examples, interpret} from './words.ts'
import type {BridgeErrorCode, BridgeEvents, MockScene} from './messages'
import type {CommandType, Hello, Payload, Result} from './types'

export interface Envelope {v: 1; id: string; replyTo: string | null; type: string; payload: Record<string, unknown>}
export type Finished = BridgeEvents['terminal.finished']
export type Part = 'READY' | 'ERROR' | 'NONE'
export type Key = BridgeEvents['keypad.pressed']['key']
export type Print =
  | {kind: 'ticket'; again: boolean; body: Payload<'printer.ticket'>}
  | {kind: 'receipt'; body: Payload<'printer.receipt'>}

/** 단말기가 적어 두는 것. 카드번호는 가린 것만 있다. */
export interface Saved {
  attempts: Record<string, {amountWon: number; finished: Finished | null; confirmedNone: boolean}>
  refunds: Record<string, Result<'terminal.refund'>>
  /** 찍은 번호표. 명령의 번호 → 주문 */
  tickets: Record<string, string>
}
/** save 는 적지 못하면 던진다 */
export interface Memory {load(): Saved | null; save(saved: Saved): void}

/** 진짜 부품이 있을 때 이어 붙이는 자리. 없으면 모의로만 돈다. */
export interface Host {
  qr?(on: boolean): void
  nfc?(url: string | null): void
  restart?(): void
  /** 진짜 받아쓰기의 지금 상태 */
  voice?(): {step: 'NONE' | 'ABSENT' | 'LOADING' | 'READY' | 'TOO_SLOW' | 'ERROR'; selfTestMs: number | null; name: string | null}
  voicePrepare?(catalog: Record<string, unknown>, stt: Payload<'voice.prepare'>['stt']): Promise<void>
  voiceStart?(silenceMs: number, maxMs: number): void
  voiceStop?(): void
}

export interface State {
  scene: MockScene
  /** 이 장면을 한 번만 쓰고 승인으로 돌아간다 */
  once: boolean
  /** 사람 손 없이 카드를 꽂고 빼고 번호표를 가져간다 */
  auto: boolean
  card: 'OUT' | 'IN'
  payment: {attemptId: string; amountWon: number; reading: boolean} | null
  printer: 'READY' | 'PAPER_LOW' | 'PAPER_OUT'
  headset: boolean
  /** 실제로 알아낸 부품과, 있는 척·없는 척 */
  real: {NFC: Part; QR: Part}
  pretend: {NFC: Part | null; QR: Part | null}
  led: Payload<'led.set'>
  sound: Payload<'sound.play'> | null
  nfcUrl: string | null
  qrOn: boolean
  voice: 'OFF' | 'LISTENING' | 'HEARING' | 'WRITING'
  /** 마이크를 못 쓰는 까닭 */
  mic: string | null
  /** 마지막 주문의 종이. 번호표와 영수증이 한 장이다 */
  paper: Print[]
}

export const SCENES = contract.mock.scenes as MockScene[]
const VERSION = '1.0.0'
const TERMINAL = 't3'
const READ_MS = 1600
const SAME_QR_MS = 3000
const SLOW_STT_MS = 2600
const MIC_AGAIN_MS = 60_000
/** 흉내만 내는 부품이면 그 명령에 줄 답. 모의를 켜지 않았으면 없는 부품이다 */
const PRETENDED: Record<string, BridgeErrorCode> = {terminal: 'NOT_READY', printer: 'NOT_READY', voice: 'VOICE_NOT_READY'}
export const pretended = (type: string): BridgeErrorCode | undefined => PRETENDED[type.split('.')[0]!]
/** 흉내 내는 부품을 뺀 hello */
export const withoutPretended = (hello: Hello): Hello => ({
  ...hello, terminal: {terminalId: null, status: 'NONE', supportsInquiry: false, supportsCancelByReference: false}, printer: 'NONE', cardInserted: false, voice: 'NONE',
})
const SPOKEN = ['아이스 아메리카노 큰 거 하나 줘', '방금 거 취소해 줘', '직원 불러 주세요']
const SCANNED = ['https://example.com/', 'ON1/other/AAAAAAAAAAAAAAAAAAAAAA', 'ON1/coffee/q3Vd7mXn0aKf2TzPLr8YwA']

/** 명령의 답이 나간 뒤에 */
const soon = (fn: () => void) => void setTimeout(fn, 0)

/** 맨 뒤에 넣고, 끝없이 쌓이지 않게 마지막 50개만 남긴다 */
const latest = <T>(all: Record<string, T>, key: string, value: T): Record<string, T> =>
  Object.fromEntries([...Object.entries(all).filter(([old]) => old !== key).slice(-49), [key, value]])

export class DeviceError extends Error {
  readonly code: BridgeErrorCode
  readonly detail: string | null
  constructor(code: BridgeErrorCode, detail: string | null = null) {
    super(code)
    this.code = code
    this.detail = detail
  }
}

interface Schema {
  type?: string | string[]
  const?: unknown
  enum?: unknown[]
  required?: string[]
  properties?: Record<string, Schema>
  additionalProperties?: boolean
  items?: Schema
  minimum?: number
  maximum?: number
}
const kind = (v: unknown) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v)
/** 계약의 모양과 다르면 어디가 다른지, 맞으면 null. 계약이 쓰는 낱말만 안다. */
export function mismatch(schema: Schema, value: unknown, at = 'payload'): string | null {
  if ('const' in schema && value !== schema.const) return at
  if (schema.enum && !schema.enum.includes(value)) return at
  if (schema.type) {
    const types = [schema.type].flat()
    if (!types.includes(kind(value)) && !(types.includes('number') && typeof value === 'number')) return at
  }
  if (typeof value === 'number' && (value < (schema.minimum ?? -Infinity) || value > (schema.maximum ?? Infinity))) return at
  if (Array.isArray(value)) return value.map((v, i) => (schema.items ? mismatch(schema.items, v, `${at}[${i}]`) : null)).find(Boolean) ?? null
  if (kind(value) !== 'object') return null
  const object = value as Record<string, unknown>
  const missing = schema.required?.find(key => !(key in object))
  if (missing) return `${at}.${missing}`
  for (const [key, v] of Object.entries(object)) {
    const next = schema.properties?.[key]
    if (!next && schema.additionalProperties === false) return `${at}.${key}`
    const wrong = next && mismatch(next, v, `${at}.${key}`)
    if (wrong) return wrong
  }
  return null
}
const COMMANDS = new Map(contract.commands.map(c => [c.type, c.payload as unknown as Schema]))

export class Program {
  state: State = {
    scene: 'APPROVE', once: false, auto: false, card: 'OUT', payment: null, printer: 'READY', headset: false,
    real: {NFC: 'READY', QR: 'READY'}, pretend: {NFC: null, QR: null},
    led: {target: 'NONE', mode: 'OFF'}, sound: null, nfcUrl: null, qrOn: false, voice: 'OFF', mic: null, paper: [],
  }
  private saved: Saved
  private readonly answers = new Map<string, Promise<Envelope>>()
  private readonly watchers = new Set<() => void>()
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly seen = new Map<string, number>()
  private line: {send(text: string): void; drop(): void; known: boolean} | null = null
  private count = 0
  /** 꽂혀 있는 카드가 지금 손님이 이 결제를 위해 꽂은 것인가. 화면과 이어져 있고 카드를 부르는 불이 켜진 동안 꽂은 것만이다 */
  private offered = false
  private catalog: Record<string, unknown> | null = null
  private script = {qr: 0, voice: 0}
  private readonly secret: string | null
  private readonly memory: Memory
  private readonly host: Host
  private readonly mock: boolean

  /** mock 이 false 면 진짜 부품(카메라, NFC)만 잇는다. 가짜 승인이 진짜 서버로 가지 않게 카드와 종이는 받지 않는다. */
  constructor({secret = null, memory, host = {}, mock = true}: {secret?: string | null; memory: Memory; host?: Host; mock?: boolean}) {
    this.secret = secret
    this.mock = mock
    this.memory = memory
    this.host = host
    this.saved = {attempts: {}, refunds: {}, tickets: {}, ...memory.load()}
  }

  // ── 잇기 ──

  /** 화면 하나가 붙는다. 앞의 연결은 끊는다. */
  connect(send: (text: string) => void, drop: () => void) {
    this.line?.drop()
    const line = {send, drop, known: false}
    this.attach(line)
    return {
      receive: (text: string) => void this.receive(line, text),
      closed: () => {
        if (this.line === line) this.attach(null)
      },
    }
  }

  private attach(line: Program['line']) {
    this.line = line
    this.leaveCard()
  }

  private async receive(line: NonNullable<Program['line']>, text: string) {
    let message: Envelope
    try {
      message = JSON.parse(text)
      if (mismatch(contract.transport.envelope as Schema, message, '')) throw new Error()
    } catch {
      return line.send(JSON.stringify(this.wrap('error', {code: 'BAD_MESSAGE', detail: 'envelope'}, null)))
    }
    if (message.type === 'hello' && !mismatch(COMMANDS.get('hello')!, message.payload)) {
      if (this.secret && message.payload.secret !== this.secret) return line.drop()
      line.known = true
    }
    if (!line.known) return line.drop()
    // 같은 id 는 다시 하지 않고 처음 답을 돌려준다.
    let answer = this.answers.get(message.id)
    if (!answer) {
      answer = this.answer(message)
      this.answers.set(message.id, answer)
      if (this.answers.size > 500) this.answers.delete(this.answers.keys().next().value!)
    }
    const reply = await answer
    if (this.line === line) line.send(JSON.stringify(reply))
  }

  private async answer(message: Envelope): Promise<Envelope> {
    try {
      const schema = COMMANDS.get(message.type)
      if (!schema) throw new DeviceError('UNSUPPORTED', message.type)
      const wrong = mismatch(schema, message.payload)
      if (wrong) throw new DeviceError('BAD_MESSAGE', wrong)
      // 말뜻을 푸는 모델은 아직 없다. 받아쓰기는 진짜가 있으면 흉내가 아니다.
      const real = message.type.startsWith('voice.') && message.type !== 'voice.interpret' && this.ears() !== 'NONE'
      const refused = !this.mock && !real && pretended(message.type)
      if (refused) throw new DeviceError(refused, 'mock')
      const run = this.commands[message.type as CommandType] as (p: unknown, id: string) => object | Promise<object>
      return this.wrap('result', await run(message.payload, message.id), message.id)
    } catch (error) {
      if (!(error instanceof DeviceError)) throw error
      return this.wrap('error', {code: error.code, detail: error.detail}, message.id)
    }
  }

  private wrap(type: string, payload: object, replyTo: string | null): Envelope {
    return {v: 1, id: `b${++this.count}`, replyTo, type, payload: payload as Record<string, unknown>}
  }

  private emit<K extends keyof BridgeEvents>(type: K, payload: BridgeEvents[K]) {
    if (this.line?.known) this.line.send(JSON.stringify(this.wrap(type, payload, null)))
  }

  // ── 상태 ──

  watch(listener: () => void) {
    this.watchers.add(listener)
    return () => void this.watchers.delete(listener)
  }

  private set(patch: Partial<State>) {
    this.state = {...this.state, ...patch}
    this.watchers.forEach(fn => fn())
  }

  private later(name: string, ms: number, fn: () => void) {
    this.stopTimer(name)
    this.timers.set(name, setTimeout(fn, ms))
  }

  private stopTimer(name: string) {
    clearTimeout(this.timers.get(name))
    this.timers.delete(name)
  }

  close() {
    this.timers.forEach(clearTimeout)
    this.timers.clear()
  }

  part(name: 'NFC' | 'QR'): Part {
    return this.state.pretend[name] ?? this.state.real[name]
  }

  private change(name: 'NFC' | 'QR', patch: Partial<State>, detail: string | null) {
    const before = this.part(name)
    this.set(patch)
    const now = this.part(name)
    if (now !== before) this.emit('device.problem', {part: name, ok: now === 'READY', detail: now === 'READY' ? null : detail})
  }

  /** 실제로 알아낸 부품 상태 */
  found(name: 'NFC' | 'QR', part: Part, detail: string | null = null) {
    this.change(name, {real: {...this.state.real, [name]: part}}, detail)
  }

  pretend(name: 'NFC' | 'QR', part: Part | null) {
    this.change(name, {pretend: {...this.state.pretend, [name]: part}}, part === 'ERROR' ? '응답 없음' : '부품 없음')
  }

  private hello(): Hello {
    const {scene, payment, printer, headset, card} = this.state
    const hello: Hello = {
      bridgeVersion: VERSION,
      mock: this.mock,
      terminal: {terminalId: TERMINAL, status: payment ? 'BUSY' : 'READY', supportsInquiry: true, supportsCancelByReference: true},
      printer,
      nfc: this.part('NFC'),
      qr: this.part('QR'),
      headset,
      cardInserted: card === 'IN',
      voice: scene === 'VOICE_TOO_SLOW' ? 'TOO_SLOW' : 'READY',
    }
    return this.mock ? hello : {...withoutPretended(hello), voice: this.ears()}
  }

  /** 흉내를 빼고, 진짜 받아쓰기가 되는가 */
  private ears(): Hello['voice'] {
    const step = this.host.voice?.().step ?? 'NONE'
    return this.state.mic ? 'ERROR' : step === 'ABSENT' ? 'LOADING' : step
  }

  // ── 장면 ──

  setScene(scene: MockScene, once = false) {
    for (const name of ['scene', 'scene2']) this.stopTimer(name)
    this.script = {qr: 0, voice: 0}
    this.set({scene, once})
    this.setPaper(scene === 'PAPER_OUT' ? 'PAPER_OUT' : 'READY')
    this.setHeadset(scene === 'HEADSET_UNPLUGGED')
    const only = scene === 'NFC_ONLY' ? 'NFC' : scene === 'QR_ONLY' ? 'QR' : null
    this.pretend('NFC', only ? (only === 'NFC' ? 'READY' : 'NONE') : scene === 'NFC_ERROR' ? 'READY' : null)
    this.pretend('QR', only ? (only === 'QR' ? 'READY' : 'NONE') : scene === 'QR_SCAN' ? 'READY' : null)
    if (scene === 'NFC_ERROR') {
      this.later('scene', 3000, () => this.pretend('NFC', 'ERROR'))
      this.later('scene2', 9000, () => this.pretend('NFC', 'READY'))
    }
    if (scene === 'HEADSET_UNPLUGGED') this.later('scene', 6000, () => this.setHeadset(false))
    if (scene === 'QR_SCAN' && this.state.qrOn) this.scanNext()
  }

  setAuto(auto: boolean) {
    this.set({auto})
  }

  private scanNext() {
    this.later('scene', 1500, () => {
      if (this.state.scene !== 'QR_SCAN' || !this.state.qrOn) return
      const text = SCANNED[this.script.qr++]
      if (!text) return
      this.scan(text)
      this.scanNext()
    })
  }

  // ── 카드 단말기 ──

  /** 적힌 것만 일어난 일이다. 적지 못하면 아무것도 바꾸지 않고 false */
  private write(next: Saved): boolean {
    try {
      this.memory.save(next)
    } catch (error) {
      console.error('단말기의 기록을 적지 못했습니다', error)
      return false
    }
    this.saved = next
    return true
  }

  private remember(attemptId: string, amountWon: number, finished: Finished | null, confirmedNone = false): boolean {
    return this.write({...this.saved, attempts: latest(this.saved.attempts, attemptId, {amountWon, finished, confirmedNone})})
  }

  /** 지난 시도. 카드를 읽을 때 결과를 먼저 적으므로, 끝이 적히지 않은 것은 읽지 않고 거둔 것이다 */
  private past(attemptId: string): Saved['attempts'][string] | undefined {
    const a = this.saved.attempts[attemptId]
    return a && !a.finished && !a.confirmedNone ? {...a, finished: this.outcome(attemptId, a.amountWon, 'CANCELLED')} : a
  }

  private outcome(attemptId: string, amountWon: number, result: Finished['result'], declineCode: string | null = null): Finished {
    const approved = result === 'APPROVED'
    const no = String(Date.now()).slice(-9)
    return {
      attemptId, result, amountWon, terminalId: TERMINAL,
      terminalTxId: approved ? `T3-${no}` : null,
      approvalNo: approved ? no.slice(-8) : null,
      approvedAt: approved ? new Date().toISOString() : null,
      cardName: approved ? '체험카드' : null,
      maskedPan: approved ? '1234-56**-****-7890' : null,
      declineCode,
    }
  }

  /** 꽂혀 있는 카드를 더는 이 결제의 것으로 보지 않는다. 뺐다가 다시 꽂아야 읽는다. 이미 읽는 중이면 끝까지 간다 */
  private leaveCard() {
    this.offered = false
    if (!this.state.payment?.reading) this.stopTimer('read')
  }

  private finish(finished: Finished) {
    for (const name of ['wait', 'read']) this.stopTimer(name)
    this.offered = false
    this.set({payment: null, ...(this.state.once ? {scene: 'APPROVE', once: false} : {})})
    this.emit('terminal.finished', finished)
  }

  insertCard(tapped = false) {
    if (this.state.card === 'IN') return
    if (!tapped) this.set({card: 'IN'})
    // 끊긴 사이에 누가 꽂았는지, 화면에 어느 손님이 있는지 알 수 없다.
    if (!this.line?.known) return
    this.offered = this.state.led.target === 'CARD'
    this.read()
    const {payment} = this.state
    this.emit('terminal.card', {state: tapped ? 'TAPPED' : 'INSERTED', attemptId: payment?.reading ? payment.attemptId : null})
  }

  removeCard() {
    if (this.state.card === 'OUT') return
    const {payment} = this.state
    this.set({card: 'OUT'})
    this.emit('terminal.card', {state: 'REMOVED', attemptId: payment?.attemptId ?? null})
    if (!payment?.reading) return this.leaveCard()
    const finished = this.outcome(payment.attemptId, payment.amountWon, 'DECLINED', 'CARD_REMOVED')
    if (this.remember(payment.attemptId, payment.amountWon, finished)) this.finish(finished)
  }

  /** 카드를 읽는다. 결과를 먼저 적어 두므로 도중에 화면이 꺼져도 terminal.last 로 알 수 있다. 적지 못하면 읽지 않는다. */
  private read() {
    const {payment, scene} = this.state
    if (!payment || payment.reading) return
    const {attemptId, amountWon} = payment
    const make = (result: Finished['result'], code?: string) => this.outcome(attemptId, amountWon, result, code)
    const silent = scene === 'NO_RESULT_THEN_APPROVED' || scene === 'NO_RESULT_THEN_NOT_FOUND'
    const truth = scene === 'DECLINE' ? make('DECLINED', 'DECLINED_BY_ISSUER') : scene === 'NO_RESULT_THEN_NOT_FOUND' ? null : make('APPROVED')
    if (!this.remember(attemptId, amountWon, truth, !truth)) return
    this.stopTimer('wait')
    this.set({payment: {...payment, reading: true}})
    this.later('read', READ_MS, () => {
      const cut = scene === 'DISCONNECT_AFTER_APPROVE' ? this.line : null
      if (cut) this.attach(null)
      this.finish(silent || !truth ? make('NO_RESULT') : truth)
      cut?.drop()
      if (this.state.auto && scene !== 'CARD_LEFT_IN') this.later('auto', 2000, () => this.removeCard())
    })
  }

  // ── 종이, 이어폰, 키패드, 휴대폰 ──

  setPaper(printer: State['printer']) {
    if (printer === this.state.printer) return
    this.set({printer})
    this.emit('printer.status', {status: printer})
  }

  takePaper() {
    const ticket = this.state.paper.find(p => p.kind === 'ticket')
    this.set({paper: []})
    if (ticket) this.emit('printer.taken', {orderId: ticket.body.orderId})
  }

  private print(paper: Print) {
    if (this.state.printer === 'PAPER_OUT') throw new DeviceError('PAPER_OUT')
    const same = paper.kind === 'receipt' && this.state.paper[0]?.body.orderId === paper.body.orderId
    this.set({paper: same ? [...this.state.paper, paper] : [paper]})
    if (this.state.auto) this.later('paper', 4000, () => this.takePaper())
    return {printed: true as const}
  }

  setHeadset(connected: boolean) {
    if (connected === this.state.headset) return
    this.set({headset: connected})
    this.emit('headset.changed', {connected})
  }

  press(key: Key) {
    this.emit('keypad.pressed', {key})
  }

  touchPhone() {
    if (this.part('NFC') === 'READY') this.emit('nfc.touched', {})
  }

  /** 읽은 글을 그대로 준다. 같은 글은 3초 넘게 안 보이다가 다시 보일 때만 또 준다. */
  scan(text: string): boolean {
    if (!this.state.qrOn || this.part('QR') !== 'READY') return false
    this.pass(text)
    return true
  }

  /** NFC 로 밀어 넣은 글(더미 서버 규약)도 읽은 QR코드와 똑같이 다룬다. */
  pass(text: string) {
    const now = Date.now()
    for (const [old, at] of this.seen) if (now - at >= SAME_QR_MS) this.seen.delete(old)
    const again = this.seen.has(text)
    this.seen.set(text, now)
    if (!again) this.emit('qr.scanned', {text})
  }

  // ── 말 ──

  hearing(state: 'LISTENING' | 'HEARING' | 'WRITING') {
    if (this.state.voice === 'OFF' || this.state.voice === state) return
    this.set({voice: state})
    this.emit('voice.state', {state})
  }

  /** 말하는 동안 받아 적은 글. 화면에 보여 주기만 한다 */
  partial(rawText: string) {
    if (this.state.voice === 'OFF') return
    const text = correct(rawText, this.catalog).text.replace(/[.,?!\s]+$/, '')
    if (text) this.emit('voice.partial', {text})
  }

  /** 한마디를 받아 적었다. 메뉴 이름을 메뉴판에 맞춰 바로잡아 보낸다. */
  hear(rawText: string, sttMs: number) {
    if (this.state.voice === 'OFF' || !rawText.trim()) return
    this.hearing('WRITING')
    const {text, similar} = correct(rawText, this.catalog)
    this.emit('voice.heard', {utteranceId: `utt_${ulid()}`, text, rawText, similar, sttMs, audioWavBase64: null})
    this.hearing('LISTENING')
  }

  /** 마이크가 안 된다. 모의 기기에서는 조작판에 적은 글로 이어 갈 수 있으므로 듣는 상태는 그대로 둔다. */
  micFailed(detail: string) {
    this.set({mic: detail})
    this.emit('device.problem', {part: 'MIC', ok: false, detail})
    // 권한을 켜거나 마이크를 다시 꽂아도 알려 주지 않는 기기가 있다. 조금 뒤에 다시 쓸 수 있게 한다.
    this.later('mic', MIC_AGAIN_MS, () => {
      this.set({mic: null})
      this.emit('device.problem', {part: 'MIC', ok: true, detail: null})
    })
  }

  private listenOff() {
    this.stopTimer('voice')
    this.host.voiceStop?.()
    if (this.state.voice === 'OFF') return
    this.set({voice: 'OFF'})
    this.emit('voice.state', {state: 'OFF'})
  }

  private speakNext() {
    this.later('voice', 1500, () => {
      const text = SPOKEN[this.script.voice++]
      if (!text) return
      this.pretendTalk(text, () => this.speakNext())
    })
  }

  /** 마이크 없이 그 말을 한 척한다. 한 낱말씩 늘려 가며 받아 적는 모습까지 낸다 */
  pretendTalk(text: string, then = () => {}) {
    this.hearing('HEARING')
    const words = text.split(' '), next = (n: number) => this.later('voice', n > words.length ? 200 : 1000 / words.length, () => {
      if (n <= words.length) {
        this.partial(words.slice(0, n).join(' '))
        return next(n + 1)
      }
      this.hear(text, 420)
      then()
    })
    next(1)
  }
  /** 이 메뉴판에서 해 볼 만한 말 */
  get examples() {
    return this.catalog ? examples(this.catalog) : []
  }

  // ── 화면이 보내는 명령 ──

  private readonly commands: {[T in CommandType]: (payload: Payload<T>, id: string) => Result<T> | Promise<Result<T>>} = {
    hello: () => this.hello(),

    'terminal.request': ({attemptId, amountWon, timeoutSec}) => {
      const known = this.past(attemptId)
      const {payment, card} = this.state
      if (payment && payment.attemptId !== attemptId) throw new DeviceError('BUSY', 'terminal')
      if (payment) return {waiting: true}
      // 이미 끝난 시도면 다시 승인하지 않고 그 결과를 한 번 더 알린다.
      if (known) {
        const again = known.finished ?? this.outcome(attemptId, amountWon, 'NO_RESULT')
        soon(() => this.emit('terminal.finished', again))
        return {waiting: true}
      }
      if (!this.remember(attemptId, amountWon, null)) throw new DeviceError('NOT_READY', 'storage')
      this.set({payment: {attemptId, amountWon, reading: false}})
      this.later('wait', timeoutSec * 1000, () => {
        const finished = this.outcome(attemptId, amountWon, 'TIMEOUT')
        this.remember(attemptId, amountWon, finished)
        this.finish(finished)
      })
      // 금액보다 먼저 꽂은 카드. 앞 손님이 두고 간 것이나 이미 읽은 것은 뺐다가 다시 꽂아야 읽는다.
      if (card === 'IN' && this.offered)
        this.later('read', 300, () => {
          this.read()
          if (this.state.payment?.reading) this.emit('terminal.card', {state: 'INSERTED', attemptId})
        })
      else if (this.state.auto)
        this.later('auto', 2500, () => {
          this.removeCard()
          this.insertCard()
        })
      return {waiting: true}
    },

    'terminal.cancel': ({attemptId}) => {
      const {payment} = this.state
      if (payment?.attemptId !== attemptId) {
        // 이미 끝난 시도다. 카드를 읽고 끝났는지만 알려 준다.
        const known = this.past(attemptId)
        const unread = !known || known.finished?.result === 'CANCELLED' || known.finished?.result === 'TIMEOUT'
        return {cancelled: unread, alreadyRead: !unread}
      }
      if (payment.reading) return {cancelled: false, alreadyRead: true}
      this.stopTimer('auto')
      const finished = this.outcome(attemptId, payment.amountWon, 'CANCELLED')
      this.remember(attemptId, payment.amountWon, finished)
      soon(() => this.finish(finished))
      return {cancelled: true, alreadyRead: false}
    },

    'terminal.last': ({attemptId}) => {
      const {payment} = this.state
      if (payment && payment.attemptId !== attemptId) throw new DeviceError('BUSY', 'terminal')
      const known = payment ? null : this.past(attemptId)
      return {found: !!known?.finished, finished: (known?.finished as Record<string, unknown> | undefined) ?? null, confirmedNone: known?.confirmedNone ?? false}
    },

    'terminal.refund': ({refundId}) => {
      if (this.state.payment) throw new DeviceError('BUSY', 'terminal')
      const known = this.saved.refunds[refundId]
      if (known) return known
      const done: Result<'terminal.refund'> = {refunded: true, terminalTxId: `T3-${String(Date.now()).slice(-9)}`, needsCard: false}
      if (!this.write({...this.saved, refunds: {...this.saved.refunds, [refundId]: done}})) throw new DeviceError('NOT_READY', 'storage')
      return done
    },

    'printer.ticket': (body, id) => {
      const {tickets} = this.saved
      // 기기까지 다시 켜진 뒤에 같은 명령이 또 왔다. 두 장 찍지 않는다.
      if (tickets[id]) return {printed: true}
      const done = this.print({kind: 'ticket', again: Object.values(tickets).includes(body.orderId), body})
      this.write({...this.saved, tickets: latest(tickets, id, body.orderId)})
      return done
    },
    'printer.receipt': body => this.print({kind: 'receipt', body}),

    'led.set': led => {
      this.set({led})
      if (led.target !== 'CARD') this.leaveCard()
      return {ok: true}
    },
    'sound.play': sound => (this.set({sound: sound.repeatMs ? sound : null}), {ok: true}),

    'nfc.set': ({url}) => {
      if (this.part('NFC') === 'NONE') throw new DeviceError('UNSUPPORTED', 'nfc')
      this.set({nfcUrl: url})
      this.host.nfc?.(url)
      return {ok: true}
    },
    'qr.set': ({on}) => {
      if (this.part('QR') === 'NONE') throw new DeviceError('UNSUPPORTED', 'qr')
      this.set({qrOn: on})
      this.host.qr?.(on)
      if (on && this.state.scene === 'QR_SCAN') this.scanNext()
      return {ok: true}
    },

    'voice.prepare': async ({catalog, stt}) => {
      this.catalog = catalog
      const wait = this.host.voicePrepare?.(catalog, stt), slow = this.state.scene === 'VOICE_TOO_SLOW'
      if (!this.mock) await wait
      const real = this.host.voice?.()
      if (!this.mock) {
        const state = this.ears()
        return {state: state === 'READY' || state === 'TOO_SLOW' ? state : 'ERROR', selfTestMs: real!.selfTestMs, stt: real!.name, nlu: null}
      }
      return {state: slow ? 'TOO_SLOW' : 'READY', selfTestMs: slow ? SLOW_STT_MS : (real?.selfTestMs ?? 420), stt: real?.name ?? 'mock-stt', nlu: 'mock-nlu'}
    },
    'voice.start': ({silenceMs, maxMs}) => {
      if (this.state.scene === 'VOICE_TOO_SLOW' || (!this.mock && this.ears() !== 'READY')) throw new DeviceError('VOICE_NOT_READY')
      this.set({voice: 'LISTENING', mic: null})
      soon(() => this.emit('voice.state', {state: 'LISTENING'}))
      if (this.state.scene === 'VOICE_SCRIPT') this.speakNext()
      else this.host.voiceStart?.(silenceMs, maxMs)
      return {ok: true}
    },
    'voice.stop': () => (this.listenOff(), {ok: true}),
    'voice.interpret': ({text, context}) => {
      const from = performance.now()
      return {ops: interpret(text, context, this.catalog), ms: Math.round(performance.now() - from)}
    },

    'app.alive': ({screen}) => {
      if (screen === 'idle') this.leaveCard()
      return {ok: true}
    },
    'app.restart': () => {
      setTimeout(() => this.host.restart?.(), 100)
      return {ok: true}
    },
  }
}
