import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {ulid} from '../../src/bridge/ulid'
import type {VoiceResult} from '../../src/api/schema'
import type {Dialog} from '../../src/state/state'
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
  it('말하는 동안 받아 적은 글이 바로 보이고, 사람 말이 아니었으면 지운다', async () => {
    const {k, bridge} = await openShop()
    k.act('start', 'DINE_IN')
    await settle()
    bridge.emit('voice.partial', {text: '켜기 전'})
    expect(k.s.live).toBe('')
    k.act('mic')
    expect([k.s.hearing, k.s.dialog]).toEqual(['LISTENING', null])
    bridge.emit('voice.state', {state: 'HEARING'})
    bridge.emit('voice.partial', {text: '아이스'})
    bridge.emit('voice.partial', {text: '아이스 아메리카노'})
    expect(k.s.live).toBe('아이스 아메리카노')
    bridge.emit('voice.state', {state: 'LISTENING'})
    expect(k.s.live).toBe('')
    k.act('micoff')
    expect([k.s.hearing, k.talk.on]).toEqual(['OFF', false])
  })
  it('못 알아들었으면 창도 말도 없이 넘어가고, 떠 있던 창은 그대로 둔다. 들은 글은 잠깐 뒤에 사라진다', async () => {
    const {k, server} = await openShop()
    k.act('start', 'DINE_IN')
    await settle()
    k.act('mic')
    const open = {k: 'msg', title: '묻던 것', text: '', no: '닫기'} as const
    k.set({dialog: open})
    const h = heard('어제 비가 왔지')
    server.next.set(RESOLVE, async () => ({status: 200, body: {next: 'RETRY', utteranceId: h.utteranceId, heardText: h.text, expectedRevision: k.s.cart.revision, speak: '다시 한번 말해 주세요.', reason: 'NOT_UNDERSTOOD', title: '잘 못 들었어요', text: ''}}))
    await k.talk.heard(h)
    expect([k.s.dialog, k.s.toast, k.s.live, k.s.hearing]).toEqual([open, null, h.text, 'LISTENING'])
    await pass(2600)
    expect([k.s.live, k.talk.on]).toEqual(['', true])
  })
  it('못 알아들은 말은 남은 시간을 되돌리지 않고, “아직 고르고 계세요?”에 “네”라고 하면 시간을 더 준다', async () => {
    const {k, server} = await openShop()
    k.act('start', 'DINE_IN')
    await settle()
    k.act('mic')
    await pass(20_000)
    const h = heard('어제 비가 왔지'), {left} = k.clock.get()
    server.next.set(RESOLVE, async () => ({status: 200, body: {next: 'RETRY', utteranceId: h.utteranceId, heardText: h.text, expectedRevision: k.s.cart.revision, speak: '', reason: 'NOT_UNDERSTOOD', title: '', text: ''}}))
    await k.talk.heard(h)
    expect([left < 110, k.clock.get().left]).toEqual([true, left])
    k.set({dialog: {k: 'msg', title: '아직 고르고 계세요?', text: '', no: '시간 더 쓰기', time: true, back: null}})
    const asked = server.count(RESOLVE)
    await k.talk.heard(heard('네.'))
    expect([k.s.dialog, k.clock.get().left, server.count(RESOLVE)]).toEqual([null, 120, asked])
  })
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
    expect([k.s.toast, k.s.hearing]).toEqual([null, 'LISTENING'])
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
    bridge.on['voice.prepare'] = () => ({state: 'READY', selfTestMs: 400, stt: 'tinyasr-ko', nlu: null})
    heard.get('online')!()
    await settle()
    expect(bridge.count('voice.prepare')).toBe(asked + 1)
    bridge.change({voice: 'READY'})
    await settle()
    expect([k.s.hardware.voice, k.s.cart.itemCount]).toEqual([true, 1])
  })
  const tell = (utteranceId: string, revision: number, more: object): VoiceResult => ({next: 'TELL', utteranceId, heardText: '', expectedRevision: revision, speak: '', title: '아메리카노는 3,500원이에요', text: '', items: [], addable: null, staffSuggested: false, ...more} as unknown as VoiceResult)
  it('알림에 이어서 한 말은 그 알림의 번호와 함께 보내고, 해석기에는 묻는 것이 없다고 알린다', async () => {
    const server = new FakeServer(), bridge = new FakeBridge(), question = `qst_${ulid()}`
    server.models = {stt: 'DEVICE', nlu: 'DEVICE', modelVersion: 'm1', modelUrl: null, modelSha256: null}
    bridge.on['voice.prepare'] = () => ({state: 'READY', selfTestMs: 400, stt: 'tiny', nlu: 'm1'})
    bridge.on['voice.interpret'] = () => ({ops: []})
    const {k} = await openShop({server, bridge})
    k.act('start', 'DINE_IN')
    await settle()
    k.act('mic')
    const first = heard('아메리카노 얼마예요')
    server.next.set(RESOLVE, async () => ({status: 200, body: tell(first.utteranceId, k.s.cart.revision, {questionId: question, addable: AME})}))
    await k.talk.heard(first)
    expect(k.s.dialog).toMatchObject({k: 'info', question, lines: []})
    await k.talk.heard(heard('그거 두 개 주세요'))
    const {body} = server.sent(RESOLVE).at(-1)!, told = bridge.sent.filter(m => m.type === 'voice.interpret').at(-1)!
    expect(body).toMatchObject({pending: {questionId: question, groupId: null, optionIds: []}})
    expect(told.payload).toMatchObject({context: {pending: null}})
  })
  it('물음 위에 뜬 알림에 하는 말은 그 알림의 번호와 함께 보내고, 해석기에는 그 아래에서 묻던 것을 알린다', async () => {
    const server = new FakeServer(), bridge = new FakeBridge(), asked = `qst_${ulid()}`, notice = `qst_${ulid()}`
    server.models = {stt: 'DEVICE', nlu: 'DEVICE', modelVersion: 'm1', modelUrl: null, modelSha256: null}
    bridge.on['voice.prepare'] = () => ({state: 'READY', selfTestMs: 400, stt: 'tiny', nlu: 'm1'})
    bridge.on['voice.interpret'] = () => ({ops: []})
    const {k} = await openShop({server, bridge})
    k.act('start', 'DINE_IN')
    await settle()
    k.act('mic')
    const ask = {k: 'ask', q: {questionId: asked, groupId: 'temp', options: [{optionId: 'ice'}, {optionId: 'hot'}]}} as unknown as Dialog
    k.set({dialog: {k: 'info', title: '어떤 메뉴를 뺄까요?', text: '', items: [], add: null, staff: false, asked: '', back: ask, question: notice, lines: []}})
    await k.talk.heard(heard('쿠키요'))
    expect(server.sent(RESOLVE).at(-1)!.body).toMatchObject({pending: {questionId: notice, groupId: null, optionIds: []}})
    expect(bridge.sent.filter(m => m.type === 'voice.interpret').at(-1)!.payload).toMatchObject({context: {pending: {questionId: asked, groupId: 'temp', optionIds: ['ice', 'hot']}}})
  })
  describe('‘어떤 메뉴로 드릴까요?’', () => {
    const question = `qst_${ulid()}`, ANSWER = 'POST /v1/voice/questions/:id/answer'
    /** “케이크 하나 주세요”라고 해서 두 케이크 가운데 어느 것인지 묻고 있다 */
    async function which() {
      const server = new FakeServer(), bridge = new FakeBridge()
      server.models = {stt: 'DEVICE', nlu: 'DEVICE', modelVersion: 'm1', modelUrl: null, modelSha256: null}
      bridge.on['voice.prepare'] = () => ({state: 'READY', selfTestMs: 400, stt: 'tiny', nlu: 'm1'})
      bridge.on['voice.interpret'] = () => ({ops: []})
      const shop = await openShop({server, bridge}), {k} = shop, say = async (text: string, more?: object) => {
        const h = heard(text)
        if (more) server.next.set(RESOLVE, async () => ({status: 200, body: {...tell(h.utteranceId, k.s.cart.revision, more), heardText: text}}))
        await k.talk.heard(h)
      }
      k.act('start', 'DINE_IN')
      await settle()
      k.act('mic')
      await say('케이크 하나 주세요', {topic: 'WHICH_ITEM', title: '어떤 메뉴로 드릴까요?', items: ['cakeb', 'cakec'], questionId: question})
      expect(k.s.dialog).toMatchObject({k: 'which', q: {questionId: question, items: ['cakeb', 'cakec']}})
      expect(k.s.heard).toBe('케이크 하나 주세요')
      return {...shop, say}
    }
    it('대답할 때까지 남는다. 이어서 한 말은 그 번호와 함께 보내고, 해석기에는 묻는 것이 없다고 알린다', async () => {
      const {k, server, bridge, say} = await which()
      for (const text of ['네 고맙습니다', '알겠어요', '초코요']) {
        const before = server.count(RESOLVE)
        await say(text)
        expect([text, k.s.dialog?.k, server.count(RESOLVE) - before]).toEqual([text, 'which', 1])
      }
      expect(server.sent(RESOLVE).at(-1)!.body).toMatchObject({text: '초코요', pending: {questionId: question, groupId: null, optionIds: []}})
      expect(bridge.sent.filter(m => m.type === 'voice.interpret').at(-1)!.payload).toMatchObject({context: {pending: null}})
    })
    it('위에 뜬 알림이나 직원을 부른 창을 닫으면 다시 보이고, 결제하자고 해도 남는다', async () => {
      const {k, server, say} = await which()
      await say('와플 얼마예요?', {topic: 'PRICE', title: '크림 와플 값이에요', items: ['waf']})
      expect(k.s.dialog).toMatchObject({k: 'info', back: {k: 'which'}})
      await say('초코요')
      expect(server.sent(RESOLVE).at(-1)!.body).toMatchObject({pending: {questionId: question}})
      k.act('close')
      expect(k.s.dialog?.k).toBe('which')
      k.act('staff')
      await settle()
      expect(k.s.dialog).toMatchObject({k: 'msg', help: true, back: {k: 'which'}})
      k.act('close')
      expect(k.s.dialog?.k).toBe('which')
      await say('결제할게요', {next: 'OPEN_PAYMENT', screen: 'PAY'})
      expect([k.s.dialog?.k, k.s.screen]).toEqual(['which', 'menu'])
    })
    it('메뉴를 누르면 그 메뉴를, ‘안 담을래요’를 누르면 아니라고 보낸다', async () => {
      const {k, server} = await which(), {lastChange} = k.s.cart
      server.next.set(ANSWER, async () => ({status: 200, body: tell(`utt_${ulid()}`, k.s.cart.revision, {topic: 'KEPT', title: '네, 그대로 둘게요'})}))
      k.act('askans', 'cakec')
      await settle()
      expect(server.sent(ANSWER).at(-1)!.body).toEqual({optionId: 'cakec'})
      const again = await which()
      again.server.next.set(ANSWER, async () => ({status: 200, body: tell(`utt_${ulid()}`, again.k.s.cart.revision, {topic: 'KEPT', title: '네, 그대로 둘게요'})}))
      again.k.act('askno')
      await settle()
      expect(again.server.sent(ANSWER).at(-1)!.body).toEqual({accepted: false})
      expect([again.k.s.dialog, again.k.s.cart.itemCount, again.k.s.cart.lastChange]).toEqual([null, 0, lastChange])
    })
    it('묻는 동안 휴대폰을 대도 고르던 손님의 주문을 바꾸지 않는다', async () => {
      const {k, server, bridge} = await which()
      bridge.emit('qr.scanned', {text: 'ON1/coffee/AAAAAAAAAAAAAAAAAAAAAA'})
      await settle()
      expect([server.count('POST /v1/handoff-codes/claim'), k.s.dialog?.k, k.s.toast?.title]).toEqual([0, 'which', '지금 고르던 주문이 있어요'])
      // 남은 시간을 알리는 창이 그 위에 떠 있어도 같다
      k.set({toast: null, dialog: {k: 'msg', title: '아직 고르고 계세요?', text: '', no: '시간 더 쓰기', time: true, back: k.s.dialog}})
      bridge.emit('qr.scanned', {text: 'ON1/coffee/BBBBBBBBBBBBBBBBBBBBBB'})
      await settle()
      expect([server.count('POST /v1/handoff-codes/claim'), k.s.dialog, k.s.toast?.title]).toMatchObject([0, {time: true, back: {k: 'which'}}, '지금 고르던 주문이 있어요'])
    })
  })
  it('메뉴와 함께 물어본 것은, 메뉴를 안 담겠다고 해도 바로 이어서 답한다. 나중에 다른 창을 닫을 때 뜨지 않는다', async () => {
    const {k, server} = await openShop(), ANSWER = 'POST /v1/voice/questions/:id/answer'
    const ask = {questionId: `qst_${ulid()}`, itemId: 'ame', easyName: '아메리카노', groupId: 'temp', question: '차갑게 드릴까요?', options: []}
    const toilet = {next: 'TELL', topic: 'PLACE', title: '화장실', text: '직원에게 물어봐 주세요.', speak: '화장실은 직원에게 물어봐 주세요.', staffSuggested: true}, kept = {topic: 'KEPT', title: '네, 그대로 둘게요', then: [toilet]}
    const reply = async (text: string, body: object) => {
      const h = heard(text)
      server.next.set(RESOLVE, async () => ({status: 200, body: {...tell(h.utteranceId, k.s.cart.revision, body), heardText: text}}))
      await k.talk.heard(h)
    }
    k.act('start', 'DINE_IN')
    await settle()
    k.act('mic')
    for (const refuse of [
      () => reply('안 담을래요', kept),
      async () => {
        server.next.set(ANSWER, async () => ({status: 200, body: tell(`utt_${ulid()}`, k.s.cart.revision, kept)}))
        k.act('askno')
        await settle()
      },
    ]) {
      await reply('아메리카노 하나 주고 화장실 어디예요?', {next: 'ASK', ...ask, then: [toilet]})
      expect(k.s.dialog).toMatchObject({k: 'ask'})
      await refuse()
      expect(k.s.dialog).toMatchObject({k: 'info', title: '화장실', staff: true, back: null})
      k.act('close')
      expect(k.s.dialog).toBeNull()
      await reply('와플 얼마예요?', {topic: 'PRICE', title: '크림 와플 값이에요', items: ['waf']})
      k.act('close')
      expect(k.s.dialog).toBeNull()
    }
    // 담은 것이 없으면 서버가 결제를 뺀다. 기억해 둔 것으로 결제 화면에 가지 않는다
    await reply('아메리카노 하나 주고 결제할게요', {next: 'ASK', ...ask, then: [{next: 'OPEN_PAYMENT', screen: 'REVIEW', speak: ''}]})
    await reply('안 담을래요', {topic: 'KEPT', title: '네, 그대로 둘게요'})
    expect([k.s.dialog, k.s.screen]).toEqual([null, 'menu'])
    await reply('와플 얼마예요?', {topic: 'PRICE', title: '크림 와플 값이에요', items: ['waf']})
    k.act('close')
    expect([k.s.dialog, k.s.screen]).toEqual([null, 'menu'])
    // 눌러서 한 답을 서버가 받지 못했으면 묻던 것과 함께 지운다
    await reply('아메리카노 하나 주고 화장실 어디예요?', {next: 'ASK', ...ask, then: [toilet]})
    server.next.set(ANSWER, async () => ({status: 404, body: {code: 'NOT_FOUND', message: ''}}))
    k.act('askno')
    await settle()
    expect(k.s.dialog).toBeNull()
    await reply('와플 얼마예요?', {topic: 'PRICE', title: '크림 와플 값이에요', items: ['waf']})
    k.act('close')
    expect(k.s.dialog).toBeNull()
  })
  it('“네”와 “알겠어요”는 서버에 묻지 않고 알림을 닫는다. 직원을 부르겠느냐는 창에서는 “네”로 닫지 않는다', async () => {
    const {k, server} = await openShop()
    k.act('start', 'DINE_IN')
    await settle()
    k.act('mic')
    const info = {k: 'info', title: '알림', text: '', items: [], add: null, staff: false, asked: '', back: null, question: null, lines: []} as const
    for (const [text, staff, closes] of [['네', false, true], ['알겠어요.', false, true], ['아니요', true, true], ['네', true, false]] as const) {
      const before = server.count(RESOLVE)
      k.set({dialog: {...info, items: [], lines: [], staff}})
      await k.talk.heard(heard(text))
      expect([text, !k.s.dialog, server.count(RESOLVE) - before]).toEqual([text, closes, closes ? 0 : 1])
    }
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
