import {afterAll, beforeAll, describe, expect, it} from 'vitest'
import {Kiosk, launch, quit, won, type Level} from './kiosk'
import {owner} from './owner'
import {phone} from './phone'

beforeAll(launch)
afterAll(quit)

/** 메뉴 하나를 몇 개까지 담을지 바꾸고 메뉴판을 공개한다 */
async function limit(k: Kiosk, itemId: string, maxQuantity: number): Promise<void> {
  const ok = await owner(k), store = '/v1/stores/coffee'
  const draft = await ok('GET', `${store}/catalog-draft`) as {publishedVersion: number; items: Array<{revision: number; value: {itemId: string}}>}
  const {revision, value} = draft.items.find(i => i.value.itemId === itemId)!
  await ok('PUT', `${store}/items/${itemId}`, {...value, maxQuantity}, revision)
  await ok('POST', `${store}/catalog/publish`, {expectedCatalogVersion: draft.publishedVersion})
}
const resting = async (k: Kiosk) => expect(await k.lights()).toContain('카드 단말기 · 쉬는 중')

describe('한 번에 1개까지인 메뉴', () => {
  it.each([1, 3] as Level[])('%i단계: 고르는 화면, 담은 메뉴, 주문 확인 어디서도 2개가 되지 않는다', async level => {
    const k = await Kiosk.open()
    await limit(k, 'ame', 1)
    try {
      const choose = async () => {
        await k.tap('opt', 'temp:ice')
        await k.tap('opt', 'size:m')
      }
      await k.start(level)
      await k.pick('ame')
      await choose()
      expect(await k.button('inc', 'draft').isDisabled()).toBe(true)
      await k.tap('add')
      await k.sees('담았어요')
      if (level === 1) expect(await k.button('inc').isDisabled()).toBe(true)
      await k.tap('item', 'ame')
      await choose()
      await k.tap('add')
      await k.sees('아메리카노는 1잔까지 담을 수 있어요')
      await k.tap('back')
      await k.tap('review')
      expect(await k.button('inc').isDisabled()).toBe(true)
      await k.sees(won(3500))
      await k.not(won(7000))
      await k.tap('pay')
      await k.insert()
      await k.sees('주문 번호')
    } finally {
      await limit(k, 'ame', 20)
    }
    await k.close()
  })
})

describe('담은 메뉴의 품절', () => {
  it('카드를 기다리는 중에 다 팔리면 알리고, 남은 것의 금액만 받는다', async () => {
    const k = await Kiosk.open()
    await k.start(1)
    await k.add('ame')
    await k.add('lemon')
    await k.toPay()
    await expect.poll(() => k.lights()).toContain('카드를 기다리는 중')
    try {
      await k.dummy('PUT', 'stock/coffee/item:lemon', {soldOut: true})
      await k.sees('레몬 탄산음료가 방금 다 팔렸어요', '담은 메뉴에서 뺐어요')
      await resting(k)
      await k.tap('close')
      await k.tap('pay')
      await expect.poll(() => k.lights()).toContain(`카드 단말기 · ${won(3500)}`)
      await k.insert()
      await k.sees('주문 번호')
    } finally {
      await k.dummy('PUT', 'stock/coffee/item:lemon', {soldOut: false})
    }
    await k.close()
  })
})

describe('휴대폰 주문 받기를 끈 매장', () => {
  it('단추가 사라지고 QR코드를 대도 받지 않는다. 다시 켜면 돌아온다', async () => {
    const k = await Kiosk.open('coffee', {parts: {QR코드: 'READY'}})
    const {qr} = await phone(k)
    await k.sees('휴대폰 주문 받기')
    try {
      await k.dummy('PUT', 'stores/coffee', {capabilities: {handoff: false}})
      await expect.poll(() => k.has('nfc')).toBe(false)
      await k.scan(qr)
      await k.sees('어디서 드세요?')
      await new Promise(r => setTimeout(r, 1000))
      await k.not('휴대폰에서 고른 메뉴를 받았어요', '카드를 꽂아 주세요')
    } finally {
      await k.dummy('PUT', 'stores/coffee', {capabilities: {handoff: true}})
    }
    await expect.poll(() => k.has('nfc')).toBe(true)
    await k.scan(qr)
    await k.sees('휴대폰에서 고른 메뉴를 받았어요', '카드를 꽂아 주세요')
    await k.close()
  })
})

/** 매장의 오늘에서 며칠 뒤 */
const seoul = (days: number) => new Date(Date.now() + 9 * 3600_000 + days * 86_400_000)
const HOURS = [['08:00', '22:00']], WEEK = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'], EVERY = Object.fromEntries(WEEK.map(d => [d, HOURS]))
const CLOSED = '지금은 여기서 주문할 수 없어요', HOME = '어디서 드세요?'

