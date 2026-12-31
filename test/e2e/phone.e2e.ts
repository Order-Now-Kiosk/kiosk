import {afterAll, beforeAll, describe, expect, it} from 'vitest'
import {ulid} from '../../src/bridge/ulid'
import {Kiosk, launch, quit, won, type StoreId} from './kiosk'

beforeAll(launch)
afterAll(quit)

interface Phone {
  token: {authorization: string}
  cart: {cartId: string; revision: number}
  qr: string
}
/** 앱이 하는 일: 비회원으로 시작해 메뉴를 담고 QR코드를 받는다 */
async function phone(k: Kiosk, {storeId = 'coffee', textLevel, fulfillment = 'TAKEOUT'}: {storeId?: StoreId; textLevel?: number; fulfillment?: string | null} = {}): Promise<Phone> {
  const item = {coffee: {itemId: 'ame', options: {temp: ['ice'], size: ['l']}}, burger: {itemId: 'fries', options: {}}, korean: {itemId: 'doen', options: {}}}[storeId]
  const ok = async (path: string, body: unknown, headers: Record<string, string> = {}) => {
    const r = await k.ask('POST', path, body, headers)
    if (r.status > 299) throw new Error(`${path} ${r.status} ${JSON.stringify(r.body)}`)
    return r.body as Record<string, never>
  }
  const guest = await ok('/v1/auth/guest', {installationId: `ins_${ulid()}`, platform: 'ANDROID'}), token = {authorization: `Bearer ${guest['accessToken']}`}
  const session = await ok('/v1/sessions', {storeId, channel: 'APP', atStore: true, ...(fulfillment ? {fulfillment} : {})}, token), actionId = `act_${ulid()}`
  const cart = await ok(`/v1/carts/${session['cartId']}/commands`, {op: 'ADD', actionId, expectedRevision: session['cartRevision'], source: 'TOUCH', lines: [{...item, quantity: 1}]}, {...token, 'idempotency-key': actionId}) as unknown as Phone['cart']
  const code = await ok('/v1/handoff-codes', {cartId: cart.cartId, expectedRevision: cart.revision, ...(textLevel ? {textLevel} : {})}, token)
  return {token, cart, qr: code['qrText']!}
}
const QR = {parts: {QR코드: 'READY'}}

