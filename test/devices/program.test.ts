import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import contract from '../../contracts/device-bridge.json'
import coffee from '../../contracts/seed/coffee.json'
import {BridgeClient, openInside} from '../../src/bridge/client'
import type {Line} from '../../src/bridge/client'
import type {BridgeEvents, MockScene} from '../../src/bridge/messages'
import {mismatch, Program, SCENES} from '../../src/bridge/program'
import type {Host, Saved} from '../../src/bridge/program'
import type {BridgeEvent, Hello} from '../../src/bridge/types'

const bridges: Array<{client: BridgeClient; program: Program}> = []

/** 단말기가 적어 두는 곳. full 이면 적지 못한다 */
interface Disk {now: Saved | null; full?: boolean}
function setup(scene: MockScene = 'APPROVE', saved: Disk = {now: null}, mock = true, host: Host = {}) {
  const save = (s: Saved) => {
    if (saved.full) throw new DOMException('가득 참', 'QuotaExceededError')
    saved.now = structuredClone(s)
  }
  const program = new Program({mock, host, memory: {load: () => structuredClone(saved.now), save}})
  let line: Line
  let gate = Promise.resolve()
  const client = new BridgeClient(to => (line = openInside(program, gate)(to)), null)
  /** 연결을 끊는다. 돌려받은 것을 부를 때까지 다시 이어지지 않는다 */
  const cut = () => {
    let mend = () => {}
    gate = new Promise(done => (mend = done))
    line.close()
    return mend
  }
  const events: BridgeEvent[] = []
  const hellos: Array<Hello | null> = []
  client.onEvent(e => events.push(e))
  client.onHello(h => hellos.push(h))
  program.setScene(scene)
  client.start()
  bridges.push({client, program})
  const of = <K extends keyof BridgeEvents>(type: K) => events.filter(e => e.type === type).map(e => e.payload as BridgeEvents[K])
  return {program, client, events, hellos, of, saved, cut, hello: () => hellos.at(-1)}
}
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const pay = (attemptId = 'att_1', timeoutSec = 120) => ({attemptId, orderId: 'ord_1', amountWon: 4000, timeoutSec})
const ticket = contract.commands.find(c => c.type === 'printer.ticket')!.example as Parameters<BridgeClient['send']>[1] as never

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  for (const {client, program} of bridges.splice(0)) {
    client.stop()
    program.close()
  }
  vi.useRealTimers()
})

describe('계약의 예시', () => {
  it('명령마다 예시를 보내면 계약대로 답한다', async () => {
    const {client, program} = setup()
    await wait(10)
    for (const command of contract.commands) {
      if (command.type === 'hello') continue
      program.found('NFC', 'READY')
      const reply = client.send(command.type as 'app.alive', command.example as never)
      await wait(5)
      expect(mismatch(command.result.schema as never, await reply), command.type).toBeNull()
      if (command.type === 'terminal.request') void client.send('terminal.cancel', {attemptId: (command.example as {attemptId: string}).attemptId})
      await wait(5)
    }
  })

  it('모양이 다르면 BAD_MESSAGE, 모르는 명령이면 UNSUPPORTED', async () => {
    const {client} = setup()
    await wait(10)
    const wrong = client.send('led.set', {target: 'CARD', mode: 'BLINK'} as never).catch(e => e)
    const unknown = client.send('door.open' as never, {} as never).catch(e => e)
    await wait(5)
    expect((await wrong).code).toBe('BAD_MESSAGE')
    expect((await wrong).detail).toBe('payload.mode')
    expect((await unknown).code).toBe('UNSUPPORTED')
  })

  it('장면 이름이 계약과 같다', () => expect(SCENES).toEqual(contract.mock.scenes))
})

