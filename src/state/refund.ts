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
  done: {result: 'REFUNDED' | 'REJECTED'; terminalTxId: string | null} | null
  /** 서버가 결과를 받았다 */
  told: boolean
}

/** 매니저가 취소한 결제를 단말기로 돌려준다. 할 일부터 적고, 도중에 꺼지면 켜졌을 때 이어서 한다 */
export class Refunds {
  private readonly doing = new Set<string>()
  private readonly k: Kiosk
  constructor(k: Kiosk) {
    this.k = k
  }
  private get prefix() {
    return `${this.k.api.keyOf('refund')}|`
  }
  /** 적은 뒤에 돌아온다. 돌려주는 일은 뒤에서 한다 */
  async take(request: RefundRequest): Promise<void> {
    const {db} = this.k, at = this.prefix + request.refundId, known = await db.get<Job>(at), job = known ?? {request, key: newKey('rfd'), at: Date.now(), done: null, told: false}
    if (!known) await db.set(at, job)
    void this.give(job)
  }
  /** 지난번에 끝내지 못한 것 */
  async resume(): Promise<void> {
    for (const [at, job] of await this.k.db.list<Job>(this.prefix)) {
      if (!job.told) void this.give(job)
      else if (Date.now() - job.at > KEEP_MS) await this.k.db.remove(at)
    }
  }
  private async give(job: Job): Promise<void> {
    const {refundId} = job.request, {db, api} = this.k, at = this.prefix + refundId
    if (this.doing.has(refundId)) return
    this.doing.add(refundId)
    try {
      if (!job.done) await db.set(at, (job = {...job, done: await this.ask(job.request)}))
      if (await this.report(() => api.reportRefund(refundId, job.done!, job.key))) await db.set(at, {...job, told: true})
    } finally {
      this.doing.delete(refundId)
    }
  }
  /** 서버가 받을 때까지 같은 열쇠로 다시 보낸다. 거절하면 적어 둔 채로 두고 다시 켜졌을 때 또 보낸다 */
  private async report(send: () => Promise<unknown>): Promise<boolean> {
    for (;;) {
      try {
        await send()
        return true
      } catch (e) {
        if (e instanceof ApiError && e.code !== 'INTERNAL') return console.error('환불 결과를 서버가 받지 않음', e), false
        await new Promise(r => setTimeout(r, AGAIN_MS))
      }
    }
  }
  /** 단말기가 다른 결제를 받는 중이면 끝날 때까지 기다린다. 단말기가 없는 기기면 매니저가 직접 돌려주게 한다 */
  private async ask({refundId, amountWon, terminal}: RefundRequest): Promise<Job['done']> {
    for (;;) {
      try {
        const r = await this.k.bridge.send('terminal.refund', {refundId, ...terminal, amountWon})
        return {result: r.refunded ? 'REFUNDED' : 'REJECTED', terminalTxId: r.terminalTxId}
      } catch (e) {
        if ((e instanceof BridgeError && e.code === 'UNSUPPORTED') || this.k.hello?.terminal.status === 'NONE') return {result: 'REJECTED', terminalTxId: null}
        await new Promise(r => setTimeout(r, AGAIN_MS))
      }
    }
  }
}
