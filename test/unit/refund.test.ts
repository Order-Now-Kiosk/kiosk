import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {ulid} from '../../src/bridge/ulid'
import {fakeClock, openShop, pass, settle} from '../fakes/kiosk'

const RESULT = 'POST /v1/refunds/:id/result'
beforeEach(fakeClock)
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
const refund = () => ({refundId: `rfd_${ulid()}`, orderId: `ord_${ulid()}`, status: 'PENDING', amountWon: 3500, terminal: {terminalTxId: 'T1', approvalNo: '30012345', approvedOn: '2026-12-31'}})

describe('매니저가 취소한 결제 돌려주기', () => {
  it('할 일을 적은 뒤에야 알림을 처리한 것으로 친다. 그 사이에 꺼져도 다시 켜면 돌려준다', async () => {
    const a = await openShop(), r = refund(), order: string[] = [], {set} = a.db
    a.db.set = async (key, value) => {
      order.push(key.split('|')[0]!)
      await set(key, value)
    }
    a.bridge.on['terminal.refund'] = () => new Promise(() => {})
    a.server.tell('refund.changed', r)
    await settle()
    expect(order.indexOf('refund')).toBeGreaterThan(-1)
    expect(order.indexOf('refund')).toBeLessThan(order.lastIndexOf('seq'))
    expect(a.server.count(RESULT)).toBe(0)
    a.k.stop()
    delete a.bridge.on['terminal.refund']
    const b = await openShop(a)
    await pass(500)
    expect(b.bridge.of('terminal.refund').map(c => c['refundId'])).toEqual([r.refundId, r.refundId])
    expect(b.server.sent(RESULT).map(c => (c.body as {result: string}).result)).toEqual(['REFUNDED'])
  })
  it('끝낸 것을 또 부탁하면 단말기에는 시키지 않고, 같은 열쇠로 결과만 다시 알린다', async () => {
    const s = await openShop(), r = refund()
    s.server.tell('refund.changed', r)
    await pass(500)
    s.server.tell('refund.changed', r)
    await pass(500)
    expect(s.bridge.count('terminal.refund')).toBe(1)
    const sent = s.server.sent(RESULT)
    expect(sent).toHaveLength(2)
    expect(new Set(sent.map(c => c.headers['idempotency-key'])).size).toBe(1)
  })
  it('서버가 결과를 받지 않아도 잊지 않고, 다시 켜면 다시 알린다', async () => {
    const a = await openShop()
    a.server.fail(RESULT, 'FORBIDDEN')
    a.server.tell('refund.changed', refund())
    await pass(500)
    a.k.stop()
    const b = await openShop(a)
    await pass(500)
    expect(b.server.count(RESULT)).toBe(2)
    expect(b.bridge.count('terminal.refund')).toBe(1)
  })
  it('할 일을 적지 못했으면 그 알림을 넘어가지 않는다. 자리가 나면 거기서부터 다시 받는다', async () => {
    const s = await openShop(), r = refund(), at = s.k.api.keyOf('seq'), before = await s.db.get(at) as number
    s.db.full = 'refund|'
    s.server.tell('refund.changed', r)
    s.server.tell('stock.changed', {targetKey: 'item:ame', soldOut: true})
    await pass(1000)
    expect(await s.db.get(at)).toBe(before)
    expect(s.bridge.count('terminal.refund')).toBe(0)
    // 그 사이의 다른 알림은 그대로 듣는다
    expect(s.k.s.sold.has('item:ame')).toBe(true)
    s.db.full = null
    await pass(10_000)
    expect(s.bridge.of('terminal.refund').map(c => c['refundId'])).toEqual([r.refundId])
    expect(await s.db.get(at)).toBeGreaterThan(before + 1)
  })
  it('끈 키오스크는 더 시키지 않는다. 다시 켠 것이 이어서 한 번만 한다', async () => {
    const a = await openShop()
    a.bridge.lose('terminal.refund')
    a.server.tell('refund.changed', refund())
    await settle()
    a.k.stop()
    delete a.bridge.on['terminal.refund']
    const b = await openShop(a)
    await pass(25_000)
    expect([b.bridge.count('terminal.refund'), b.server.count(RESULT)]).toEqual([2, 1])
  })
  it('돌려줬는지 모르는 채로 단말기가 없어지면 못 돌려줬다고 하지 않는다', async () => {
    const s = await openShop()
    s.bridge.lose('terminal.refund')
    s.server.tell('refund.changed', refund())
    await settle()
    s.bridge.change({terminal: {status: 'NONE', terminalId: null, supportsInquiry: false} as never})
    await pass(25_000)
    expect(s.server.count(RESULT)).toBe(0)
  })
})
