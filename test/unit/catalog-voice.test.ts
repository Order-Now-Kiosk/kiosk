import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {FakeServer} from '../fakes/server'
import {fakeClock, openShop, pass, settle} from '../fakes/kiosk'

beforeEach(fakeClock)
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const CATALOG = 'GET /v1/stores/:id/catalog'

async function setup() {
  const server = new FakeServer()
  server.models = {stt: 'DEVICE', nlu: 'CLOUD', modelVersion: null, modelUrl: null, modelSha256: null}
  const {k, bridge} = await openShop({server})
  const publish = async (catalogVersion: number) => {
    server.catalog.catalogVersion = catalogVersion
    server.tell('catalog.published', {catalogVersion})
    await settle()
  }
  const versions = () => bridge.of('voice.prepare').map(m => m.catalogVersion)
  return {k, server, bridge, versions, publish}
}

describe('받아쓰기 메뉴판 갱신', () => {
  it('재등록한 매장과 같은 판 번호여도 이전 매장의 늦은 메뉴판과 상태 응답을 버린다', async () => {
    const {k, server, bridge, publish} = await setup()
    const releaseMenu = server.hold(CATALOG)
    await publish(2)
    const releaseHealth = server.hold('POST /v1/devices/:id/heartbeat')
    server.models = {...server.models!, modelVersion: 'old-store'}
    bridge.change({printer: 'PAPER_OUT'})
    await settle()
    k.stop()

    const next = new FakeServer()
    next.catalog.storeId = 'burger'
    next.models = k.talk.models
    await openShop({server: next, bridge})
    releaseMenu()
    releaseHealth()
    await settle()
    expect(bridge.of('voice.prepare').map(m => m.catalog)).toMatchObject([
      {storeId: 'coffee', catalogVersion: 1}, {storeId: 'burger', catalogVersion: 1},
    ])
    expect(k.menu.catalog.catalogVersion).toBe(1)
    expect(k.talk.models?.modelVersion).toBeNull()
  })

  it('같은 기기에서 다시 켜도 앞서 보낸 상태 요청의 응답은 새 설정을 덮지 않는다', async () => {
    const {k, server, bridge, versions} = await setup()
    const release = server.hold('POST /v1/devices/:id/heartbeat')
    server.models = {...server.models!, modelVersion: 'old'}
    bridge.change({printer: 'PAPER_OUT'})
    await settle()
    k.stop()
    server.models = {...server.models, modelVersion: null}
    const begun = k.begin()
    await pass(500)
    await begun
    release()
    await settle()
    expect(versions()).toEqual([1, 1])
    expect(k.talk.models?.modelVersion).toBeNull()
  })

  it('이전 판을 받는 동안 삭제된 메뉴는 늦은 답이 와도 화면과 받아쓰기에 돌아오지 않는다', async () => {
    const {k, server, bridge, versions, publish} = await setup()
    const release = server.hold(CATALOG)
    await publish(2)
    server.catalog.items = server.catalog.items.filter(i => i.itemId !== 'latte')
    await publish(3)
    release()
    await settle()
    expect(versions()).toEqual([1, 3])
    expect(k.menu.item('latte')).toBeUndefined()
    expect(bridge.of('voice.prepare').at(-1)?.catalog).toEqual(k.menu.catalog)
  })

  it('말로 주문을 꺼 둔 사이에 바뀐 판은 다시 켤 때 바로 알린다', async () => {
    const {server, versions, publish} = await setup()
    server.tell('flags.changed', {...server.capabilities, voice: false})
    await settle()
    await publish(2)
    expect(versions()).toEqual([1])
    server.tell('flags.changed', server.capabilities)
    await settle()
    expect(versions()).toEqual([1, 2])
  })

  it('새 판을 먼저 받기 시작해도 손님이 주문을 시작하면 그 세션의 판을 지킨다', async () => {
    const {k, server, versions, publish} = await setup()
    const release = server.hold(CATALOG)
    await publish(2)
    k.act('start', 'DINE_IN')
    await settle()
    release()
    await settle()
    expect(k.menu.catalog.catalogVersion).toBe(1)
    expect(versions()).toEqual([1])
    k.reset('HOME')
    await pass(50)
    expect(versions()).toEqual([1, 2])
  })

  it('상태 요청 뒤에 공개된 판은 앞서 보낸 요청의 응답보다 우선한다', async () => {
    const {server, bridge, versions, publish} = await setup()
    const release = server.hold('POST /v1/devices/:id/heartbeat')
    bridge.change({printer: 'PAPER_OUT'})
    await settle()
    await publish(2)
    release()
    await settle()
    expect(server.count(CATALOG)).toBe(2)
    expect(versions()).toEqual([1, 2])
  })
})
