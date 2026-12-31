import {codeOf, newKey, type Api, type Db, type PaymentReport} from '../api'

/** 카드 결제 시도 하나. 결과를 서버가 받을 때까지 이 기기에 남는다 */
export interface Entry {
  attemptId: string
  orderId: string
  amountWon: number
  terminalId: string
  /** 만든 때 */
  at: number
  /** 카드를 읽었다. 돈이 나갔을 수 있으니 결과를 알 때까지 버리지 않는다 */
  read: boolean
  /** 단말기가 결과를 냈다 */
  done: boolean
  reports: Array<{key: string; body: PaymentReport}>
}
const AGAIN_MS = [2000, 4000, 8000, 16_000, 30_000]
/** 다시 보내도 받아 주지 않는 것 */
const HOPELESS = new Set(['NOT_FOUND', 'INVALID_REQUEST', 'ORDER_STATE', 'KEY_REUSED', 'FORBIDDEN'])

/** 결제 결과는 먼저 여기에 적고, 서버가 받았다고 할 때까지 차례로 다시 보낸다 */
export class Ledger {
  private readonly entries = new Map<string, Entry>()
  private sending = false
  private wake: (() => void) | null = null
  private readonly api: Api
  private readonly db: Db
  constructor(api: Api, db: Db) {
    this.api = api
    this.db = db
  }
  private get prefix() {
    return `${this.api.keyOf('pay')}|`
  }
  async load(): Promise<Entry[]> {
    this.entries.clear()
    for (const [, e] of await this.db.list<Entry>(this.prefix)) this.entries.set(e.attemptId, e)
    void this.send()
    return this.all()
  }
  all(): Entry[] {
    return [...this.entries.values()]
  }
  get(attemptId: string): Entry | undefined {
    return this.entries.get(attemptId)
  }
  /** 서버가 아직 못 받은 결과 수 */
  get pending(): number {
    return this.all().reduce((n, e) => n + e.reports.length, 0)
  }
  private async save(e: Entry): Promise<void> {
    if (e.done && !e.reports.length) return this.drop(e.attemptId)
    this.entries.set(e.attemptId, e)
    await this.db.set(this.prefix + e.attemptId, e)
  }
  async add(e: Pick<Entry, 'attemptId' | 'orderId' | 'amountWon' | 'terminalId'>): Promise<Entry> {
    const entry: Entry = {...e, at: Date.now(), read: false, done: false, reports: []}
    await this.save(entry)
    return entry
  }
  /** 돈이 나가지 않은 것이 확실할 때만 */
  async drop(attemptId: string): Promise<void> {
    this.entries.delete(attemptId)
    await this.db.remove(this.prefix + attemptId)
  }
  async report(e: Entry, body: PaymentReport): Promise<void> {
    e.read = true
    e.done = body.result !== 'CARD_READ' && body.result !== 'NO_RESULT'
    e.reports.push({key: newKey('res'), body})
    await this.save(e)
    void this.send()
  }
  /** 다시 이어졌다. 기다리지 않고 보낸다 */
  hurry(): void {
    this.wake?.()
  }
  private async send(): Promise<void> {
    if (this.sending) return
    this.sending = true
    for (let tries = 0; ; ) {
      const e = this.all().find(x => x.reports.length), first = e?.reports[0]
      if (!e || !first) break
      try {
        await this.api.reportPayment(e.orderId, e.attemptId, first.body, first.key)
      } catch (error) {
        if (!HOPELESS.has(codeOf(error))) {
          const ms = AGAIN_MS[Math.min(tries++, AGAIN_MS.length - 1)]
          await new Promise<void>(r => {
            const t = setTimeout(r, ms)
            this.wake = () => (clearTimeout(t), r())
          })
          this.wake = null
          continue
        }
        console.error('결제 결과를 서버가 받지 않음', error)
      }
      tries = 0
      e.reports.shift()
      await this.save(e)
    }
    this.sending = false
  }
}
