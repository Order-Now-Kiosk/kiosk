import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {ulid} from '../../src/bridge/ulid'
import type {VoiceResult} from '../../src/api/schema'
import {FakeBridge} from '../fakes/devices'
import {FakeServer} from '../fakes/server'
import {fakeClock, openShop, pass, settle, toPay} from '../fakes/kiosk'

beforeEach(fakeClock)
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
const AME = {itemId: 'ame', options: {temp: ['ice'], size: ['m']}, quantity: 1}
const ADD = 'POST /v1/carts/:id/commands', RESOLVE = 'POST /v1/voice/resolve'

describe('처음 글자 크기', () => {
  it('첫 화면을 누르기 직전의 추천으로 시작한다', async () => {
    const {k} = await openShop({recommend: async () => 3})
    k.act('start', 'DINE_IN')
    expect(k.s.level).toBe(3)
  })
  it('추천이 6초보다 오래됐으면 매장 설정으로 시작한다', async () => {
    let level: 3 | null = 3
    const {k} = await openShop({recommend: () => (level ? Promise.resolve(level) : new Promise(() => {}))})
    level = null
    await pass(8000)
    k.act('start', 'DINE_IN')
    expect(k.s.level).toBe(1)
  })
  it('‘큰 글씨로 주문’을 누르면 추천이 작아도 ‘크게’부터다', async () => {
    const {k} = await openShop({recommend: async () => 2})
    k.act('startbig')
    expect(k.s.level).toBe(3)
  })
  it('‘카메라 안 쓰기’를 누르면 추천을 버리고 매장 설정으로 시작한다. 다음 손님은 다시 처음부터', async () => {
    const {k, cameraUse} = await openShop({recommend: async () => 4})
    k.act('cam')
    expect(cameraUse.allow).toHaveBeenLastCalledWith(false)
    await pass(3000)
    k.act('start', 'DINE_IN')
    expect([k.s.level, k.s.cameraOn]).toEqual([1, false])
    k.reset('HOME')
    expect([k.s.cameraOn, cameraUse.allow.mock.lastCall]).toEqual([true, [true]])
  })
  it('매장이 카메라를 끄면 추천을 쓰지 않고 카메라 줄도 바뀐다', async () => {
    const {k, server, cameraUse} = await openShop({recommend: async () => 4})
    server.tell('flags.changed', {...server.capabilities, camera: false})
    await pass(100)
    expect(k.s.camera).toEqual({level: false, qr: false})
    expect(cameraUse.allow).toHaveBeenLastCalledWith(false)
    k.act('start', 'DINE_IN')
    expect(k.s.level).toBe(1)
  })
  it('직접 고른 단계는 주문 끝까지 가고, 담은 메뉴와 수량은 그대로다', async () => {
    const {k} = await openShop({recommend: async () => 2})
    k.act('start', 'DINE_IN')
    await k.cart.add([AME])
    k.act('level', '4')
    expect([k.s.level, k.s.screen]).toEqual([4, 'kinds'])
    await pass(10_000)
    k.act('level', '1')
    expect([k.s.level, k.s.screen, k.s.cart.itemCount]).toEqual([1, 'menu', 1])
    k.reset('HOME')
    expect(k.s.level).toBe(1)
  })
})