describe('결제 장면', () => {
  async function run(scene: MockScene) {
    const it = setup(scene)
    await wait(10)
    void it.client.send('terminal.request', pay())
    await wait(10)
    it.program.insertCard()
    await wait(1700)
    return it
  }

  it('APPROVE: 카드를 읽고 승인한다. 빼면 REMOVED', async () => {
    const {of, program, hello} = await run('APPROVE')
    expect(of('terminal.finished')).toMatchObject([{result: 'APPROVED', amountWon: 4000, maskedPan: '1234-56**-****-7890'}])
    expect(hello()).toMatchObject({cardInserted: true})
    program.removeCard()
    await wait(5)
    expect(of('terminal.card').map(c => c.state)).toEqual(['INSERTED', 'REMOVED'])
    expect(hello()).toMatchObject({cardInserted: false})
  })

  it('DECLINE: 거절되고, 새 시도는 카드를 다시 꽂아야 읽는다', async () => {
    const {of, program, client} = await run('DECLINE')
    expect(of('terminal.finished')[0]).toMatchObject({result: 'DECLINED', approvalNo: null, declineCode: 'DECLINED_BY_ISSUER'})
    program.setScene('APPROVE')
    void client.send('terminal.request', pay('att_2'))
    await wait(3000)
    expect(of('terminal.finished')).toHaveLength(1)
    program.removeCard()
    program.insertCard()
    await wait(1700)
    expect(of('terminal.finished')[1]).toMatchObject({attemptId: 'att_2', result: 'APPROVED'})
  })

  it('NO_RESULT_THEN_APPROVED: 답은 없지만 조회하면 승인이다', async () => {
    const {of, client} = await run('NO_RESULT_THEN_APPROVED')
    expect(of('terminal.finished')).toMatchObject([{result: 'NO_RESULT', terminalTxId: null}])
    const last = client.send('terminal.last', {attemptId: 'att_1'})
    await wait(5)
    expect(await last).toMatchObject({found: true, confirmedNone: false, finished: {result: 'APPROVED'}})
  })

  it('NO_RESULT_THEN_NOT_FOUND: 조회하면 거래가 없다고 확정한다', async () => {
    const {client} = await run('NO_RESULT_THEN_NOT_FOUND')
    const [last, other] = [client.send('terminal.last', {attemptId: 'att_1'}), client.send('terminal.last', {attemptId: 'att_모름'})]
    await wait(5)
    expect(await last).toEqual({found: false, finished: null, confirmedNone: true})
    expect(await other).toEqual({found: false, finished: null, confirmedNone: false})
  })

  it('CARD_LEFT_IN: 저절로 움직여도 카드는 그대로 꽂혀 있다', async () => {
    for (const [scene, left] of [['APPROVE', false], ['CARD_LEFT_IN', true]] as const) {
      const {client, program, hello} = setup(scene)
      program.setAuto(true)
      await wait(10)
      void client.send('terminal.request', pay())
      await wait(20_000)
      expect(hello()?.cardInserted).toBe(left)
    }
  })

  it('DISCONNECT_AFTER_APPROVE: 승인을 알리기 전에 끊기고, 다시 붙어 물으면 승인이다', async () => {
    const {of, client, hellos} = await run('DISCONNECT_AFTER_APPROVE')
    expect(of('terminal.finished')).toHaveLength(0)
    expect(hellos.at(-1)).toBeNull()
    await wait(1100)
    expect(hellos.at(-1)).toMatchObject({terminal: {status: 'READY'}})
    const last = client.send('terminal.last', {attemptId: 'att_1'})
    await wait(5)
    expect(await last).toMatchObject({found: true, finished: {result: 'APPROVED'}})
  })

  it('같은 시도를 두 번 보내도 승인은 한 번이고 같은 결과가 다시 온다', async () => {
    const {of, client} = await run('APPROVE')
    void client.send('terminal.request', pay())
    await wait(5000)
    const [first, second] = of('terminal.finished')
    expect(second).toEqual(first)
    expect(of('terminal.card')).toHaveLength(1)
  })

  it('다른 손님이 결제하는 중이면 BUSY', async () => {
    const {client} = setup()
    await wait(10)
    void client.send('terminal.request', pay())
    const [request, last] = [client.send('terminal.request', pay('att_2')).catch(e => e.code), client.send('terminal.last', {attemptId: 'att_0'}).catch(e => e.code)]
    await wait(5)
    expect(await request).toBe('BUSY')
    expect(await last).toBe('BUSY')
  })

  it('읽기 전이면 거두고, 읽은 뒤면 거두지 못한다', async () => {
    const {client, program, of} = setup()
    await wait(10)
    void client.send('terminal.request', pay())
    const before = client.send('terminal.cancel', {attemptId: 'att_1'})
    await wait(5)
    expect(await before).toEqual({cancelled: true, alreadyRead: false})
    expect(of('terminal.finished')).toMatchObject([{result: 'CANCELLED'}])
    void client.send('terminal.request', pay('att_2'))
    await wait(5)
    program.insertCard()
    const after = client.send('terminal.cancel', {attemptId: 'att_2'})
    await wait(1700)
    expect(await after).toEqual({cancelled: false, alreadyRead: true})
    expect(of('terminal.finished')[1]).toMatchObject({result: 'APPROVED'})
  })

  describe('금액보다 먼저 꽂힌 카드', () => {
    /** 화면은 카드를 받을 때만 카드 넣는 곳의 불을 켠다 */
    const light = (client: BridgeClient, on: boolean) => client.send('led.set', on ? {target: 'CARD', mode: 'PULSE'} : {target: 'NONE', mode: 'OFF'})

    it('카드를 받는 화면에서 꽂았으면 금액이 오는 대로 읽고, 어느 결제에 쓰는지 알린다', async () => {
      const {client, program, of} = setup()
      await wait(10)
      void light(client, true)
      await wait(5)
      program.insertCard()
      void client.send('terminal.request', pay())
      await wait(2000)
      expect(of('terminal.card')).toEqual([{state: 'INSERTED', attemptId: null}, {state: 'INSERTED', attemptId: 'att_1'}])
      expect(of('terminal.finished')).toMatchObject([{attemptId: 'att_1', result: 'APPROVED'}])
    })

    it.each<[string, (s: ReturnType<typeof setup>) => Promise<unknown>]>([
      ['메뉴를 고르다가', async ({program}) => program.insertCard()],
      ['결제 화면에서 꽂고 금액이 오기 전에', async ({client, program}) => {
        void light(client, true)
        await wait(5)
        program.insertCard()
        void light(client, false)
      }],
      ['결제 화면에서 꽂고 읽기 전에 거두고', async ({client, program}) => {
        void light(client, true)
        await wait(5)
        program.insertCard()
        void client.send('terminal.request', pay())
        void client.send('terminal.cancel', {attemptId: 'att_1'})
      }],
      ['결제 화면에서 꽂고 연결이 끊긴 사이에', async ({client, program, cut}) => {
        void light(client, true)
        await wait(5)
        program.insertCard()
        const mend = cut()
        await wait(5000)
        mend()
      }],
      ['연결이 끊긴 사이에 꽂고', async ({client, program, cut}) => {
        void light(client, true)
        await wait(5)
        const mend = cut()
        await wait(100)
        program.insertCard()
        await wait(5000)
        mend()
      }],
      ['다시 이어지는 사이에 꽂고', async ({client, program, cut}) => {
        void light(client, true)
        await wait(5)
        const mend = cut()
        // 선은 붙었지만 아직 인사하기 전이다
        await wait(1500)
        program.insertCard()
        mend()
      }],
      ['카드를 빼 달라는 불이 켜진 채', async ({client, program}) => {
        void light(client, true)
        await wait(5)
        program.insertCard()
        void client.send('app.alive', {screen: 'idle'})
      }],
    ])('앞 손님이 %s 떠났으면 다음 손님의 결제에 쓰지 않는다. 다시 꽂아야 읽는다', async (_, leave) => {
      const s = setup(), {client, program, of} = s
      await wait(10)
      await leave(s)
      await wait(5)
      void light(client, true)
      void client.send('terminal.request', {...pay('att_2'), orderId: 'ord_2'})
      await wait(5000)
      expect(of('terminal.finished').filter(f => f.attemptId === 'att_2')).toEqual([])
      program.removeCard()
      program.insertCard()
      await wait(1700)
      expect(of('terminal.finished').at(-1)).toMatchObject({attemptId: 'att_2', result: 'APPROVED'})
    })

    it('연결이 끊긴 사이에 꽂은 카드는 걸려 있던 앞 손님의 결제로도 읽지 않는다', async () => {
      const {client, program, of, cut} = setup()
      await wait(10)
      void client.send('terminal.request', pay())
      await wait(5)
      const mend = cut()
      await wait(2000)
      program.insertCard()
      await wait(5000)
      mend()
      await wait(5000)
      expect(of('terminal.finished')).toEqual([])
      const cancel = client.send('terminal.cancel', {attemptId: 'att_1'})
      await wait(5)
      expect(await cancel).toEqual({cancelled: true, alreadyRead: false})
    })

    it('이어져 있을 때 읽기 시작한 카드는 끊겨도 끝까지 읽고, 다시 이어지면 결과를 안다', async () => {
      const {client, program, cut} = setup()
      await wait(10)
      void client.send('terminal.request', pay())
      await wait(5)
      program.insertCard()
      cut()()
      await wait(5000)
      const last = client.send('terminal.last', {attemptId: 'att_1'})
      await wait(5)
      expect(await last).toMatchObject({found: true, finished: {result: 'APPROVED'}})
    })

    it('저절로 움직일 때는 두고 간 카드를 뺐다가 다시 꽂는다', async () => {
      const {client, program, of} = setup()
      await wait(10)
      program.setAuto(true)
      program.insertCard()
      void client.send('terminal.request', pay())
      await wait(5000)
      expect(of('terminal.finished')).toMatchObject([{result: 'APPROVED'}])
    })

    it('금액이 오자마자 빼면 읽지 않는다', async () => {
      const {client, program, of} = setup()
      await wait(10)
      void light(client, true)
      await wait(5)
      program.insertCard()
      void client.send('terminal.request', pay())
      await wait(100)
      program.removeCard()
      await wait(5000)
      expect(of('terminal.finished')).toEqual([])
    })
  })

  it('시간이 지나면 TIMEOUT, 읽는 중에 빼면 DECLINED', async () => {
    const {client, program, of} = setup()
    await wait(10)
    void client.send('terminal.request', pay('att_1', 60))
    await wait(60_100)
    expect(of('terminal.finished')).toMatchObject([{result: 'TIMEOUT'}])
    void client.send('terminal.request', pay('att_2'))
    await wait(5)
    program.insertCard()
    await wait(500)
    program.removeCard()
    await wait(5)
    expect(of('terminal.finished')[1]).toMatchObject({attemptId: 'att_2', result: 'DECLINED', declineCode: 'CARD_REMOVED'})
  })

  it('화면과 함께 꺼졌다 켜져도 읽은 카드의 결과와 읽지 않은 시도를 안다', async () => {
    const saved = {now: null as Saved | null}
    const first = setup('APPROVE', saved)
    await wait(10)
    void first.client.send('terminal.request', pay('att_읽음'))
    await wait(5)
    first.program.insertCard()
    first.program.close()
    first.client.stop()
    const second = setup('APPROVE', saved)
    await wait(10)
    void second.client.send('terminal.request', pay('att_안읽음'))
    await wait(5)
    second.program.close()
    second.client.stop()
    const third = setup('APPROVE', saved)
    await wait(10)
    const asks = ['att_읽음', 'att_안읽음'].map(attemptId => third.client.send('terminal.last', {attemptId}))
    await wait(5)
    const [read, unread] = await Promise.all(asks)
    expect(read).toMatchObject({found: true, finished: {result: 'APPROVED'}})
    expect(unread).toMatchObject({found: true, finished: {result: 'CANCELLED', amountWon: 4000}})
  })

  describe('기록을 적지 못할 때', () => {
    const answer = async (sent: Promise<unknown>) => {
      const got = sent.catch(e => `${e.code} ${e.detail}`)
      await wait(5)
      return got
    }
    beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}))
    afterEach(() => vi.restoreAllMocks())

    it('금액을 받지 않고, 읽지 않은 시도로 남는다. 다시 적히면 같은 시도로 된다', async () => {
      const {client, program, of, saved} = setup()
      await wait(10)
      saved.full = true
      expect(await answer(client.send('terminal.request', pay()))).toBe('NOT_READY storage')
      program.insertCard()
      await wait(5000)
      expect(of('terminal.finished')).toEqual([])
      expect(await answer(client.send('terminal.last', {attemptId: 'att_1'}))).toEqual({found: false, finished: null, confirmedNone: false})
      expect(await answer(client.send('terminal.cancel', {attemptId: 'att_1'}))).toEqual({cancelled: true, alreadyRead: false})
      saved.full = false
      program.removeCard()
      void client.send('terminal.request', pay())
      await wait(5)
      program.insertCard()
      await wait(1700)
      expect(of('terminal.finished')).toMatchObject([{attemptId: 'att_1', result: 'APPROVED'}])
    })

    it.each([['APPROVE'], ['NO_RESULT_THEN_NOT_FOUND']] as const)('카드를 읽지 않고 읽었다고 하지도 않는다. 다시 적히면 다시 꽂아서 된다 (%s)', async scene => {
      const {client, program, of, saved} = setup(scene)
      await wait(10)
      void client.send('terminal.request', pay())
      await wait(5)
      saved.full = true
      program.insertCard()
      await wait(5000)
      expect(program.state.payment).toMatchObject({attemptId: 'att_1', reading: false})
      expect(of('terminal.card')).toEqual([{state: 'INSERTED', attemptId: null}])
      saved.full = false
      program.removeCard()
      program.insertCard()
      await wait(1700)
      expect(of('terminal.card').at(-1)).toEqual({state: 'INSERTED', attemptId: 'att_1'})
      expect(of('terminal.finished')).toMatchObject([{attemptId: 'att_1', result: scene === 'APPROVE' ? 'APPROVED' : 'NO_RESULT'}])
    })

    it('읽지 않은 채 거두거나 시간이 지나면 그대로 끝나고, 껐다 켜도 읽지 않은 시도다', async () => {
      const saved: Disk = {now: null}, {client, program, of} = setup('APPROVE', saved)
      await wait(10)
      void client.send('terminal.request', pay('att_1', 60))
      await wait(5)
      saved.full = true
      program.insertCard()
      await wait(60_100)
      expect(of('terminal.finished')).toMatchObject([{attemptId: 'att_1', result: 'TIMEOUT'}])
      expect(await answer(client.send('terminal.cancel', {attemptId: 'att_1'}))).toEqual({cancelled: true, alreadyRead: false})
      saved.full = false
      void client.send('terminal.request', pay('att_2'))
      await wait(5)
      saved.full = true
      expect(await answer(client.send('terminal.cancel', {attemptId: 'att_2'}))).toEqual({cancelled: true, alreadyRead: false})
      expect(await answer(client.send('terminal.cancel', {attemptId: 'att_2'}))).toEqual({cancelled: true, alreadyRead: false})
      const next = setup('APPROVE', {now: saved.now})
      await wait(10)
      for (const attemptId of ['att_1', 'att_2']) {
        expect(await answer(next.client.send('terminal.cancel', {attemptId}))).toEqual({cancelled: true, alreadyRead: false})
        expect(await answer(next.client.send('terminal.last', {attemptId}))).toMatchObject({found: true, finished: {result: 'CANCELLED'}})
      }
    })

    it('승인을 적은 뒤에 뺀 것을 적지 못하면 적힌 대로 승인이다', async () => {
      const {client, program, of, saved} = setup()
      await wait(10)
      void client.send('terminal.request', pay())
      await wait(5)
      program.insertCard()
      saved.full = true
      program.removeCard()
      await wait(1700)
      expect(of('terminal.finished')).toMatchObject([{result: 'APPROVED'}])
      expect(saved.now!.attempts['att_1']!.finished).toEqual(of('terminal.finished')[0])
    })

    it('환불하지 않고, 다시 적히면 한다', async () => {
      const {client, saved} = setup()
      const refund = () => client.send('terminal.refund', contract.commands.find(c => c.type === 'terminal.refund')!.example as never)
      await wait(10)
      saved.full = true
      expect(await answer(refund())).toBe('NOT_READY storage')
      saved.full = false
      expect(await answer(refund())).toMatchObject({refunded: true})
      expect(Object.keys(saved.now!.refunds)).toHaveLength(1)
    })
  })

  it('같은 환불을 두 번 보내도 거래번호가 같다', async () => {
    const {client} = setup()
    await wait(10)
    const refund = {refundId: 'ref_1', terminalTxId: 'T3-1', approvalNo: '1', approvedOn: '2026-12-31', amountWon: 4000}
    const first = client.send('terminal.refund', refund)
    await wait(1000)
    const second = client.send('terminal.refund', refund)
    await wait(5)
    expect(await first).toMatchObject({refunded: true, needsCard: false})
    expect(await second).toEqual(await first)
  })
})

