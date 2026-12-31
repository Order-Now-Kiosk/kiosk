import {vi} from 'vitest'
import {Api} from '../../src/api'
import type {Db} from '../../src/api/db'
import type {LevelAdvisor} from '../../src/bridge/types'
import {Kiosk} from '../../src/state/kiosk'
import {FakeBridge, memoryDb} from './devices'
import {FakeServer} from './server'

/** 서명처럼 시계와 상관없는 일이 끝나게 둔다 */
export async function settle(): Promise<void> {
  for (let n = 0; n < 30; n++) await new Promise(r => setImmediate(r))
}
export async function pass(ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= 500) {
    await vi.advanceTimersByTimeAsync(Math.min(left, 500))
    await settle()
  }
}

export interface Shop {
  k: Kiosk
  server: FakeServer
  bridge: FakeBridge
  db: Db
  said: string[]
  cameraUse: {allow: ReturnType<typeof vi.fn>}
}
/** 켜서 첫 화면까지 간 키오스크 */
export async function openShop({server = new FakeServer(), bridge = new FakeBridge(), db = memoryDb(), recommend}: Partial<Pick<Shop, 'server' | 'bridge' | 'db'>> & {recommend?: LevelAdvisor['recommend']} = {}): Promise<Shop> {
  const api = new Api(server, 'https://api.example', db, '1.0.0'), said: string[] = [], cameraUse = {allow: vi.fn()}
  if (!(await api.identity.load())) await api.identity.register('11111111', '1.0.0')
  const k = new Kiosk({
    api, bridge, db, voice: {ready: async () => true, say: async t => (said.push(t), true), hush() {}},
    advisor: {available: async () => !!recommend, recommend: recommend ?? (async () => null)}, cameraUse, qrByCamera: true, revoked: vi.fn(), reload: vi.fn(),
  })
  const begun = k.begin()
  await pass(500)
  await begun
  await pass(500)
  return {k, server, bridge, db, said, cameraUse}
}
export function fakeClock(): void {
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'], now: Date.parse('2026-12-31T03:00:00Z')})
  vi.stubGlobal('addEventListener', () => {})
  vi.stubGlobal('removeEventListener', () => {})
}
/** 아메리카노 하나를 담고 결제 방법 화면까지 */
export async function toPay({k}: Shop): Promise<void> {
  k.act('start', 'TAKEOUT')
  await settle()
  await k.cart.add([{itemId: 'ame', options: {temp: ['ice'], size: ['m']}, quantity: 1}])
  k.act('review')
  k.act('pay')
  await settle()
}