describe('휴대폰에서 고른 메뉴 받기', () => {
  it.each(['coffee', 'burger', 'korean'] as StoreId[])('%s: QR코드를 읽으면 바로 카드 화면이고, 결제하면 번호가 나온다', async storeId => {
    const k = await Kiosk.open(storeId, QR)
    await k.sees('휴대폰 주문 받기')
    const {qr} = await phone(k, {storeId})
    await k.scan(qr)
    await k.sees('휴대폰에서 고른 메뉴를 받았어요', '아직 결제 전이에요', '카드를 꽂아 주세요')
    await k.insert()
    await k.sees('이제 카드를 빼 주세요')
    await k.remove()
    await k.sees('준비되면 휴대폰이 울려요')
    await k.close()
  })
  it('글자 크기는 휴대폰이 더 클 때만 따라간다', async () => {
    const k = await Kiosk.open('coffee', QR)
    await k.scan((await phone(k, {textLevel: 3})).qr)
    await k.sees('휴대폰에서 고른 메뉴를 받았어요')
    expect(await k.level()).toBe(3)
    for (const a of ['staff', 'pay']) expect(await k.inside(a), a).toBe(true)
    await k.insert()
    await k.sees('이제 카드를 빼 주세요')
    await k.remove()
    await k.tap('reset')
    await k.sees('어디서 드세요?')
    expect(await k.level()).toBe(1)
    await k.close()
  })
  it('넘어온 메뉴의 수량을 키오스크에서 바꾸면 바뀐 금액으로 결제하고, 휴대폰의 주문도 같다', async () => {
    const k = await Kiosk.open('coffee', QR), p = await phone(k)
    await k.scan(p.qr)
    await k.sees('카드를 꽂아 주세요')
    await k.tap('pay')
    await k.tap('review')
    await k.tap('inc')
    await k.sees(won(8000))
    await k.tap('pay')
    await k.not('어디서 드세요?')
    await k.insert()
    await k.sees('이제 카드를 빼 주세요')
    const number = Number(/주문 번호 (\d+)/.exec(await k.text())![1])
    const {orders} = (await k.ask('GET', '/v1/me/orders?active=true', null, p.token)).body as {orders: Array<{totalWon: number; ticket: {number: number}; lines: Array<{quantity: number}>}>}
    expect(orders.map(o => [o.totalWon, o.ticket.number, o.lines[0]!.quantity])).toEqual([[8000, number, 2]])
    await k.close()
  })
  it('한 번 쓴 QR코드는 다시 받지 않는다', async () => {
    const k = await Kiosk.open('coffee', QR), {qr} = await phone(k)
    await k.scan(qr)
    await k.sees('카드를 꽂아 주세요')
    await k.insert()
    await k.sees('이제 카드를 빼 주세요')
    await k.remove()
    await k.tap('reset')
    await k.sees('어디서 드세요?')
    await k.scan(qr)
    await k.sees('시간이 지났어요')
    await k.close()
  })
  it('먹고 갈지 정하지 않았으면 그것부터 묻는다', async () => {
    const k = await Kiosk.open('coffee', QR)
    await k.scan((await phone(k, {fulfillment: null})).qr)
    await k.sees('어디서 드세요?')
    await k.tap('dine', 'DINE_IN')
    await k.sees('카드를 꽂아 주세요')
    await k.insert()
    await k.sees('주문 번호')
    await k.close()
  })
  it('받을 수 없는 QR코드는 까닭을 말한다', async () => {
    const k = await Kiosk.open('coffee', QR)
    await k.scan('https://example.com/')
    await k.sees('주문 앱의 QR코드를 대 주세요')
    await k.tap('close')
    await k.scan('ON1/burger/AAAAAAAAAAAAAAAAAAAAAA')
    await k.sees('다른 매장에서 고른 메뉴예요')
    await k.tap('close')
    await k.scan('ON1/coffee/q3Vd7mXn0aKf2TzPLr8YwA')
    await k.sees('시간이 지났어요')
    await k.close()
  })
  it('고르던 주문이 있으면 받지 않고, 고르던 것은 그대로 둔다', async () => {
    const k = await Kiosk.open('coffee', QR)
    const {qr} = await phone(k)
    await k.start(1)
    await k.add('latte')
    await k.scan(qr)
    await k.sees('지금 고르던 주문이 있어요')
    await k.tap('close')
    await k.sees('카페라떼', won(4500))
    await k.close()
  })
  it('휴대폰에서 되가져가면 첫 화면으로 돌아간다', async () => {
    const k = await Kiosk.open('coffee', QR), p = await phone(k)
    await k.scan(p.qr)
    await k.sees('휴대폰에서 고른 메뉴를 받았어요')
    const cart = (await k.ask('GET', `/v1/carts/${p.cart.cartId}`, null, p.token)).body as {lockedByHandoffId: string}
    const r = await k.ask('POST', `/v1/handoffs/${cart.lockedByHandoffId}/release`, {by: 'APP'}, p.token)
    expect(r.status).toBeLessThan(300)
    await k.sees('메뉴를 휴대폰으로 돌려보냈어요', '어디서 드세요?')
    await k.close()
  })
})

describe('부품에 따라', () => {
  it.each([
    [{NFC: 'READY', QR코드: 'NONE'}, '휴대폰을 대 주세요'],
    [{NFC: 'NONE', QR코드: 'READY'}, '앱의 QR코드를 대 주세요'],
    [{NFC: 'READY', QR코드: 'READY'}, '휴대폰이나 앱의 QR코드를 대 주세요'],
  ])('%o 이면 “%s”', async (parts, words) => {
    const k = await Kiosk.open('coffee', {parts})
    await k.tap('nfc')
    await k.sees(words)
    await k.close()
  })
  it('둘 다 없으면 단추를 감춘다', async () => {
    const k = await Kiosk.open('coffee', {parts: {NFC: 'NONE', QR코드: 'NONE'}})
    expect(await k.has('nfc')).toBe(false)
    await k.close()
  })
  it('NFC 태그에는 매장 주소가 실리고, 카드 화면에서는 비운다', async () => {
    const k = await Kiosk.open('coffee', {parts: {NFC: 'READY', QR코드: 'NONE'}})
    await expect.poll(() => k.lights(), {timeout: 10_000}).toContain('NFC 태그: 주소 있음')
    await k.start(1)
    await k.add('ame')
    await k.toPay()
    await k.tap('card')
    await expect.poll(() => k.lights(), {timeout: 10_000}).toContain('NFC 태그: 비어 있음')
    await k.close()
  })
})
