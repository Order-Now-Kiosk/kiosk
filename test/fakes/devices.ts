import type {Db} from '../../src/api/db'
import type {BridgeCommands, BridgeEvents} from '../../src/bridge/messages'
import {BridgeError, type Bridge, type BridgeEvent, type Hello} from '../../src/bridge/types'

type Finished = BridgeEvents['terminal.finished']
type Handlers = {[K in keyof BridgeCommands]?: (payload: BridgeCommands[K]['payload']) => unknown}

/** 손으로 움직이는 기기. 보낸 명령을 적어 두고, 답은 시험이 정한다 */
export class FakeBridge implements Bridge {
  readonly sent: Array<{type: string; payload: Record<string, unknown>; id: string | undefined}> = []
  hello: Hello | null = {
    terminal: {status: 'READY', terminalId: 't3', supportsInquiry: true}, printer: 'READY', nfc: 'NONE', qr: 'READY', headset: false, voice: 'READY', cardInserted: false,
  } as unknown as Hello
  on: Handlers = {}
  private readonly events = new Set<(e: BridgeEvent) => void>()
  private readonly hellos = new Set<(h: Hello | null) => void>()
  start(): void {}
  stop(): void {}
  onEvent(f: (e: BridgeEvent) => void) {
    this.events.add(f)
    return () => void this.events.delete(f)
  }
  onHello(f: (h: Hello | null) => void) {
    this.hellos.add(f)
    f(this.hello)
    return () => void this.hellos.delete(f)
  }
  async send(type: string, payload: object, id?: string): Promise<never> {
    this.sent.push({type, payload: payload as Record<string, unknown>, id})
    if (!this.hello) throw new BridgeError('DISCONNECTED')
    const given = (this.on as Record<string, ((p: object) => unknown) | undefined>)[type]?.(payload)
    return (given ?? {'terminal.cancel': {cancelled: true, alreadyRead: false}, 'terminal.last': {finished: null, confirmedNone: false}, 'terminal.refund': {refunded: true, terminalTxId: 'R1', needsCard: false}}[type] ?? {ok: true}) as never
  }
  count(type: string): number {
    return this.of(type).length
  }
  of(type: string): Array<Record<string, unknown>> {
    return this.sent.filter(c => c.type === type).map(c => c.payload)
  }
  emit<K extends keyof BridgeEvents>(type: K, payload: BridgeEvents[K]): void {
    for (const f of [...this.events]) f({type, payload} as BridgeEvent)
  }
  change(patch: Partial<Hello> | null): void {
    this.hello = patch && ({...this.hello, ...patch} as Hello)
    for (const f of [...this.hellos]) f(this.hello)
  }
  /** 지금 기다리는 결제 */
  get attempt(): {attemptId: string; amountWon: number} {
    return this.of('terminal.request').at(-1) as never
  }
  /** 이 명령의 답이 돌아오지 않는다. 기기가 했는지는 모른다 */
  lose(type: keyof BridgeCommands): void {
    this.on[type] = () => {
      throw new BridgeError('DISCONNECTED')
    }
  }
  read(): void {
    this.emit('terminal.card', {state: 'INSERTED', attemptId: this.attempt.attemptId} as BridgeEvents['terminal.card'])
  }
  finish(result: Finished['result'], more: Partial<Finished> = {}): void {
    this.emit('terminal.finished', this.outcome(result, more))
  }
  outcome(result: Finished['result'], more: Partial<Finished> = {}): Finished {
    const {attemptId, amountWon} = this.attempt
    return {attemptId, result, amountWon, terminalId: 't3', terminalTxId: 'T1', approvalNo: '30012345', ...more} as unknown as Finished
  }
  /** 금액을 보내기 전에 꽂았다 */
  insert(): void {
    this.emit('terminal.card', {state: 'INSERTED', attemptId: null})
  }
  takeCard(): void {
    this.emit('terminal.card', {state: 'REMOVED', attemptId: null} as BridgeEvents['terminal.card'])
  }
}

export interface MemoryDb extends Db {
  /** 이름이 이 말로 시작하는 것은 적지 못한다. 저장할 자리가 없는 때를 흉내 낸다 */
  full: string | null
}
/** 전원이 꺼져도 남는 곳. 같은 것을 새 키오스크에 넘기면 다시 켠 것과 같다 */
export function memoryDb(): MemoryDb {
  const rows = new Map<string, unknown>(), copy = (v: unknown) => (v instanceof Object && 'key' in v ? v : structuredClone(v))
  const db: MemoryDb = {
    full: null,
    get: async key => copy(rows.get(key)) as never,
    set: async (key, value) => {
      if (db.full !== null && key.startsWith(db.full)) throw new DOMException('가득 참', 'QuotaExceededError')
      rows.set(key, copy(value))
    },
    remove: async key => void rows.delete(key),
    list: async prefix => [...rows].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k, copy(v) as never]),
  }
  return db
}