describe('종이와 부품 장면', () => {
  describe('번호를 정해 보낸 명령', () => {
    /** 새로 찍은 종이의 수를 센다 */
    const count = (program: Program) => {
      let n = 0, before = program.state.paper
      program.watch(() => {
        const now = program.state.paper
        if (now !== before && now.length) n++
        before = now
      })
      return () => n
    }

    it('답을 받기 전에 화면이 다시 켜져 또 보내도 한 장만 찍는다', async () => {
      const {client, program} = setup(), sheets = count(program)
      await wait(10)
      void client.send('printer.ticket', ticket, 'prt_1').catch(() => {})
      client.stop()
      const next = new BridgeClient(openInside(program), null)
      bridges.push({client: next, program})
      next.start()
      await wait(10)
      const again = next.send('printer.ticket', ticket, 'prt_1')
      await wait(5)
      expect(await again).toEqual({printed: true})
      expect(sheets()).toBe(1)
    })

    it('기기까지 다시 켜져도 같은 번호면 다시 찍지 않고, 새 번호면 다시 뽑음이다', async () => {
      const saved: Disk = {now: null}, first = setup('APPROVE', saved)
      await wait(10)
      void first.client.send('printer.ticket', ticket, 'prt_1')
      await wait(5)
      const {client, program} = setup('APPROVE', saved), sheets = count(program)
      await wait(10)
      const again = client.send('printer.ticket', ticket, 'prt_1')
      await wait(5)
      expect([await again, sheets()]).toEqual([{printed: true}, 0])
      void client.send('printer.ticket', ticket, 'prt_2')
      await wait(5)
      expect(program.state.paper).toMatchObject([{kind: 'ticket', again: true}])
    })

    it('종이가 없어 못 찍은 것은 기기가 다시 켜진 뒤 같은 번호로 찍는다', async () => {
      const saved: Disk = {now: null}, first = setup('PAPER_OUT', saved)
      await wait(10)
      const failed = first.client.send('printer.ticket', ticket, 'prt_1').catch(e => e.code)
      await wait(5)
      expect(await failed).toBe('PAPER_OUT')
      const {client, program} = setup('APPROVE', saved), sheets = count(program)
      await wait(10)
      void client.send('printer.ticket', ticket, 'prt_1')
      await wait(5)
      expect(sheets()).toBe(1)
    })

    it('마지막 50장만 기억하고, 적지 못해도 번호표는 나온다', async () => {
      const {client, program, saved} = setup(), sheets = count(program)
      await wait(10)
      for (let n = 0; n < 60; n++) void client.send('printer.ticket', {...(ticket as object), orderId: `ord_${n}`} as never, `prt_${n}`)
      await wait(5)
      expect(Object.keys(saved.now!.tickets)).toEqual(Array.from({length: 50}, (_, n) => `prt_${n + 10}`))
      vi.spyOn(console, 'error').mockImplementation(() => {})
      saved.full = true
      const last = client.send('printer.ticket', ticket, 'prt_60')
      await wait(5)
      expect([await last, sheets()]).toEqual([{printed: true}, 61])
      vi.restoreAllMocks()
    })

    it('답을 기다리는 중에 같은 번호로 또 보내면 한 번만 하고 둘 다 답을 받는다', async () => {
      const {client, program} = setup(), sheets = count(program)
      const both = [client.send('printer.ticket', ticket, 'prt_1'), client.send('printer.ticket', ticket, 'prt_1')]
      await wait(20)
      expect(await Promise.all(both)).toEqual([{printed: true}, {printed: true}])
      expect(sheets()).toBe(1)
    })
  })

  it('PAPER_OUT: 뽑지 못하고, 종이를 넣으면 뽑는다. 두 번째는 다시 뽑음', async () => {
    const {client, program, hello, of} = setup('PAPER_OUT')
    await wait(10)
    expect(hello()?.printer).toBe('PAPER_OUT')
    const failed = client.send('printer.ticket', ticket).catch(e => e.code)
    await wait(5)
    expect(await failed).toBe('PAPER_OUT')
    program.setPaper('READY')
    await wait(5)
    expect(hello()?.printer).toBe('READY')
    for (const again of [false, true]) {
      void client.send('printer.ticket', ticket)
      await wait(5)
      expect(program.state.paper).toMatchObject([{kind: 'ticket', again}])
    }
    program.takePaper()
    await wait(5)
    expect(of('printer.taken')).toHaveLength(1)
  })

  it('NFC_ONLY, QR_ONLY: 하나만 있고, 없는 부품의 명령은 UNSUPPORTED', async () => {
    for (const [scene, nfc, qr] of [['NFC_ONLY', 'READY', 'NONE'], ['QR_ONLY', 'NONE', 'READY']] as const) {
      const {client, hello} = setup(scene)
      await wait(10)
      expect(hello()).toMatchObject({nfc, qr})
      const replies = [client.send('nfc.set', {url: null}).then(() => 'ok', e => e.code), client.send('qr.set', {on: true}).then(() => 'ok', e => e.code)]
      await wait(5)
      expect(await Promise.all(replies)).toEqual(scene === 'NFC_ONLY' ? ['ok', 'UNSUPPORTED'] : ['UNSUPPORTED', 'ok'])
    }
  })

  it('NFC_ERROR: 고장과 돌아옴을 알리고 hello 도 바뀐다', async () => {
    const {of, hellos} = setup('NFC_ERROR')
    await wait(10_000)
    expect(of('device.problem')).toMatchObject([{part: 'NFC', ok: false}, {part: 'NFC', ok: true}])
    expect(hellos.filter(Boolean).map(h => h!.nfc)).toEqual(['READY', 'ERROR', 'READY'])
  })

  it('부품이 실제로 빠지면 hello 의 값이 NONE 으로 바뀐다', async () => {
    const {program, hello, of} = setup()
    await wait(10)
    program.found('QR', 'NONE', '카메라 없음')
    await wait(10)
    expect(hello()?.qr).toBe('NONE')
    expect(of('device.problem')).toEqual([{part: 'QR', ok: false, detail: '카메라 없음'}])
  })

  it('QR_SCAN: 켜면 적어 둔 글을 차례로 읽는다', async () => {
    const {client, of} = setup('QR_SCAN')
    await wait(10)
    void client.send('qr.set', {on: true})
    await wait(6000)
    const texts = of('qr.scanned').map(q => q.text)
    expect(texts).toHaveLength(3)
    expect(texts.filter(t => /^ON1\/[a-z]+\/[A-Za-z0-9_-]{22}$/.test(t))).toHaveLength(2)
  })

  it('같은 QR코드는 계속 보여도 한 번만, 3초 넘게 안 보였다가 보이면 다시 알린다', async () => {
    const {client, program, of} = setup()
    await wait(10)
    expect(program.scan('가')).toBe(false)
    void client.send('qr.set', {on: true})
    await wait(5)
    for (let i = 0; i < 40; i++) {
      program.scan('가')
      await wait(150)
    }
    program.scan('나')
    await wait(3100)
    program.scan('가')
    await wait(5)
    expect(of('qr.scanned').map(q => q.text)).toEqual(['가', '나', '가'])
  })

  it('HEADSET_UNPLUGGED: 꽂혀 있다가 빠진다. 키패드는 누른 대로', async () => {
    const {of, hellos, program} = setup('HEADSET_UNPLUGGED')
    await wait(10)
    program.press('OK')
    await wait(7000)
    expect(hellos.filter(Boolean).map(h => h!.headset)).toEqual([true, false])
    expect(of('headset.changed')).toEqual([{connected: false}])
    expect(of('keypad.pressed')).toEqual([{key: 'OK'}])
  })
})

