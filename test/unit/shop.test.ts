import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {FakeServer} from '../fakes/server'
import {fakeClock, openShop, pass, settle, toPay} from '../fakes/kiosk'

beforeEach(fakeClock)
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
const AME = {itemId: 'ame', options: {temp: ['ice'], size: ['m']}, quantity: 1}, LATTE = {...AME, itemId: 'latte'}
const CHANGE = 'POST /v1/carts/:id/commands', ORDER = 'POST /v1/orders', PAY = 'POST /v1/orders/:id/payments', CLAIM = 'POST /v1/handoff-codes/claim'
const QR = {text: 'ON1/coffee/AAAAAAAAAAAAAAAAAAAAAA'}

describe('한 번에 1개까지인 메뉴', () => {
  const only = async () => {
    const server = new FakeServer()
    server.catalog.items.find(i => i.itemId === 'ame')!.maxQuantity = 1
    const s = await openShop({server})
    s.k.act('start', 'TAKEOUT')
    await settle()
    return s
  }
  it('고르는 화면에서 + 를 눌러도 1개다', async () => {
    const {k} = await only()
    k.act('item', 'ame')
    k.act('inc', 'draft')
    expect(k.s.draft!.quantity).toBe(1)
  })
  it('담은 뒤와 주문 확인에서 + 를 눌러도 서버에 보내지 않는다', async () => {
    const {k, server} = await only()
    await k.cart.add([AME])
    const {lineId} = k.s.cart.lines[0]!, sent = server.count(CHANGE)
    k.act('inc', lineId)
    k.act('review')
    k.act('inc', lineId)
    await settle()
    expect([k.s.cart.itemCount, server.count(CHANGE)]).toEqual([1, sent])
  })
  it('같은 것을 다시 담으면 그대로 1개이고, 몇 개까지인지 맞게 말한다', async () => {
    const {k} = await only()
    await k.cart.add([AME])
    expect(await k.cart.add([AME])).toBe(false)
    expect([k.s.cart.itemCount, k.s.cart.totalWon]).toEqual([1, 3500])
    expect(k.s.toast?.title).toBe('아메리카노는 1잔까지 담을 수 있어요')
  })
})

describe('담은 메뉴의 품절', () => {
  it('알림이 오기 전에 결제하러 가도 단말기에 금액이 가지 않고, 빼고 알린다', async () => {
    const {k, server, bridge} = await openShop()
    k.act('start', 'TAKEOUT')
    await settle()
    await k.cart.add([AME])
    await k.cart.add([LATTE])
    server.soldOut.add('item:latte')
    k.act('review')
    k.act('pay')
    await pass(1000)
    expect([server.count(ORDER), bridge.count('terminal.request')]).toEqual([1, 0])
    expect([k.s.screen, k.s.cart.lines.map(l => l.itemId)]).toEqual(['review', ['ame']])
    expect(k.s.dialog).toMatchObject({k: 'msg', title: expect.stringContaining('방금 다 팔렸어요')})
    k.act('close')
    k.act('pay')
    await settle()
    expect(bridge.of('terminal.request').map(r => r.amountWon)).toEqual([3500])
  })
  it('주문을 만든 뒤 카드를 기다리기 직전에 다 팔려도 같다', async () => {
    const s = await openShop(), {k, server, bridge} = s
    server.next.set(PAY, () => (server.soldOut.add('item:ame'), {status: 409, body: {code: 'SOLD_OUT', message: '', requestId: 'r', diffs: []}}))
    await toPay(s)
    await pass(1000)
    expect([server.count(PAY), bridge.count('terminal.request'), k.s.cart.lines.length]).toEqual([1, 0, 0])
    expect(k.s.dialog).toMatchObject({k: 'msg', title: expect.stringContaining('방금 다 팔렸어요')})
  })
  it('카드를 기다리는 중이면 거두고, 남은 것의 금액으로 다시 받는다', async () => {
    const s = await openShop(), {k, server, bridge} = s
    k.act('start', 'TAKEOUT')
    await settle()
    await k.cart.add([LATTE])
    await k.cart.add([AME])
    k.act('review')
    k.act('pay')
    await settle()
    server.soldOut.add('item:latte')
    server.tell('stock.changed', {targetKey: 'item:latte', soldOut: true})
    await pass(1000)
    expect([bridge.count('terminal.cancel'), k.s.screen]).toEqual([1, 'review'])
    k.act('close')
    k.act('pay')
    await settle()
    expect(bridge.of('terminal.request').at(-1)).toMatchObject({amountWon: 3500})
  })
})

describe('휴대폰 주문 받기를 끈 매장', () => {
  it('읽는 창과 태그를 끄고 QR코드를 대도 받지 않는다. 다시 켜면 돌아온다', async () => {
    const {k, server, bridge} = await openShop()
    bridge.change({nfc: 'READY'})
    await pass(500)
    k.act('nfc')
    expect(k.s.dialog).toMatchObject({tap: true})
    server.tell('flags.changed', {...server.capabilities, handoff: false})
    await pass(500)
    expect([k.s.dialog, bridge.of('qr.set').at(-1), bridge.of('nfc.set').at(-1)]).toEqual([null, {on: false}, {url: null}])
    bridge.emit('qr.scanned', QR)
    await settle()
    expect([server.count(CLAIM), k.s.screen, k.s.dialog]).toEqual([0, 'idle', null])
    server.tell('flags.changed', server.capabilities)
    await pass(500)
    expect([bridge.of('qr.set').at(-1), bridge.of('nfc.set').at(-1)!.url]).toEqual([{on: true}, expect.stringContaining('https://')])
    bridge.emit('qr.scanned', QR)
    await settle()
    expect([server.count(CLAIM), k.s.phone]).toEqual([1, true])
  })
})

describe('결제하기 직전에 멈춘 매장', () => {
  it.each([
    ['주문을 만들 때', ORDER, false],
    ['카드를 기다리기 직전', PAY, false],
    ['현금을 부를 때', PAY, true],
  ])('%s: 주문을 받지 않는다고 말하고 단말기에 금액이 가지 않는다', async (_, call, cash) => {
    const s = await openShop(), {k, server, bridge} = s
    if (cash) bridge.change({terminal: {status: 'NONE', terminalId: null, supportsInquiry: false, supportsCancelByReference: false}})
    server.next.set(call, () => (server.closed = true, {status: 409, body: {code: 'STORE_CLOSED', message: '', requestId: 'r'}}))
    await toPay(s)
    if (cash) {
      k.act('cash')
      k.act('cashcall')
    }
    await pass(1000)
    expect([server.count(call), bridge.count('terminal.request'), k.s.screen]).toEqual([1, 0, 'idle'])
    expect(k.s.dialog).toMatchObject({k: 'msg', title: '지금은 주문을 받지 않아요'})
  })
})
