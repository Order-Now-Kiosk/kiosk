import {ApiError, newKey, type RefundRequest} from '../api'
import {BridgeError} from '../bridge/types'
import type {Kiosk} from './kiosk'

const AGAIN_MS = 10_000
interface Done {
  result: 'REFUNDED' | 'REJECTED'
  terminalTxId: string | null
  key: string
}

/** 매니저가 취소한 결제를 단말기로 돌려준다. 결과는 적어 두고 서버에 알려서, 도중에 꺼져도 두 번 돌려주지 않는다 */
export class Refunds {
  private readonly doing = new Set<string>()
  private readonly k: Kiosk
  constructor(k: Kiosk) {
    this.k = k
  }
  async give({refundId, amountWon, terminal}: RefundRequest): Promise<void> {
    if (this.doing.has(refundId)) return
    this.doing.add(refundId)
    const {db, api} = this.k, at = `${api.keyOf('refund')}|${refundId}`
    try {
      let done = await db.get<Done>(at)
      if (!done) await db.set(at, (done = {...(await this.ask(refundId, {...terminal, amountWon})), key: newKey('rfd')}))
      await this.report(() => api.reportRefund(refundId, {result: done.result, terminalTxId: done.terminalTxId}, done.key))
      await db.remove(at)
    } finally {
      this.doing.delete(refundId)
    }
  }
  /** 서버가 받을 때까지 같은 열쇠로 다시 보낸다 */
  private async report(send: () => Promise<unknown>): Promise<void> {
    for (;;) {
      try {
        return void (await send())
      } catch (e) {
        if (e instanceof ApiError && e.code !== 'INTERNAL') return console.error('환불 결과를 서버가 받지 않음', e)
        await new Promise(r => setTimeout(r, AGAIN_MS))
      }
    }
  }
  /** 단말기가 다른 결제를 받는 중이면 끝날 때까지 기다린다 */
  private async ask(refundId: string, body: RefundRequest['terminal'] & {amountWon: number}): Promise<Omit<Done, 'key'>> {
    for (;;) {
      try {
        const r = await this.k.bridge.send('terminal.refund', {refundId, ...body})
        return {result: r.refunded ? 'REFUNDED' : 'REJECTED', terminalTxId: r.terminalTxId}
      } catch (e) {
        if (e instanceof BridgeError && e.code === 'UNSUPPORTED') return {result: 'REJECTED', terminalTxId: null}
        await new Promise(r => setTimeout(r, AGAIN_MS))
      }
    }
  }
}
