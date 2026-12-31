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

describe('AC-14e: 주문을 받지 않을 때', () => {
  const SEOUL_NOON = '2026-12-31T03:00:00.000Z'
  it('멈추면 손님이 누르지 않아도 첫 화면이 바뀌고, 다시 받으면 저절로 돌아온다', async () => {
    const {k, server} = await openShop()
    server.accepts('STORE_PAUSED')
    await settle()
    expect([k.s.screen, k.s.closed]).toEqual(['closed', '계산대에서 도와드릴게요.'])
    server.accepts(null)
    await settle()
    expect([k.s.screen, k.s.closed]).toEqual(['idle', null])
  })
  it('켤 때와 새로고침한 뒤에도 같고, 알림을 놓쳤으면 60초 안에 맞춘다', async () => {
    const server = new FakeServer()
    server.accepting = {open: false, reason: 'STORE_PAUSED', nextOpenAt: null}
    const {k} = await openShop({server})
    expect(k.s.screen).toBe('closed')
    server.accepting = {open: true, reason: null, nextOpenAt: null}
    await pass(61_000)
    expect(k.s.screen).toBe('idle')
  })
  it('답에 이 값이 없으면 가진 값을 그대로 둔다', async () => {
    const {k, server} = await openShop()
    const silent = () => Object.assign(server, {accepting: undefined})
    silent()
    await pass(61_000)
    expect(k.s.screen).toBe('idle')
    server.accepts('STORE_PAUSED')
    await settle()
    silent()
    await pass(61_000)
    expect(k.s.screen).toBe('closed')
  })
  it('오래 끊겼다 다시 붙으면 바로 다시 묻는다', async () => {
    const {k, server} = await openShop()
    server.cut()
    await pass(2000)
    server.accepting = {open: false, reason: 'STORE_PAUSED', nextOpenAt: null}
    server.down = false
    await pass(12_000)
    expect(k.s.screen).toBe('closed')
  })
  it.each([
    ['OUT_OF_HOURS', '2026-12-31T23:00:00.000Z', '내일 오전 8시에 열어요.'],
    ['OUT_OF_HOURS', '2026-12-31T08:30:00.000Z', '오후 5시 30분에 열어요.'],
    ['CLOSED_DATE', '2027-01-02T23:00:00.000Z', '1월 3일 오전 8시에 열어요.'],
    ['CLOSED_DATE', null, '계산대에서 도와드릴게요.'],
    ['DEVICE_PAUSED', null, '계산대에서 도와드릴게요.'],
  ] as const)('%s, 여는 때 %s: “%s”', async (reason, next, words) => {
    const {k, server} = await openShop()
    vi.setSystemTime(Date.parse(SEOUL_NOON))
    server.accepts(reason, next)
    await settle()
    expect(k.s.closed).toBe(words)
  })
  it('자정이 지나면 ‘내일’이라고 하지 않는다', async () => {
    const {k, server} = await openShop()
    vi.setSystemTime(Date.parse('2026-12-31T14:59:30.000Z'))
    server.accepts('OUT_OF_HOURS', '2026-12-31T23:00:00.000Z')
    await settle()
    expect(k.s.closed).toBe('내일 오전 8시에 열어요.')
    await pass(61_000)
    expect(k.s.closed).toBe('오전 8시에 열어요.')
  })
  it('태그를 비우고, QR코드 읽는 창과 글자 크기 추천을 끈다. 돌아오면 다시 켠다', async () => {
    const recommend = vi.fn(async () => 3 as const), {k, server, bridge} = await openShop({recommend})
    bridge.change({nfc: 'READY'})
    await pass(500)
    server.accepts('STORE_PAUSED')
    await pass(1500)
    expect([bridge.of('nfc.set').at(-1), bridge.of('qr.set').at(-1), bridge.of('led.set').at(-1)]).toEqual([{url: null}, {on: false}, {target: 'NONE', mode: 'OFF'}])
    recommend.mockClear()
    bridge.emit('qr.scanned', QR)
    server.tell('handoff.pending', {handoffId: 'hof_00000000000000000000000001', connectRef: 'c', itemCount: 1, totalWon: 1, expiresAt: ''})
    await pass(5000)
    expect([recommend.mock.calls.length, server.count(CLAIM), server.count('POST /v1/handoffs/:id/decline'), k.s.screen]).toEqual([0, 0, 1, 'closed'])
    server.accepts(null)
    await pass(2000)
    expect([bridge.of('nfc.set').at(-1)!.url, bridge.of('qr.set').at(-1)]).toEqual([expect.stringContaining('https://'), {on: true}])
    expect(recommend).toHaveBeenCalled()
  })
  it('주문하던 손님은 가리지 않고, 처음으로 돌아올 때 바꾼다', async () => {
    const {k, server} = await openShop()
    k.act('start', 'TAKEOUT')
    await settle()
    await k.cart.add([AME])
    server.accepts('STORE_PAUSED')
    await settle()
    expect([k.s.screen, k.s.cart.itemCount]).toEqual(['menu', 1])
    k.reset('HOME')
    expect(k.s.screen).toBe('closed')
  })
  it('카드를 기다리는 중에 닫혀도 그 결제는 끝까지 한다', async () => {
    const s = await openShop(), {k, server, bridge} = s
    await toPay(s)
    server.accepts('OUT_OF_HOURS', '2026-12-31T23:00:00.000Z')
    await settle()
    bridge.read()
    bridge.finish('APPROVED')
    await pass(1000)
    expect([k.s.screen, bridge.count('terminal.cancel')]).toEqual(['done', 0])
  })
  it('늦게 온 상태의 답이 그 사이에 온 알림을 되돌리지 않는다', async () => {
    const {k, server} = await openShop()
    let answer = () => {}
    const old = {status: 200, body: {serverTime: new Date().toISOString(), baseLevel: 1, catalogVersion: k.menu.catalog.catalogVersion, layoutVersion: k.s.layout!.layoutVersion, capabilities: server.capabilities, accepting: server.accepting, voice: null}}
    server.next.set('POST /v1/devices/:id/heartbeat', async () => (await new Promise<void>(r => (answer = r)), old))
    await pass(60_000)
    server.accepts('STORE_PAUSED')
    await settle()
    answer()
    await settle()
    expect(k.s.screen).toBe('closed')
  })
  it('알림보다 먼저 누른 손님에게도 같은 화면을 보이고, 까닭은 다시 물어서 적는다', async () => {
    const {k, server} = await openShop()
    vi.setSystemTime(Date.parse(SEOUL_NOON))
    server.accepting = {open: false, reason: 'OUT_OF_HOURS', nextOpenAt: '2026-12-31T23:00:00.000Z'}
    k.act('start', 'TAKEOUT')
    await settle()
    expect([k.s.screen, k.s.closed, k.s.dialog]).toEqual(['closed', '내일 오전 8시에 열어요.', null])
  })
  it.each([
    ['주문을 만들 때', ORDER, false],
    ['카드를 기다리기 직전', PAY, false],
    ['현금을 부를 때', PAY, true],
  ])('%s 매장이 멈췄으면 같은 화면이 나오고 단말기에 금액이 가지 않는다', async (_, call, cash) => {
    const s = await openShop(), {k, server, bridge} = s
    if (cash) bridge.change({terminal: {status: 'NONE', terminalId: null, supportsInquiry: false, supportsCancelByReference: false}})
    server.next.set(call, () => {
      server.accepting = {open: false, reason: 'STORE_PAUSED', nextOpenAt: null}
      return {status: 409, body: {code: 'STORE_CLOSED', message: '', requestId: 'r'}}
    })
    await toPay(s)
    if (cash) {
      k.act('cash')
      k.act('cashcall')
    }
    await pass(1000)
    expect([server.count(call), bridge.count('terminal.request'), k.s.screen, k.s.dialog]).toEqual([1, 0, 'closed', null])
  })
  it('화면을 낮춘 채 떠났으면 다음 손님을 위해 되돌린다', async () => {
    const {k, server} = await openShop()
    server.accepts('STORE_PAUSED')
    await settle()
    k.act('low')
    await pass(61_000)
    expect([k.s.screen, k.s.low]).toEqual(['closed', false])
  })
  it('직원을 불러도 “이어서 주문하시면 돼요”라고 하지 않는다', async () => {
    const {k, server} = await openShop()
    server.accepts('STORE_PAUSED')
    await settle()
    k.act('staff')
    await settle()
    server.tell('help.changed', {helpId: server.helpId, kind: 'HELP', status: 'DONE', customerLeft: false})
    await settle()
    expect([k.s.help, k.s.toast]).toEqual([null, {title: '도움이 끝났어요', text: ''}])
  })
})

