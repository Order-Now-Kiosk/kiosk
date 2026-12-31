import type {Order} from '../api/schema'
import type {Kiosk} from './kiosk'
import {placeOf} from './words'

const now = () => new Intl.DateTimeFormat('sv-SE', {timeZone: 'Asia/Seoul', dateStyle: 'short', timeStyle: 'short'}).format(new Date())

/** 번호표와 그 아래에 이어 찍는 영수증 */
export class Printer {
  private readonly k: Kiosk
  constructor(k: Kiosk) {
    this.k = k
  }
  /** 같은 id 로 다시 시키면 기기는 또 찍지 않고 처음 답을 돌려준다 */
  async print(order: Order, id: string): Promise<boolean> {
    const {bridge, api} = this.k
    if (!order.ticket) return false
    try {
      await bridge.send('printer.ticket', {
        orderId: order.orderId, number: order.ticket.number, storeName: order.storeLabel, counter: order.ticket.counter, fulfillmentLabel: placeOf(order.fulfillment),
        lines: order.lines.map(l => ({label: l.name, detail: l.easyOptionLabels.join(' · ') || null, quantity: l.quantity})),
        totalWon: order.totalWon, printedAt: now(),
      }, id)
    } catch (e) {
      console.warn('번호표', e)
      return false
    }
    // 영수증이 늦거나 안 나와도 번호표는 이미 나왔다
    void api.receipt(order.orderId).then(r => bridge.send('printer.receipt', r, `${id}_receipt`)).catch(e => console.warn('영수증', e))
    return true
  }
}
