import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import contract from '../../contracts/errors.json'
import {Api, ApiError, createApi, Feed, newKey, NoAnswer, type ServerEvent} from '../../src/api'
import type {SocketEvents} from '../../src/api/transport'
import {memoryDb} from '../fakes/devices'
import {fakeClock, pass, settle} from '../fakes/kiosk'
import {FakeServer} from '../fakes/server'

const START = 'POST /v1/sessions', TOKEN = 'POST /v1/devices/:id/token'
const BASE = 'https://api.example'
async function device(server = new FakeServer(), db = memoryDb()) {
  const api = new Api(server, BASE, db, '1.0.0')
  await api.identity.register('11111111', '1.0.0')
  return {api, server, db}
}
beforeEach(fakeClock)
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('기기 등록과 토큰', () => {
  it('공개키만 보내고, 개인키는 꺼낼 수 없다', async () => {
    const {api, server} = await device(), jwk = (server.sent('POST /v1/devices')[0]!.body as {publicKeyJwk: object}).publicKeyJwk
    expect(Object.keys(jwk).sort()).toEqual(['crv', 'kty', 'x', 'y'])
    expect(api.identity.current!.key.extractable).toBe(false)
  })
  it('등록은 서버 주소와 지점마다 남고, 다시 켜면 그대로 쓴다', async () => {
    const {api, server, db} = await device()
    const again = new Api(server, BASE, db, '1.0.0'), other = new Api(server, 'https://other.example', db, '1.0.0')
    expect((await again.identity.load())?.deviceId).toBe(api.identity.current!.deviceId)
    expect(await again.identity.load('burger')).toBeNull()
    expect(await other.identity.load()).toBeNull()
  })
  it('토큰은 하나를 나눠 쓰고, 끝나기 1분 전부터 새로 받는다', async () => {
    const {api, server} = await device()
    await Promise.all([api.stock(), api.stock(), api.stock()])
    expect(server.count(TOKEN)).toBe(1)
    await pass(13 * 60_000)
    await api.stock()
    expect(server.count(TOKEN)).toBe(1)
    await pass(65_000)
    await api.stock()
    expect(server.count(TOKEN)).toBe(2)
  })
  it('토큰을 받아 주지 않으면 한 번만 새로 받아 다시 한다', async () => {
    const {api, server} = await device()
    server.fail(START, 'UNAUTHENTICATED')
    await api.startSession()
    expect([server.count(START), server.count(TOKEN)]).toEqual([2, 2])
  })
})

describe('다시 보내기', () => {
  it('답이 없으면 1초, 3초 뒤에 같은 열쇠로 다시 보낸다', async () => {
    const {api, server} = await device()
    server.loseAnswer(START)
    const session = api.startSession()
    await settle()
    expect(server.count(START)).toBe(1)
    await pass(1100)
    await session
    const sent = server.sent(START)
    expect(sent).toHaveLength(2)
    expect(sent[0]!.headers['idempotency-key']).toBe(sent[1]!.headers['idempotency-key'])
    expect(sent[0]!.headers['x-client']).toBe('kiosk/1.0.0')
  })
  it('서버가 거절한 것은 다시 보내지 않고, 화면에 보일 말은 errors.json 의 것이다', async () => {
    const {api, server} = await device()
    server.fail(START, 'STORE_CLOSED')
    const e = await api.startSession().catch((x: unknown) => x)
    expect(e).toBeInstanceOf(ApiError)
    expect(e).toMatchObject({code: 'STORE_CLOSED', screen: expect.stringMatching(/./)})
    expect(server.count(START)).toBe(1)
  })
  it('화면에 보일 말에 채우지 않은 칸이 남지 않는다', () => {
    const screens = contract.errors.map(e => new ApiError(e.http, {code: e.code}).screen)
    expect(screens.filter(t => /[{}]/.test(t))).toEqual([])
    expect(new ApiError(422, {code: 'QUANTITY_LIMIT'}).screen).toBe('한 번에 20개까지 담을 수 있어요.')
  })
  it('잠깐 쉬라고 하면 그만큼 쉬고 한 번 더 한다', async () => {
    const {api, server} = await device()
    server.fail(START, 'RATE_LIMITED', {retryAfterSec: 5})
    const session = api.startSession()
    await pass(4500)
    expect(server.count(START)).toBe(1)
    await pass(1000)
    await session
    expect(server.count(START)).toBe(2)
  })
  it('끝까지 답이 없으면 거절과 다른 오류를 준다', async () => {
    const {api, server} = await device()
    await api.stock()
    server.down = true
    const asked = api.stock().catch((e: unknown) => e)
    await pass(5000)
    expect(await asked).toBeInstanceOf(NoAnswer)
  })
  it('열쇠는 부를 때마다 다르다', () => {
    expect(newKey('ord')).not.toBe(newKey('ord'))
  })
})