describe('말', () => {
  it('VOICE_SCRIPT: 적어 둔 말을 차례로 듣고, 그만하면 멈춘다', async () => {
    const {client, of} = setup('VOICE_SCRIPT')
    await wait(10)
    void client.send('voice.prepare', {catalogVersion: 1, catalog: coffee, stt: 'DEVICE', nlu: 'CLOUD'})
    void client.send('voice.start', {silenceMs: 800, maxMs: 15_000})
    await wait(6000)
    void client.send('voice.stop', {})
    await wait(10_000)
    expect(of('voice.heard').map(h => h.text)).toEqual(['아이스 아메리카노 큰 거 하나 줘', '방금 거 취소해 줘'])
    expect(of('voice.state').map(v => v.state).slice(0, 4)).toEqual(['LISTENING', 'HEARING', 'WRITING', 'LISTENING'])
    expect(of('voice.state').at(-1)).toEqual({state: 'OFF'})
  })

  it('메뉴 이름을 메뉴판에 맞춰 바로잡는다', async () => {
    const {client, program, of} = setup()
    await wait(10)
    void client.send('voice.prepare', {catalogVersion: 1, catalog: coffee, stt: 'DEVICE', nlu: 'CLOUD'})
    void client.send('voice.start', {silenceMs: 800, maxMs: 15_000})
    await wait(5)
    program.hear('아메리가노 하나 주세요', 400)
    await wait(5)
    expect(of('voice.heard')[0]).toMatchObject({text: '아메리카노 하나 주세요', rawText: '아메리가노 하나 주세요', audioWavBase64: null})
  })

  it('VOICE_TOO_SLOW: hello 와 준비 결과가 TOO_SLOW 이고 듣지 않는다', async () => {
    const {client, hello} = setup('VOICE_TOO_SLOW')
    await wait(10)
    const ready = client.send('voice.prepare', {catalogVersion: 1, catalog: coffee, stt: 'DEVICE', nlu: 'DEVICE'})
    const start = client.send('voice.start', {silenceMs: 800, maxMs: 15_000}).catch(e => e.code)
    await wait(5)
    expect((await ready).state).toBe('TOO_SLOW')
    expect((await ready).selfTestMs).toBeGreaterThan(1500)
    expect(await start).toBe('VOICE_NOT_READY')
    expect(hello()?.voice).toBe('TOO_SLOW')
  })
})