describe('담기', () => {
  it('빠르게 누른 것도 차례대로 하나씩 보내고, 앞의 답을 본 뒤에 다음 것을 보낸다', async () => {
    const {k, server} = await openShop()
    k.act('start', 'DINE_IN')
    await k.cart.add([AME])
    const {lineId} = k.s.cart.lines[0]!
    for (let n = 0; n < 4; n++) k.act('inc', lineId)
    await settle()
    expect(k.s.cart.lines[0]!.quantity).toBe(5)
    expect(server.sent(ADD).map(c => (c.body as {expectedRevision: number}).expectedRevision)).toEqual([1, 2, 3, 4, 5])
  })
  it('답이 사라지면 같은 열쇠로 다시 보내서 두 번 담기지 않는다', async () => {
    const {k, server} = await openShop()
    k.act('start', 'DINE_IN')
    await settle()
    server.loseAnswer(ADD)
    const added = k.cart.add([AME])
    await pass(2000)
    await added
    expect(k.s.cart.itemCount).toBe(1)
    expect(new Set(server.sent(ADD).map(c => c.headers['idempotency-key'])).size).toBe(1)
  })
  it('앞 손님 때 보낸 것의 늦은 답은 다음 손님에게 보이지 않는다', async () => {
    const {k, server} = await openShop()
    k.act('start', 'DINE_IN')
    await settle()
    let answer = () => {}
    server.next.set(ADD, async () => {
      await new Promise<void>(r => (answer = r))
      return {status: 200, body: {...k.s.cart, lines: [{lineId: 'x'}], itemCount: 9}}
    })
    void k.cart.add([AME])
    await settle()
    k.reset('HOME')
    k.act('start', 'TAKEOUT')
    answer()
    await settle()
    expect([k.s.cart.itemCount, k.s.cart.fulfillment]).toEqual([0, 'TAKEOUT'])
  })
  it('꼭 고를 것이 남았으면 담지 않고 그 묶음을 가리킨다', async () => {
    const {k, server} = await openShop()
    k.act('startbig')
    k.act('dine', 'DINE_IN')
    await settle()
    k.act('item', 'ame')
    k.act('add')
    expect(k.s.look?.groupId).toBe('temp')
    expect(server.sent(ADD).every(c => (c.body as {op: string}).op !== 'ADD')).toBe(true)
  })
})

describe('다음 손님', () => {
  it('120초 동안 안 누르면 묻고, 답이 없으면 고른 것과 설정을 모두 지운다', async () => {
    const {k, server} = await openShop()
    k.act('start', 'TAKEOUT')
    await k.cart.add([AME])
    k.act('level', '3')
    k.act('hc')
    k.act('low')
    await pass(100_500)
    expect(k.s.dialog).toMatchObject({time: true})
    k.act('close')
    expect([k.s.dialog, k.s.cart.itemCount, k.clock.get().left]).toEqual([null, 1, 120])
    await pass(121_000)
    expect([k.s.screen, k.s.level, k.s.contrast, k.s.low, k.s.cart.itemCount, k.s.cart.fulfillment, k.s.phone]).toEqual(['idle', 1, false, false, 0, null, false])
    expect(server.sent('DELETE /v1/sessions/:id')[0]!.path).toContain('reason=IDLE')
  })
  it('완료 화면은 챙길 것을 다 챙기면 15초, 안 챙기면 20초 뒤에 넘어간다', async () => {
    const s = await openShop()
    await toPay(s)
    s.bridge.read()
    s.bridge.finish('APPROVED')
    await pass(1000)
    s.bridge.takeCard()
    await settle()
    expect([s.k.s.take, s.k.clock.get().left]).toEqual(['paper', 20])
    s.bridge.emit('printer.taken', {orderId: s.k.s.order!.orderId})
    expect(s.k.clock.get().left).toBe(15)
    await pass(16_000)
    expect(s.k.s.screen).toBe('idle')
  })
})

describe('끊김', () => {
  it('10초 넘게 닿지 않으면 가리고, 1·2·5·10초 간격으로 다시 붙는다', async () => {
    const s = await openShop()
    s.k.act('start', 'DINE_IN')
    await s.k.cart.add([AME])
    s.server.cut()
    await pass(9000)
    expect(s.k.s.offline).toBe(false)
    await pass(2000)
    expect(s.k.s.offline).toBe(true)
    s.server.down = false
    await pass(10_000)
    expect([s.k.s.offline, s.k.s.screen, s.k.s.cart.itemCount]).toEqual([false, 'menu', 1])
  })
  it('카드를 기다리다 끊기면 대기를 거두고, 돌아오면 결제 방법부터 다시 한다', async () => {
    const s = await openShop()
    await toPay(s)
    s.k.act('card')
    s.server.cut()
    await pass(11_000)
    expect([s.k.s.offline, s.k.s.screen, s.bridge.count('terminal.cancel')]).toEqual([true, 'pay', 1])
    s.server.down = false
    await pass(11_000)
    expect(s.k.s.offline).toBe(false)
    expect(s.bridge.count('terminal.request')).toBe(2)
  })
})