describe('이벤트', () => {
  it('1·2·5·10초 간격으로 다시 붙고, 마지막으로 처리한 것 뒤부터 받는다', async () => {
    const {api, db} = await device(), at: number[] = [], paths: string[] = [], t0 = Date.now()
    let live: SocketEvents
    vi.spyOn(api['transport' as never] as FakeServer, 'open').mockImplementation((path, _protocols, events) => {
      at.push(Math.round((Date.now() - t0) / 1000))
      paths.push(path)
      live = events
      if (at.length > 1) setTimeout(() => events.close(1006))
      else setTimeout(events.open)
      return {send() {}, close() {}}
    })
    const got: ServerEvent[] = [], feed = new Feed(api, db, async e => void got.push(e), () => {})
    await feed.start()
    await pass(100)
    live!.message(JSON.stringify({seq: 41, type: 'stock.changed', entityId: 'a', revision: 2, data: {}}))
    live!.message(JSON.stringify({seq: 42, type: 'stock.changed', entityId: 'a', revision: 1, data: {}}))
    await settle()
    expect(got).toHaveLength(1)
    live!.close(1006)
    await pass(40_000)
    feed.stop()
    expect(at.slice(0, 7).map((t, i) => (i ? t - at[i - 1]! : 0))).toEqual([0, 1, 2, 5, 10, 10, 10])
    expect(paths[0]).not.toContain('after')
    expect(paths[1]).toContain('after=42')
  })
})

describe('이벤트의 토큰', () => {
  it('토큰이 끝났다고(4401) 닫히면 새로 받아 다시 붙고, 그냥 끊긴 것이면 있던 것으로 붙는다', async () => {
    const {api, server, db} = await device(), feed = new Feed(api, db, async () => {}, () => {})
    await feed.start()
    await pass(100)
    expect(server.count(TOKEN)).toBe(1)
    server.close(1006)
    await pass(1500)
    expect([server.count(TOKEN), feed.open]).toEqual([1, true])
    server.close(4401)
    await pass(1500)
    expect([server.count(TOKEN), feed.open]).toEqual([2, true])
    feed.stop()
  })
})

describe('안내 파일', () => {
  const answer = (status: number, body: string) => vi.stubGlobal('fetch', async () => new Response(body, {status}))
  it('없으면 실제 서버로 본다', async () => {
    answer(404, 'not found')
    expect(await createApi(BASE, memoryDb(), '1')).toMatchObject({codes: null, apart: false, dummy: false})
    answer(200, '<html>')
    expect(await createApi(BASE, memoryDb(), '1')).toMatchObject({codes: null, apart: false, dummy: false})
  })
  it('못 읽었으면 실제 서버라고 넘겨짚지 않는다', async () => {
    answer(503, '')
    await expect(createApi(BASE, memoryDb(), '1')).rejects.toBeInstanceOf(NoAnswer)
    vi.stubGlobal('fetch', async () => Promise.reject(new TypeError('끊김')))
    await expect(createApi(BASE, memoryDb(), '1')).rejects.toBeInstanceOf(NoAnswer)
  })
  it('더미라고 적혀 있지 않으면 더미로 치지 않는다. 모의 단말기의 가짜 승인이 진짜 서버로 가면 안 된다', async () => {
    answer(200, JSON.stringify({api: 'ordernow', transport: 'http', demo: {registrationCodes: {coffee: '11111111'}}}))
    expect(await createApi(BASE, memoryDb(), '1')).toMatchObject({dummy: false})
  })
  it('더미면 등록 번호와 나뉜 더미인지를 알려 준다', async () => {
    answer(200, JSON.stringify({api: 'ordernow', dummy: true, transport: 'http', crossDevice: true, demo: {registrationCodes: {coffee: '11111111'}}}))
    expect(await createApi(BASE, memoryDb(), '1')).toMatchObject({codes: {coffee: '11111111'}, apart: false, dummy: true})
  })
})
