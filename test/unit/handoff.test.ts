import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {Res} from '../../src/api/transport'
import {fakeClock, openShop, pass, settle, type Shop} from '../fakes/kiosk'

const CLAIM = 'POST /v1/handoff-codes/claim', RELEASE = 'POST /v1/handoffs/:id/release', QR = {text: 'ON1/coffee/AAAAAAAAAAAAAAAAAAAAAA'}
const AME = {itemId: 'ame', options: {temp: ['ice'], size: ['m']}, quantity: 1}
beforeEach(fakeClock)
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
/** 서버는 받았는데 답이 늦는다. 돌려준 것을 부르면 그때 답이 온다 */
function slow(s: Shop): () => Promise<void> {
  let answer = () => {}
  s.server.next.set(CLAIM, req => {
    const res = (s.server as unknown as {handle(r: typeof req): Res}).handle(req)
    return new Promise(r => (answer = () => r(res)))
  })
  return async () => {
    answer()
    await pass(500)
  }
}
async function atMenu(): Promise<Shop> {
  const s = await openShop()
  s.k.act('start', 'TAKEOUT')
  await settle()
  return s
}

describe('QR코드의 답이 늦을 때', () => {
  it('첫 화면에 그대로 있으면 받아서 카드 화면으로 간다', async () => {
    const s = await openShop(), answer = slow(s)
    s.bridge.emit('qr.scanned', QR)
    await settle()
    expect(s.k.s.screen).toBe('idle')
    await answer()
    expect(s.k.s).toMatchObject({screen: 'card', phone: true, cart: {itemCount: 1}})
    expect(s.bridge.attempt.amountWon).toBe(s.k.s.cart.totalWon)
  })
  it('그 사이에 옵션을 고르고 있으면 휴대폰으로 돌려보내고, 고르던 것은 그대로 담긴다', async () => {
    const s = await atMenu(), answer = slow(s)
    s.bridge.emit('qr.scanned', QR)
    await settle()
    s.k.act('item', 'ame')
    s.k.act('opt', 'size:l')
    await answer()
    expect(s.server.sent(RELEASE).map(c => c.body)).toEqual([{by: 'KIOSK'}])
    expect(s.k.s).toMatchObject({screen: 'option', phone: false, draft: {itemId: 'ame', options: {size: ['l']}}})
    expect(s.k.s.dialog ?? s.k.s.toast).toMatchObject({title: '지금 고르던 주문이 있어요'})
    s.k.act('close')
    s.k.act('add')
    await pass(500)
    expect(s.k.s.cart).toMatchObject({itemCount: 1, fulfillment: 'TAKEOUT', lines: [{itemId: 'ame'}]})
  })
  it('그 사이에 담은 것도 잃지 않는다', async () => {
    const s = await atMenu(), answer = slow(s)
    s.bridge.emit('qr.scanned', QR)
    await settle()
    const added = s.k.cart.add([AME])
    await answer()
    expect(await added).toBe(true)
    expect(s.server.count(RELEASE)).toBe(1)
    expect(s.k.s).toMatchObject({phone: false, cart: {itemCount: 1, lines: [{itemId: 'ame'}]}})
  })
  it('그 사이에 손님이 바뀌었으면 다음 손님 화면에 아무것도 보이지 않는다', async () => {
    const s = await atMenu(), answer = slow(s)
    s.bridge.emit('qr.scanned', QR)
    await settle()
    s.k.reset('HOME')
    await answer()
    expect(s.k.s).toMatchObject({screen: 'idle', phone: false, dialog: null, toast: null, cart: {itemCount: 0}})
    expect(s.server.count(RELEASE)).toBe(1)
  })
})

describe('돌려보내는 사이에 손님이 바뀔 때', () => {
  it('앞 손님의 까닭을 다음 손님에게 보이지 않는다', async () => {
    const s = await openShop()
    s.k.act('start', 'TAKEOUT')
    await settle()
    const claimed = s.server.hold(CLAIM)
    s.bridge.emit('qr.scanned', QR)
    await settle()
    s.k.act('item', 'ame')
    const renewed = s.server.hold('POST /v1/sessions')
    claimed()
    await settle()
    s.k.reset('HOME')
    s.k.act('start', 'DINE_IN')
    await settle()
    renewed()
    await settle()
    expect([s.k.s.screen, s.k.s.dialog, s.k.s.toast]).toEqual(['menu', null, null])
  })
})

describe('QR코드의 답을 못 들었을 때', () => {
  it('처음으로 갔으면, 다시 이어져도 앞 손님의 주문을 새 손님에게 붙이지 않는다', async () => {
    const s = await atMenu()
    s.server.down = true
    s.bridge.emit('qr.scanned', QR)
    await pass(6000)
    s.k.reset('HOME')
    await pass(10_000)
    s.server.down = false
    await pass(20_000)
    expect(s.server.count(CLAIM)).toBe(0)
    expect(s.k.s).toMatchObject({screen: 'idle', offline: false, phone: false})
  })
  it('넘어왔는지 모르는 채로 다른 것을 담아도, 담은 것이 사라지지 않는다', async () => {
    const s = await atMenu()
    for (let n = 0; n < 3; n++) {
      s.server.loseAnswer(CLAIM)
      if (!n) s.bridge.emit('qr.scanned', QR)
      await pass(n ? 3000 : 900)
    }
    expect(s.k.s.phone).toBe(false)
    expect(await s.k.cart.add([AME])).toBe(true)
    expect(s.k.s.cart).toMatchObject({itemCount: 1, lines: [{itemId: 'ame'}]})
  })
})

describe('휴대폰을 계속 대고 있을 때', () => {
  const other = {text: 'ON1/coffee/BBBBBBBBBBBBBBBBBBBBBB'}
  async function taken(): Promise<Shop> {
    const s = await openShop()
    s.bridge.emit('qr.scanned', QR)
    await pass(500)
    expect(s.k.s).toMatchObject({screen: 'card', phone: true})
    return s
  }
  it('받은 QR코드가 또 읽혀도 번호를 가리거나 다시 받지 않는다', async () => {
    const s = await taken()
    s.bridge.read()
    s.bridge.finish('APPROVED')
    await pass(1000)
    expect(s.k.s).toMatchObject({screen: 'done', take: 'card'})
    s.bridge.emit('qr.scanned', QR)
    await settle()
    expect(s.k.s).toMatchObject({screen: 'done', dialog: null, toast: null})
    s.bridge.takeCard()
    await settle()
    s.bridge.emit('qr.scanned', QR)
    await pass(500)
    expect(s.k.s).toMatchObject({screen: 'done', dialog: null, toast: null, phone: true})
    expect(s.server.count(CLAIM)).toBe(1)
  })
  it('다른 방법을 고르는 동안에도 조용히 지나가고, 다른 QR코드면 까닭을 말한다', async () => {
    const s = await taken()
    s.k.act('pay')
    await pass(500)
    expect(s.k.s.screen).toBe('pay')
    s.bridge.emit('qr.scanned', QR)
    await settle()
    expect([s.k.s.dialog, s.k.s.toast]).toEqual([null, null])
    s.bridge.emit('qr.scanned', other)
    await settle()
    expect(s.k.s.dialog ?? s.k.s.toast).toMatchObject({title: '지금 고르던 주문이 있어요'})
  })
  it('손님이 바뀐 뒤에 또 대면 서버에 묻는다', async () => {
    const s = await taken()
    s.k.reset('HOME')
    await pass(500)
    s.bridge.emit('qr.scanned', QR)
    await pass(500)
    expect(s.server.count(CLAIM)).toBe(2)
  })
})
