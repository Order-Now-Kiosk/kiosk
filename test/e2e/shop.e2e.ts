import {afterAll, beforeAll, describe, expect, it} from 'vitest'
import {Kiosk, launch, quit, won, type Level} from './kiosk'
import {phone} from './phone'

beforeAll(launch)
afterAll(quit)

/** 점주로 들어가 메뉴 하나를 몇 개까지 담을지 바꾸고 메뉴판을 공개한다 */
async function limit(k: Kiosk, itemId: string, maxQuantity: number): Promise<void> {
  const ok = async (method: string, path: string, body: unknown = null, headers: Record<string, string> = {}) => {
    const r = await k.ask(method, path, body, headers)
    if (r.status > 299) throw new Error(`${path} ${r.status} ${JSON.stringify(r.body)}`)
    return r.body as Record<string, never>
  }
  const {challengeId} = await ok('POST', '/v1/auth/phone', {phone: '01000000000'}), {tokens} = await ok('POST', '/v1/auth/phone/verify', {challengeId, code: '123456'}) as never as {tokens: {accessToken: string}}
  const token = {authorization: `Bearer ${tokens.accessToken}`, 'x-client': 'manager/1.0.0'}, store = '/v1/stores/coffee'
  const draft = await ok('GET', `${store}/catalog-draft`, null, token) as never as {publishedVersion: number; items: Array<{revision: number; value: {itemId: string}}>}
  const {revision, value} = draft.items.find(i => i.value.itemId === itemId)!
  await ok('PUT', `${store}/items/${itemId}`, {...value, maxQuantity}, {...token, 'if-match': `"${revision}"`})
  await ok('POST', `${store}/catalog/publish`, {expectedCatalogVersion: draft.publishedVersion}, token)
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

describe('결제하기 직전에 멈춘 매장', () => {
  it('주문을 받지 않는다고 말하고 단말기에 금액이 가지 않는다', async () => {
    const k = await Kiosk.open()
    await k.start(1)
    await k.add('ame')
    await k.tap('review')
    try {
      await k.dummy('PUT', 'stores/coffee', {open: false})
      await k.tap('pay')
      await k.sees('지금은 주문을 받지 않아요')
      await resting(k)
      await k.not('카드를 꽂아 주세요')
    } finally {
      await k.dummy('PUT', 'stores/coffee', {open: true})
    }
    await k.close()
  })
})