describe('말로 주문', () => {
  const heard = (text: string) => ({utteranceId: `utt_${ulid()}`, text, similar: null})
  const add = (utteranceId: string, revision: number): VoiceResult => ({next: 'ADD', utteranceId, heardText: '', expectedRevision: revision, speak: '', actionId: `act_${ulid()}`, totalAmountWon: 3500, lines: [{selection: AME}]} as unknown as VoiceResult)
  it('4초를 넘긴 답은 버린다. 그 사이 손님이 고른 것에 한 잔을 더하지 않는다', async () => {
    const {k, server} = await openShop()
    k.act('start', 'DINE_IN')
    await settle()
    k.act('mic')
    let answer = () => {}
    const h = heard('아메리카노 하나')
    server.next.set(RESOLVE, async () => {
      await new Promise<void>(r => (answer = r))
      return {status: 200, body: add(h.utteranceId, 1)}
    })
    void k.talk.heard(h)
    await pass(4500)
    expect(k.s.toast?.title).toBe('잘 못 들었어요')
    await k.cart.add([AME])
    answer()
    await settle()
    expect(k.s.cart.itemCount).toBe(1)
  })
  it('물어보는 동안 손님이 직접 바꿨으면 그 답을 따르지 않는다', async () => {
    const {k, server} = await openShop()
    k.act('start', 'DINE_IN')
    await settle()
    k.act('mic')
    let answer = () => {}
    const h = heard('아메리카노 하나')
    server.next.set(RESOLVE, async () => {
      await new Promise<void>(r => (answer = r))
      return {status: 200, body: add(h.utteranceId, 1)}
    })
    void k.talk.heard(h)
    await settle()
    await k.cart.add([AME])
    answer()
    await settle()
    expect(k.s.cart.itemCount).toBe(1)
  })
  it('마이크를 안 켰으면 들린 말을 따르지 않고, 카드 화면에서는 꺼진다', async () => {
    const s = await openShop()
    s.bridge.emit('voice.heard', {...heard('아메리카노 하나'), ms: 400} as never)
    await settle()
    expect(s.server.count(RESOLVE)).toBe(0)
    await toPay(s)
    s.k.act('mic')
    expect(s.k.talk.on).toBe(true)
    s.k.set({dialog: null})
    s.k.act('card')
    await settle()
    expect([s.k.talk.on, s.bridge.count('voice.stop')]).toEqual([false, 1])
  })
  it('듣는 사이에 받아쓰기를 못 쓰게 되면 그만 듣고 화면에서 고르라고 한다', async () => {
    const {k, bridge} = await openShop()
    k.act('start', 'DINE_IN')
    k.act('mic')
    await settle()
    expect(k.talk.on).toBe(true)
    bridge.change({...bridge.hello, voice: 'ERROR'})
    await settle()
    expect([k.talk.on, k.s.hardware.voice, k.s.toast?.title]).toEqual([false, false, '지금은 말로 주문할 수 없어요'])
  })
  it('AC-05l: 모델을 받는 동안에는 단추가 없고, 끊겼으면 인터넷이 돌아올 때 바로 마저 받는다', async () => {
    const heard = new Map<string, () => void>(), server = new FakeServer(), bridge = new FakeBridge()
    vi.stubGlobal('addEventListener', (type: string, f: () => void) => void heard.set(type, f))
    server.models = {stt: 'DEVICE', nlu: 'CLOUD', modelVersion: null, modelUrl: null, modelSha256: null}
    bridge.hello = {...bridge.hello!, voice: 'LOADING'}
    bridge.on['voice.prepare'] = () => ({state: 'ERROR', selfTestMs: null, stt: null, nlu: null})
    const {k} = await openShop({server, bridge})
    const asked = bridge.count('voice.prepare')
    expect([k.s.hardware.voice, asked > 0]).toEqual([false, true])
    k.act('start', 'DINE_IN')
    await k.cart.add([AME])
    expect(k.s.cart.itemCount).toBe(1)
    bridge.on['voice.prepare'] = () => ({state: 'READY', selfTestMs: 400, stt: 'cohere-2.0', nlu: null})
    heard.get('online')!()
    await settle()
    expect(bridge.count('voice.prepare')).toBe(asked + 1)
    bridge.change({voice: 'READY'})
    await settle()
    expect([k.s.hardware.voice, k.s.cart.itemCount]).toEqual([true, 1])
  })
  it('서버에는 글만 가고 목소리는 가지 않는다', async () => {
    const {k, server} = await openShop()
    k.act('start', 'DINE_IN')
    k.act('mic')
    await settle()
    await k.talk.heard(heard('아메리카노 하나'))
    const {body} = server.sent(RESOLVE)[0]!
    expect(Object.keys(body as object).sort()).toEqual(['cartId', 'catalogVersion', 'expectedRevision', 'focus', 'lastChange', 'nlu', 'ops', 'pending', 'screen', 'sessionId', 'similar', 'stt', 'text', 'utteranceId'])
  })
})

