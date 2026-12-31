import {ApiError, newKey, type RefundRequest} from '../api'
import {BridgeError} from '../bridge/types'
import type {Kiosk} from './kiosk'

const AGAIN_MS = 10_000
/** 끝낸 것도 이만큼 기억한다. 같은 부탁이 또 와도 두 번 돌려주지 않는다 */
const KEEP_MS = 30 * 24 * 3600_000

interface Job {
  request: RefundRequest
  key: string
  at: number
  /** 단말기에 시켰다 */
  asked: boolean
  done: {result: 'REFUNDED' | 'REJECTED'; terminalTxId: string | null} | null
  /** 서버가 결과를 받았다 */
  told: boolean
}
const isJob = (j: Job) => typeof j?.request?.refundId === 'string' && typeof j.key === 'string'

/** 매니저가 취소한 결제를 단말기로 돌려준다. 할 일부터 적고, 도중에 꺼지면 켜졌을 때 이어서 한다 */
export class Refunds {
  private readonly doing = new Set<string>()
  private stopped = false
  private readonly k: Kiosk
  constructor(k: Kiosk) {
    this.k = k
  }
  private get prefix() {
    return `${this.k.api.keyOf('refund')}|`
  }
  stop(): void {
    this.stopped = true
  }
  /** 적은 뒤에 돌아온다. 돌려주는 일은 뒤에서 한다 */
  async take(request: RefundRequest): Promise<void> {
    const {db} = this.k, at = this.prefix + request.refundId, known = await db.get<Job>(at), job = known ?? {request, key: newKey('rfd'), at: Date.now(), asked: false, done: null, told: false}
    if (!known) await db.set(at, job)
    void this.give(job)
  }
  /** 지난번에 끝내지 못한 것 */
  async resume(): Promise<void> {
    this.stopped = false
    for (const [at, job] of await this.k.db.list<Job>(this.prefix)) {
      if (!isJob(job)) console.error('모양이 다른 옛 기록은 건너뜀', at)
      else if (!job.told) void this.give(job)
      else if (Date.now() - job.at > KEEP_MS) await this.k.db.remove(at)
    }
  }
  private async give(job: Job): Promise<void> {
    const {refundId} = job.request, {api, hello} = this.k, NO = {result: 'REJECTED', terminalTxId: null} as const
    if (this.doing.has(refundId)) return
    this.doing.add(refundId)
    try {
      if (!job.done) {
        // 단말기가 없는 기기면 매니저가 직접 돌려주게 한다. 이미 시킨 뒤에 없어졌으면 돌려줬는지 모르는 것이라 돌아올 때까지 묻는다
        const never = !job.asked && hello?.terminal.status === 'NONE'
        if (!never) await this.save((job = {...job, asked: true}))
        const done = never ? NO : await this.until(() => this.ask(job.request))
        if (!done) return
        await this.save((job = {...job, done}))
      }
      if (await this.until(() => this.report(() => api.reportRefund(refundId, job.done!, job.key)))) await this.save({...job, told: true})
    } finally {
      this.doing.delete(refundId)
    }
  }
  /** 적지 못해도 하던 일은 끝까지 한다. 다시 켜져 또 시켜도 단말기가 refundId 로 두 번 돌려주지 않는다 */
  private save(job: Job): Promise<void> {
    return this.k.db.set(this.prefix + job.request.refundId, job).catch(e => console.error('환불 기록', e))
  }
  /** 답이 나올 때까지 한다. 꺼지면 그만두고, 다시 켜진 것이 이어서 한다 */
  private async until<T>(job: () => Promise<T | null>): Promise<T | null> {
    while (!this.stopped) {
      const answer = await job()
      if (answer !== null) return answer
      await new Promise(r => setTimeout(r, AGAIN_MS))
    }
    return null
  }
  /** 같은 열쇠로 보낸다. 서버가 거절하면 적어 둔 채로 두고 다시 켜졌을 때 또 보낸다 */
  private async report(send: () => Promise<unknown>): Promise<boolean | null> {
    try {
      await send()
      return true
    } catch (e) {
      if (!(e instanceof ApiError) || e.code === 'INTERNAL') return null
      console.error('환불 결과를 서버가 받지 않음', e)
      return false
    }
  }
  /** 단말기가 다른 결제를 받는 중이거나 답이 없으면 null 이고, 나중에 다시 시킨다 */
  private async ask({refundId, amountWon, terminal}: RefundRequest): Promise<Job['done']> {
    try {
      const r = await this.k.bridge.send('terminal.refund', {refundId, ...terminal, amountWon})
      return {result: r.refunded ? 'REFUNDED' : 'REJECTED', terminalTxId: r.terminalTxId}
    } catch (e) {
      return e instanceof BridgeError && e.code === 'UNSUPPORTED' ? {result: 'REJECTED', terminalTxId: null} : null
    }
  }
}
