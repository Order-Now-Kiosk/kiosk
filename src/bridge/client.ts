import {version} from '../../package.json'
import {ulid} from './ulid'
import {pretended, withoutPretended} from './program'
import type {Envelope, Program} from './program'
import {BridgeError} from './types'
import type {Bridge, BridgeEvent, CommandType, Hello, Payload, Result} from './types'

export interface Line {send(text: string): void; close(): void}
export interface LineEvents {opened(): void; message(text: string): void; closed(): void}
export type OpenLine = (events: LineEvents) => Line

const RETRY_MS = 1000
const REPLY_MS = 10_000
const LONG_REPLY_MS: Partial<Record<CommandType, number>> = {'voice.prepare': 120_000, 'terminal.refund': 90_000}

interface Waiting {envelope: Envelope; answer: Promise<unknown>; resolve(value: unknown): void; reject(error: BridgeError): void; timer: ReturnType<typeof setTimeout>}

/** 진짜 기기 프로그램과 모의 기기가 함께 쓰는 연결. 끊기면 1초마다 다시 붙고, 답을 못 받은 명령은 같은 id 로 다시 보낸다. */
export class BridgeClient implements Bridge {
  private line: Line | null = null
  private hello: Hello | null = null
  private running = false
  private retry: ReturnType<typeof setTimeout> | undefined
  private readonly waiting = new Map<string, Waiting>()
  private readonly events = new Set<(event: BridgeEvent) => void>()
  private readonly hellos = new Set<(hello: Hello | null) => void>()
  private readonly open: OpenLine
  private readonly secret: string
  private readonly mock: boolean
  /** 모의를 켜지 않았는데 상대가 모의라고 했다. 흉내 내는 부품은 없는 것으로 본다 */
  private distrust = false

  constructor(open: OpenLine, secret: string | null, mock = true) {
    this.open = open
    this.secret = secret ?? ''
    this.mock = mock
  }

  start() {
    if (this.running) return
    this.running = true
    this.connect()
  }

  stop() {
    this.running = false
    clearTimeout(this.retry)
    const line = this.line
    this.line = null
    line?.close()
    this.setHello(null)
    for (const [id, w] of this.waiting) this.fail(id, w)
  }

  private fail(id: string, w: Waiting, error = new BridgeError('DISCONNECTED', w.envelope.type)) {
    this.waiting.delete(id)
    clearTimeout(w.timer)
    w.reject(error)
  }

  private post(w: Waiting) {
    const refused = this.distrust && pretended(w.envelope.type)
    if (refused) this.fail(w.envelope.id, w, new BridgeError(refused, 'mock'))
    else this.line?.send(JSON.stringify(w.envelope))
  }

  send<T extends CommandType>(type: T, payload: Payload<T>, id = `k_${ulid()}`): Promise<Result<T>> {
    const sent = this.waiting.get(id)
    if (sent) return sent.answer as Promise<Result<T>>
    const envelope: Envelope = {v: 1, id, replyTo: null, type, payload: payload as Record<string, unknown>}
    const timer = setTimeout(() => this.fail(id, w), LONG_REPLY_MS[type] ?? REPLY_MS)
    const w = {envelope, timer} as Waiting
    w.answer = new Promise((resolve, reject) => Object.assign(w, {resolve, reject}))
    this.waiting.set(id, w)
    if (this.hello || type === 'hello') this.post(w)
    return w.answer as Promise<Result<T>>
  }

  onEvent(listener: (event: BridgeEvent) => void) {
    this.events.add(listener)
    return () => void this.events.delete(listener)
  }

  onHello(listener: (hello: Hello | null) => void) {
    this.hellos.add(listener)
    listener(this.hello)
    return () => void this.hellos.delete(listener)
  }

  private connect() {
    const line = this.open({
      opened: () => {
        if (this.line === line) void this.greet()
      },
      message: text => {
        if (this.line === line) this.receive(text)
      },
      closed: () => {
        if (this.line !== line) return
        this.line = null
        this.setHello(null)
        for (const [id, w] of this.waiting) if (w.envelope.type === 'hello') this.fail(id, w)
        this.retry = setTimeout(() => this.connect(), RETRY_MS)
      },
    })
    this.line = line
  }

  private async greet() {
    const line = this.line
    const first = !this.hello
    const hello = await this.send('hello', {secret: this.secret, appVersion: version}).catch(() => null)
    if (this.line !== line) return
    if (!hello) return line?.close()
    this.distrust = hello.mock && !this.mock
    this.setHello(this.distrust ? withoutPretended(hello) : hello)
    if (first) for (const w of this.waiting.values()) this.post(w)
  }

  private setHello(hello: Hello | null) {
    if (JSON.stringify(hello) === JSON.stringify(this.hello)) return
    this.hello = hello
    this.hellos.forEach(fn => fn(hello))
  }

  private receive(text: string) {
    let message: Envelope
    try {
      message = JSON.parse(text)
    } catch {
      return
    }
    if (message?.v !== 1) return
    if (message.replyTo === null) {
      if (message.type !== 'error') this.arrived({type: message.type, payload: message.payload} as BridgeEvent)
      return
    }
    const w = this.waiting.get(message.replyTo)
    if (!w) return
    this.waiting.delete(message.replyTo)
    clearTimeout(w.timer)
    if (message.type === 'error') {
      const {code, detail} = message.payload as {code: BridgeError['code']; detail: string | null}
      w.reject(new BridgeError(code, detail))
    } else {
      if (w.envelope.type === 'voice.prepare' && this.hello) this.setHello({...this.hello, voice: (message.payload as Result<'voice.prepare'>).state})
      w.resolve(message.payload)
    }
  }

  /** 부품이 바뀐 일이면 hello 값도 맞춘 뒤에 알린다. */
  private arrived(event: BridgeEvent) {
    if (this.distrust && pretended(event.type)) return
    const now = this.hello
    if (now) {
      if (event.type === 'headset.changed') this.setHello({...now, headset: event.payload.connected})
      if (event.type === 'printer.status') this.setHello({...now, printer: event.payload.status})
      if (event.type === 'terminal.card') this.setHello({...now, cardInserted: event.payload.state === 'INSERTED'})
      // 없어진 것인지 고장인지는 hello 만 안다. 다시 묻는다.
      if (event.type === 'device.problem') void this.greet()
    }
    this.events.forEach(fn => fn(event))
  }
}

/** 같은 화면 안의 모의 기기에 붙는다. 주고받는 글과 차례는 소켓으로 붙을 때와 같다. */
export const openInside = (program: Program, ready: Promise<unknown> = Promise.resolve()): OpenLine => events => {
  let ended = false
  const end = () => {
    if (ended) return
    ended = true
    link.closed()
    setTimeout(events.closed, 0)
  }
  const link = program.connect(text => setTimeout(() => ended || events.message(text), 0), end)
  void ready.then(() => ended || events.opened())
  return {send: text => link.receive(text), close: end}
}