describe('모의 기기를 쓰지 않을 때', () => {
  const setupReal = () => setup('APPROVE', {now: null}, false)

  /** 진짜 받아쓰기. after 는 모델을 켠 뒤의 상태 */
  const hearing = (after: 'READY' | 'TOO_SLOW' | 'ERROR') => {
    const model = {step: 'LOADING' as 'LOADING' | typeof after, selfTestMs: null as number | null, name: null as string | null}
    const calls: unknown[] = []
    const host: Host = {
      voice: () => model,
      voicePrepare: async menu => {
        calls.push((menu as typeof coffee).storeId)
        await new Promise(done => setTimeout(done, 3000))
        Object.assign(model, after === 'ERROR' ? {step: after} : {step: after, selfTestMs: after === 'READY' ? 400 : 2300, name: 'tinyasr-ko'})
      },
      voiceStart: (silenceMs, maxMs) => calls.push([silenceMs, maxMs]),
      voiceStop: () => calls.push('stop'),
    }
    return {...setup('APPROVE', {now: null}, false, host), calls}
  }
  const prepare = {catalogVersion: 1, catalog: coffee as never, stt: 'DEVICE', nlu: 'CLOUD'} as const

  it('진짜 받아쓰기가 있으면 모델이 다 켜진 뒤에 말로 주문이 되고, 들은 말은 그대로 온다', async () => {
    const {client, hello, program, of, calls} = hearing('READY')
    await wait(10)
    expect(hello()?.voice).toBe('LOADING')
    expect(await Promise.all([client.send('voice.start', {silenceMs: 800, maxMs: 15_000}).catch(e => e.code), wait(5)])).toContain('VOICE_NOT_READY')
    const ready = client.send('voice.prepare', prepare)
    await wait(2000)
    expect(hello()?.voice).toBe('LOADING')
    await wait(1100)
    expect(await ready).toEqual({state: 'READY', selfTestMs: 400, stt: 'tinyasr-ko', nlu: null})
    expect(hello()?.voice).toBe('READY')
    void client.send('voice.start', {silenceMs: 800, maxMs: 15_000})
    await wait(10)
    program.hear('아메리가노 하나 주세요.', 250)
    await wait(10)
    expect(of('voice.heard')[0]).toMatchObject({text: '아메리카노 하나 주세요.', sttMs: 250})
    void client.send('voice.stop', {})
    await wait(10)
    expect(calls).toEqual([coffee.storeId, [800, 15_000], 'stop'])
  })
  it('느린 기기이거나 모델을 못 켰으면 말로 주문을 쓰지 않는다', async () => {
    for (const after of ['TOO_SLOW', 'ERROR'] as const) {
      const {client, hello} = hearing(after)
      await wait(10)
      const ready = client.send('voice.prepare', prepare)
      await wait(3100)
      expect((await ready).state).toBe(after)
      expect(hello()?.voice).toBe(after)
      expect(await Promise.all([client.send('voice.start', {silenceMs: 800, maxMs: 15_000}).catch(e => e.code), wait(5)])).toContain('VOICE_NOT_READY')
    }
  })
  it('마이크가 안 되면 말로 주문을 거두고, 조금 뒤에 다시 쓸 수 있게 한다', async () => {
    const {client, hello, program, of} = hearing('READY')
    await wait(10)
    void client.send('voice.prepare', prepare)
    await wait(3100)
    void client.send('voice.start', {silenceMs: 800, maxMs: 15_000})
    await wait(10)
    program.micFailed('마이크 권한 꺼짐')
    await wait(10)
    expect(hello()?.voice).toBe('ERROR')
    expect(of('device.problem').at(-1)).toEqual({part: 'MIC', ok: false, detail: '마이크 권한 꺼짐'})
    await wait(60_100)
    expect(hello()?.voice).toBe('READY')
  })

  it('단말기와 프린터와 말은 없고, 카메라와 NFC 는 찾은 대로다', async () => {
    const {hello, program} = setupReal()
    program.found('NFC', 'NONE')
    await wait(10)
    expect(hello()).toMatchObject({
      mock: false, terminal: {terminalId: null, status: 'NONE', supportsInquiry: false, supportsCancelByReference: false},
      printer: 'NONE', voice: 'NONE', qr: 'READY', nfc: 'NONE', cardInserted: false,
    })
    const schema = contract.commands.find(c => c.type === 'hello')!.result!.schema
    expect(mismatch(schema as never, hello())).toBeNull()
  })

  it('카드와 종이의 명령은 모두 NOT_READY 이고 아무것도 승인하거나 적지 않는다', async () => {
    const {client, of, saved, program} = setupReal()
    await wait(10)
    for (const command of contract.commands.filter(c => /^(terminal|printer|voice)\./.test(c.type))) {
      const answer = client.send(command.type as 'app.alive', command.example as never).then(() => 'OK', e => e.code)
      await wait(5)
      expect([command.type, await answer]).toEqual([command.type, command.type.startsWith('voice') ? 'VOICE_NOT_READY' : 'NOT_READY'])
    }
    program.insertCard()
    await wait(130_000)
    expect(of('terminal.finished')).toEqual([])
    expect(saved.now).toBeNull()
  })

  it('휴대폰의 QR코드는 그대로 읽는다', async () => {
    const {client, of, program} = setupReal()
    await wait(10)
    void client.send('qr.set', {on: true})
    await wait(5)
    program.scan('ON1/coffee/q3Vd7mXn0aKf2TzPLr8YwA')
    await wait(5)
    expect(of('qr.scanned')).toHaveLength(1)
  })
})
