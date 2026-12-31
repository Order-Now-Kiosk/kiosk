import {ApiError, codeOf, newKey, type Api, type Db, type PaymentReport} from '../api'
import type {PaymentAttempt} from '../api/schema'

interface Report {
  key: string
  body: PaymentReport
  /** 서버가 받아 주지 않아 이때까지 뒤로 물려 뒀다 */
  until?: number
}
/** 카드 결제 시도 하나. 끝난 뒤에도 하루 남겨서, 뒤늦은 승인이 어느 주문의 것인지 알 수 있게 한다 */
export interface Entry {
  attemptId: string
  orderId: string
  amountWon: number
  terminalId: string
  /** 만든 때 */
  at: number
  /** 카드를 읽었다. 돈이 나갔을 수 있으니 결과를 알 때까지 버리지 않는다 */
  read: boolean
  /** 결과가 나왔거나, 거둔 것이 확실하다 */
  done: boolean
  /** 손님이 떠났다. 화면에 되살리지 않고 뒤에서 묻기만 한다 */
  left: boolean
  /** 모른다고 서버에 알렸다 */
  lost: boolean
  /** 단말기가 승인했다고 한 거래번호 */
  approvedTx: string | null
  reports: Report[]
}
export interface Answers {
  /** 서버가 결과를 받았다. 받은 뒤의 시도 상태는 서버가 정한다 */
  taken(e: Entry, body: PaymentReport, attempt: PaymentAttempt): void
  /** 서버가 받아 주지 않았다. 결과마다 처음 한 번만 알린다 */
  refused(e: Entry, body: PaymentReport): void
}
const AGAIN_MS = [2000, 4000, 8000, 16_000, 30_000]
/** 잠깐 그럴 수 있는 거절과, 그대로 보내서는 소용없어 보이는 거절 */
const SOON_MS = 30_000
const LATER_MS = 10 * 60_000
const PASSING = new Set(['INTERNAL', 'RATE_LIMITED', 'UNAUTHENTICATED'])
const KEEP_MS = 24 * 3600_000

/** 결제 결과는 먼저 여기에 적고, 서버가 받았다고 할 때까지 다시 보낸다. 무엇이라고 거절해도 지우지 않는다 */
export class Ledger {
  private readonly entries = new Map<string, Entry>()
  private ready = false
  private sending = false
  private wake: (() => void) | null = null
  private readonly api: Api
  private readonly db: Db
  private readonly answers: Answers
  /** 기기를 다시 등록해도 잃지 않게 지점마다 적는다 */
  private readonly prefix: string
  constructor(api: Api, db: Db, answers: Answers) {
    this.api = api
    this.db = db
    this.answers = answers
    this.prefix = `pay|${api.base}|${api.identity.current!.storeId}|`
  }
  async load(): Promise<void> {
    for (const [, e] of await this.db.list<Entry>(this.prefix)) this.entries.set(e.attemptId, e)
    for (const e of this.all()) for (const r of e.reports) delete r.until
    await this.forget()
  }
  /** 남은 결과를 보내기 시작한다. 되살릴 화면을 정한 뒤라야 서버의 답을 놓치지 않는다 */
  start(): void {
    this.ready = true
    this.send()
  }
  stop(): void {
    this.ready = false
    this.hurry()
  }
  private async forget(): Promise<void> {
    for (const e of this.all()) {
      if (!e.done || e.reports.length || Date.now() - e.at < KEEP_MS) continue
      this.entries.delete(e.attemptId)
      await this.db.remove(this.prefix + e.attemptId)
    }
  }
  all(): Entry[] {
    return [...this.entries.values()]
  }
  /** 아직 어떻게 됐는지 모르는 것 */
  get open(): Entry[] {
    return this.all().filter(e => !e.done)
  }
  get(attemptId: string): Entry | undefined {
    return this.entries.get(attemptId)
  }
  /** 서버가 아직 못 받은 결과 수 */
  get pending(): number {
    return this.all().reduce((n, e) => n + e.reports.length, 0)
  }
  private async save(e: Entry): Promise<void> {
    this.entries.set(e.attemptId, e)
    await this.db.set(this.prefix + e.attemptId, e)
  }
  async add(e: Pick<Entry, 'attemptId' | 'orderId' | 'amountWon' | 'terminalId'>): Promise<Entry> {
    const entry: Entry = {...e, at: Date.now(), read: false, done: false, left: false, lost: false, approvedTx: null, reports: []}
    await this.save(entry)
    void this.forget()
    return entry
  }
  /** 돈이 나가지 않은 것이 확실하거나, 매니저가 확인해 끝냈다 */
  async end(e: Entry): Promise<void> {
    e.done = true
    await this.save(e)
  }
  async leave(except: Entry | null = null): Promise<void> {
    const mine = this.all().filter(e => !e.left && e !== except)
    for (const e of mine) e.left = true
    for (const e of mine) await this.save(e)
  }
  async report(e: Entry, body: PaymentReport): Promise<void> {
    if (body.result !== 'TIMEOUT') e.read = true
    if (body.result !== 'CARD_READ' && body.result !== 'NO_RESULT') e.done = true
    if (body.result === 'NO_RESULT') e.lost = true
    if (body.result === 'APPROVED') e.approvedTx = body.terminalTxId ?? ''
    e.reports.push({key: newKey('res'), body})
    await this.save(e)
    this.send()
  }
  /** 다시 이어졌다. 기다리지 않고 보낸다 */
  hurry(): void {
    this.wake?.()
  }
  private send(): void {
    if (!this.ready) return
    if (this.sending) return this.hurry()
    this.sending = true
    void this.sendAll()
  }
  private async sendAll(): Promise<void> {
    for (let tries = 0; ; ) {
      const left = this.ready ? this.all().flatMap(e => e.reports.map(r => ({e, r}))) : [], due = left.find(({r}) => !r.until || r.until <= Date.now())
      if (!left.length) return void (this.sending = false)
      if (!due) {
        await this.rest(Math.min(...left.map(({r}) => r.until!)) - Date.now())
        continue
      }
      const {e, r} = due
      try {
        const attempt = await this.api.reportPayment(e.orderId, e.attemptId, r.body, r.key)
        tries = 0
        // 앞서 물려 둔 중간 소식은 뒤의 결과가 닿으면 보낼 까닭이 없다
        e.reports.splice(0, e.reports.indexOf(r) + 1)
        await this.save(e)
        this.answers.taken(e, r.body, attempt)
      } catch (error) {
        if (!(error instanceof ApiError)) {
          await this.rest(AGAIN_MS[Math.min(tries++, AGAIN_MS.length - 1)]!)
          continue
        }
        const first = r.until === undefined, passing = PASSING.has(codeOf(error))
        r.until = Date.now() + (passing ? SOON_MS : LATER_MS)
        console.error('결제 결과를 서버가 받지 않음', error)
        if (first && !passing) this.answers.refused(e, r.body)
      }
    }
  }
  private async rest(ms: number): Promise<void> {
    await new Promise<void>(r => {
      const t = setTimeout(r, ms)
      this.wake = () => (clearTimeout(t), r())
    })
    this.wake = null
  }
}