describe('휴대폰 주문 받기', () => {
  const CLAIM = 'POST /v1/handoff-codes/claim', qr = (store = 'coffee') => `ON1/${store}/AAAAAAAAAAAAAAAAAAAAAA`
  it('우리 것이 아니거나 다른 매장이거나 고르던 것이 있으면 서버를 부르지 않는다', async () => {
    const {k, server, bridge} = await openShop()
    bridge.emit('qr.scanned', {text: 'https://example.com/?card=1234'})
    expect(k.s.dialog).toMatchObject({title: '주문 앱의 QR코드를 대 주세요'})
    bridge.emit('qr.scanned', {text: qr('burger')})
    expect(k.s.dialog).toMatchObject({title: '다른 매장에서 고른 메뉴예요'})
    k.act('close')
    k.act('start', 'DINE_IN')
    await k.cart.add([AME])
    bridge.emit('qr.scanned', {text: qr()})
    expect(k.s.dialog).toMatchObject({title: '지금 고르던 주문이 있어요'})
    expect([server.count(CLAIM), k.s.cart.itemCount]).toEqual([0, 1])
  })
  it('답이 사라지면 같은 열쇠로 다시 묻고 받는다', async () => {
    const {k, server, bridge} = await openShop()
    server.loseAnswer(CLAIM)
    bridge.emit('qr.scanned', {text: qr()})
    await settle()
    expect(k.s.phone).toBe(false)
    await pass(5000)
    const keys = server.sent(CLAIM).map(c => c.headers['idempotency-key'])
    expect(keys.length).toBeGreaterThan(1)
    expect(new Set(keys).size).toBe(1)
    expect(k.s.phone).toBe(true)
  })
  it('NFC 태그 주소는 50초마다 바꾸고, 쓸 수 없을 때는 비운다', async () => {
    const s = await openShop()
    s.bridge.change({nfc: 'READY'})
    await pass(500)
    expect(s.bridge.count('nfc.set')).toBe(1)
    await pass(49_000)
    expect(s.bridge.count('nfc.set')).toBe(1)
    await pass(2500)
    expect(s.bridge.count('nfc.set')).toBe(2)
    await toPay(s)
    s.k.act('card')
    await settle()
    expect(s.bridge.of('nfc.set').at(-1)).toEqual({url: null})
  })
  it('고르는 중에 NFC 로 온 것은 거절하고 화면은 건드리지 않는다', async () => {
    const {k, server} = await openShop()
    k.act('start', 'DINE_IN')
    await k.cart.add([AME])
    const before = k.s.screen
    server.tell('handoff.pending', {handoffId: `hof_${ulid()}`, connectRef: 'c', itemCount: 1, totalWon: 1, expiresAt: ''})
    await pass(100)
    expect(server.count('POST /v1/handoffs/:id/decline')).toBe(1)
    expect([k.s.screen, k.s.dialog]).toEqual([before, null])
  })
})