describe('AC-14f: 이 키오스크만 멈췄을 때', () => {
  it('주문하던 손님은 결제하고 번호까지 받고, 끝나면 화면이 바뀐다', async () => {
    const s = await openShop(), {k, server, bridge} = s
    k.act('start', 'TAKEOUT')
    await settle()
    server.accepts('DEVICE_PAUSED')
    await k.cart.add([AME])
    k.act('review')
    k.act('pay')
    await settle()
    bridge.read()
    bridge.finish('APPROVED')
    await pass(1000)
    expect([k.s.screen, k.s.order!.ticket!.number]).toEqual(['done', 101])
    bridge.takeCard()
    await settle()
    bridge.emit('printer.taken', {orderId: k.s.order!.orderId})
    await pass(16_000)
    expect(k.s.screen).toBe('closed')
  })
})

describe('AC-15d: 따로 쉬는 날', () => {
  it('다음에 여는 때를 알리고, 기기의 시각대가 달라도 매장의 날짜로 센다', async () => {
    const zone = process.env['TZ']
    process.env['TZ'] = 'America/Los_Angeles'
    try {
      const {k, server} = await openShop()
      vi.setSystemTime(Date.parse('2027-01-03T16:00:00.000Z'))
      server.accepts('CLOSED_DATE', '2027-01-04T23:00:00.000Z')
      await settle()
      expect(k.s.closed).toBe('내일 오전 8시에 열어요.')
    } finally {
      if (zone === undefined) delete process.env['TZ']
      else process.env['TZ'] = zone
    }
  })
})