describe('AC-14e: 주문을 받지 않을 때', () => {
  it('누르지 않아도 첫 화면이 바뀌고, 새로고침해도 같고, 다시 열면 저절로 돌아온다', async () => {
    const k = await Kiosk.open('coffee', {parts: {NFC: 'READY', QR코드: 'READY'}})
    await expect.poll(() => k.lights()).toContain('QR코드 읽는 창: 켜짐 · NFC 태그: 주소 있음')
    try {
      await k.dummy('PUT', 'stores/coffee', {open: false})
      await k.sees(CLOSED, '계산대에서 도와드릴게요.')
      expect(await k.has('start')).toBe(false)
      await expect.poll(() => k.lights()).toContain('QR코드 읽는 창: 꺼짐 · NFC 태그: 비어 있음')
      await k.load()
      await k.sees(CLOSED)
    } finally {
      await k.dummy('PUT', 'stores/coffee', {open: true})
    }
    await k.sees(HOME)
    await k.part('NFC', 'READY')
    await k.part('QR코드', 'READY')
    await expect.poll(() => k.lights(), {timeout: 10_000}).toContain('QR코드 읽는 창: 켜짐 · NFC 태그: 주소 있음')
    await k.start(1)
    await k.close()
  })
  it('영업시간이 아니면 다음에 여는 때를 말한다', async () => {
    const k = await Kiosk.open()
    try {
      await k.dummy('PUT', 'stores/coffee', {hours: {[WEEK[seoul(1).getUTCDay()]!]: HOURS}})
      await k.sees(CLOSED, '내일 오전 8시에 열어요.')
    } finally {
      await k.dummy('PUT', 'stores/coffee', {hours: null})
    }
    await k.sees(HOME)
    await k.close()
  })
  it('고르던 손님은 가리지 않는다. ‘결제하기’를 누르면 같은 화면이 나오고 단말기에 금액이 가지 않는다', async () => {
    const k = await Kiosk.open()
    await k.start(1)
    await k.add('ame')
    try {
      await k.dummy('PUT', 'stores/coffee', {open: false})
      await k.tap('review')
      await k.sees('아메리카노', won(3500))
      await k.tap('pay')
      await k.sees(CLOSED)
      await resting(k)
    } finally {
      await k.dummy('PUT', 'stores/coffee', {open: true})
    }
    await k.sees(HOME)
    await k.close()
  })
})

describe('AC-14f: 키오스크 한 대만 멈췄을 때', () => {
  it('고르던 손님은 번호까지 받고, 끝나면 그 키오스크만 화면이 바뀐다', async () => {
    const other = await Kiosk.open(), k = await Kiosk.open(), ok = await owner(k)
    await k.start(1)
    await k.add('ame')
    const {deviceId} = (await ok('GET', '/v1/stores/coffee/devices') as {devices: Array<{deviceId: string; kind: string}>}).devices.filter(d => d.kind === 'KIOSK').at(-1)!
    try {
      await ok('PATCH', `/v1/devices/${deviceId}`, {paused: true})
      await k.toPay()
      await k.insert()
      await k.sees('이제 카드를 빼 주세요')
      await k.remove()
      await k.paper()
      await k.tap('reset')
      await k.sees(CLOSED, '계산대에서 도와드릴게요.')
      await other.sees(HOME)
      await other.start(1)
      await other.add('ame')
      await other.sees(won(3500))
    } finally {
      await ok('PATCH', `/v1/devices/${deviceId}`, {paused: false})
    }
    await k.sees(HOME)
    await k.close()
    await other.close()
  })
})

describe('AC-15d: 따로 쉬는 날', () => {
  it('점주가 쉬는 날을 넣으면 주문을 받지 않고 다음에 여는 때를 말한다', async () => {
    const k = await Kiosk.open(), ok = await owner(k), at = '/v1/stores/coffee/settings'
    const save = async (closedDates: string[]) => {
      const now = await ok('GET', at) as {revision: number}
      await ok('PUT', at, {...now, closedDates}, now.revision)
    }
    const date = (days: number) => seoul(days).toISOString().slice(0, 10), later = seoul(2)
    try {
      await k.dummy('PUT', 'stores/coffee', {hours: EVERY})
      await save([date(0)])
      await k.sees(CLOSED, '내일 오전 8시에 열어요.')
      await save([date(0), date(1)])
      await k.sees(`${later.getUTCMonth() + 1}월 ${later.getUTCDate()}일 오전 8시에 열어요.`)
    } finally {
      await save([])
      await k.dummy('PUT', 'stores/coffee', {hours: null})
    }
    await k.sees(HOME)
    await k.close()
  })
})
