// 주소로 붙은 밖의 기기 프로그램이 모의일 때. 진짜 소켓으로 붙는다.
import {afterEach, describe, expect, it} from 'vitest'
import {WebSocketServer} from 'ws'
import contract from '../../contracts/device-bridge.json'
import {createBridge} from '../../src/bridge/index'
import {Program} from '../../src/bridge/program'
import type {Saved} from '../../src/bridge/program'
import type {Bridge, BridgeEvent, CommandType, Hello} from '../../src/bridge/types'

const ends: Array<() => void> = []
afterEach(() => ends.splice(0).forEach(end => end()))

/** hello 의 mock 값만 바꿔 실제 기기 프로그램인 척할 수 있다 */
async function setup({mock, says = true}: {mock: boolean; says?: boolean}) {
  const saved: {now: Saved | null} = {now: null}
  const program = new Program({memory: {load: () => null, save: s => void (saved.now = s)}})
  const server = new WebSocketServer({host: '127.0.0.1', port: 0})
  server.on('connection', socket => {
    const link = program.connect(text => socket.send(text.replace('"mock":true', `"mock":${says}`)), () => socket.close())
    socket.on('message', data => link.receive(String(data)))
    socket.on('close', link.closed)
  })
  await new Promise(done => server.once('listening', done))
  const {bridge, Panel} = createBridge({url: `ws://127.0.0.1:${(server.address() as {port: number}).port}`, secret: null, mock, storeId: () => null, handoffPush: false})
  const events: BridgeEvent[] = []
  let hello: Hello | null = null
  bridge.onEvent(e => events.push(e))
  bridge.onHello(h => (hello = h))
  ends.push(() => (bridge.stop(), program.close(), server.close()))
  return {program, saved, bridge, Panel, events, hello: () => hello}
}
const example = (type: string) => contract.commands.find(c => c.type === type)!.example as never
const answer = (bridge: Bridge, type: string) => bridge.send(type as CommandType, example(type)).then(() => 'OK', e => e.code)

describe('밖의 기기 프로그램', () => {
  it('더미가 아닌 서버인데 모의라고 하면 카드·환불·종이·말을 맡기지 않는다', async () => {
    const {program, saved, bridge, Panel, events, hello} = await setup({mock: false})
    bridge.start()
    await expect.poll(hello).toMatchObject({
      mock: true, terminal: {terminalId: null, status: 'NONE', supportsInquiry: false, supportsCancelByReference: false}, printer: 'NONE', voice: 'NONE', qr: 'READY',
    })
    for (const {type} of contract.commands.filter(c => /^(terminal|printer|voice)\./.test(c.type)))
      expect([type, await answer(bridge, type)]).toEqual([type, type.startsWith('voice') ? 'VOICE_NOT_READY' : 'NOT_READY'])
    program.insertCard()
    program.setPaper('PAPER_OUT')
    expect(await answer(bridge, 'qr.set')).toBe('OK')
    program.scan('ON1/coffee/q3Vd7mXn0aKf2TzPLr8YwA')
    await expect.poll(() => events.map(e => e.type)).toEqual(['qr.scanned'])
    expect(hello()).toMatchObject({printer: 'NONE', cardInserted: false})
    expect([program.state.payment, saved.now, Panel]).toEqual([null, null, null])
  })

  it('이어지기 전에 보낸 환불과 결제도 모의 기기로 넘어가지 않는다', async () => {
    const {program, saved, bridge, hello} = await setup({mock: false})
    const sent = [answer(bridge, 'terminal.refund'), answer(bridge, 'terminal.request')]
    bridge.start()
    await expect.poll(hello).not.toBeNull()
    expect(await Promise.all(sent)).toEqual(['NOT_READY', 'NOT_READY'])
    expect([program.state.payment, saved.now]).toEqual([null, null])
  })

  it.each([
    ['모의를 켰으면', {mock: true, says: true}],
    ['실제 기기 프로그램이면', {mock: false, says: false}],
  ])('%s 모두 맡긴다', async (_, how) => {
    const {program, bridge, hello} = await setup(how)
    bridge.start()
    await expect.poll(hello).toMatchObject({mock: how.says, terminal: {status: 'READY'}, printer: 'READY', voice: 'READY'})
    expect([await answer(bridge, 'terminal.refund'), await answer(bridge, 'terminal.request')]).toEqual(['OK', 'OK'])
    program.insertCard()
    await expect.poll(hello).toMatchObject({cardInserted: true})
    expect(program.state.payment).toMatchObject({reading: true})
  })
})
