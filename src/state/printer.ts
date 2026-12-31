import type {Order} from '../api/schema'
import type {Kiosk} from './kiosk'
import {placeOf} from './words'

const KEEP = 20
const now = () => new Intl.DateTimeFormat('sv-SE', {timeZone: 'Asia/Seoul', dateStyle: 'short', timeStyle: 'short'}).format(new Date())

/** 번호표와 그 아래에 이어 찍는 영수증 */
export class Printer {
  private readonly k: Kiosk
  constructor(k: Kiosk) {
    this.k = k
  }
  /** 주문마다 한 번만 찍는다. NONE 은 이미 찍은 것 */
  async print(order: Order, again = false): Promise<'PRINTED' | 'FAILED' | 'NONE'> {
    const {bridge, api, db} = this.k, done = (await db.get<string[]>('printed')) ?? []
    if (!order.ticket || (!again && done.includes(order.orderId))) return 'NONE'
    try {
      await bridge.send('printer.ticket', {
        orderId: order.orderId, number: order.ticket.number, storeName: order.storeLabel, counter: order.ticket.counter, fulfillmentLabel: placeOf(order.fulfillment),
        lines: order.lines.map(l => ({label: l.name, detail: l.easyOptionLabels.join(' · ') || null, quantity: l.quantity})),
        totalWon: order.totalWon, printedAt: now(),
      })
    } catch (e) {
      console.warn('번호표', e)
      return 'FAILED'
    }
    await db.set('printed', [...done, order.orderId].slice(-KEEP))
    // 영수증이 늦거나 안 나와도 번호표는 이미 나왔다
    void api.receipt(order.orderId).then(r => bridge.send('printer.receipt', r)).catch(e => console.warn('영수증', e))
    return 'PRINTED'
  }
}
