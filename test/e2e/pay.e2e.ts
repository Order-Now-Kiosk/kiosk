import {afterAll, beforeAll, describe, expect, it} from 'vitest'
import {Kiosk, launch, quit, won} from './kiosk'

beforeAll(launch)
afterAll(quit)

/** 아메리카노 하나를 담고 결제 방법 화면까지 */
async function atPay(level: 1 | 2 | 3 | 4 = 1): Promise<Kiosk> {
  const k = await Kiosk.open()
  await k.start(level)
  await k.add('ame')
  await k.toPay()
  return k
}
const STARTERS = ['card', 'pay', 'cash', 'tocard', 'cashcall']
/** 새 결제를 시작할 수 있는 단추가 화면에 하나도 없다 */
async function noWayToPay(k: Kiosk): Promise<void> {
  for (const a of STARTERS) expect(await k.has(a), a).toBe(false)
}

describe('카드', () => {
  it('거절되면 돈이 나가지 않았다고 말하고, 다른 카드로 다시 한다', async () => {
    const k = await atPay()
    await k.next('DECLINE')
    await k.tap('card')
    await k.insert()
    await k.sees('결제가 안 됐어요', '돈은 나가지 않았어요', '담은 메뉴 1개는 그대로 있어요', '카드를 빼 주세요')
    await noWayToPay(k)
    await k.remove()
    await k.tap('card')
    await k.insert()
    await k.sees('주문 번호')
    await k.close()
  })
  it('답이 없으면 다시 결제하지 말라고 하고, 조회해서 번호를 준다', async () => {
    const k = await atPay()
    await k.next('NO_RESULT_THEN_APPROVED')
    await k.insert()
    await k.sees('결제를 확인하고 있어요', '다시 결제하지 마세요')
    await noWayToPay(k)
    await k.sees('주문 번호')
    await k.close()
  })
  it('조회해서 거래가 없으면 그때에만 돈이 나가지 않았다고 말한다', async () => {
    const k = await atPay(3)
    await k.next('NO_RESULT_THEN_NOT_FOUND')
    await k.insert()
    await k.sees('결제를 확인하고 있어요')
    await k.not('돈은 나가지 않았어요')
    await k.sees('결제가 안 됐어요', '돈은 나가지 않았어요')
    await k.close()
  })
  it('결과를 모르는 채로 꺼졌다 켜져도 그 결제부터 끝맺는다', async () => {
    const k = await atPay()
    await k.next('NO_RESULT_THEN_APPROVED')
    await k.insert()
    await k.sees('결제를 확인하고 있어요')
    await k.page.reload()
    await k.sees('주문 번호')
    await k.close()
  })
  it('꺼졌다 켜진 뒤에 거래가 없다고 나오면, 돈이 나가지 않았으니 다시 골라 달라고 한다', async () => {
    const k = await atPay()
    await k.next('NO_RESULT_THEN_NOT_FOUND')
    await k.insert()
    await k.sees('결제를 확인하고 있어요')
    await k.page.reload()
    await k.sees('결제가 안 됐어요', '돈은 나가지 않았어요', '어디서 드세요?')
    await k.close()
  })
  it('승인 직후 기기와 끊겨도 번호가 나오고 두 번 결제하지 않는다', async () => {
    const k = await atPay()
    await k.next('DISCONNECT_AFTER_APPROVE')
    await k.insert()
    await k.sees('주문 번호')
    await k.close()
  })
  it('카드를 읽은 뒤에는 어떤 단추도 듣지 않고 직원 부르기만 된다', async () => {
    const k = await atPay()
    await k.tap('card')
    await k.insert()
    await k.sees('카드를 빼지 마세요')
    await noWayToPay(k)
    await k.force('home')
    await k.sees('카드를 빼지 마세요')
    await k.tap('staff')
    await k.sees('직원을 불렀어요')
    await k.sees('주문 번호')
    await k.close()
  })
  it('카드를 안 빼면 다시 말한다', async () => {
    const k = await atPay()
    await k.next('CARD_LEFT_IN')
    await k.insert()
    await k.sees('이제 카드를 빼 주세요')
    await k.sees('카드가 아직 꽂혀 있어요')
    await k.remove()
    await k.sees('번호표를 뽑아 주세요')
    await k.close()
  })
  it('기다리는 중에 메뉴를 고치면 앞의 결제를 거두고 새 금액으로 다시 받는다', async () => {
    const k = await atPay()
    await k.tap('card')
    await k.sees('카드를 꽂아 주세요')
    await k.tap('pay')
    await k.tap('review')
    await k.tap('inc')
    await k.sees(won(7000))
    await k.tap('pay')
    await k.sees('결제하시겠어요')
    await k.insert()
    await k.sees('카드를 빼지 마세요', won(7000))
    await k.sees('주문 번호')
    await k.close()
  })
})

describe('두고 간 카드', () => {
  it('앞 손님의 카드로는 결제하지 않고, 뺐다가 다시 꽂아야 읽는다', async () => {
    const k = await atPay()
    await k.tap('cash')
    await k.insert()
    await k.tap('close')
    await k.sees('카드를 뺐다가 다시 꽂아 주세요')
    await k.tap('close')
    await k.tap('home')
    await k.tap('reset')
    await k.sees('카드가 아직 꽂혀 있어요', '카드를 빼 주세요')
    await k.tap('close')

    await k.start(3)
    await k.add('latte')
    await k.toPay()
    await k.sees('카드가 아직 꽂혀 있어요')
    await new Promise(r => setTimeout(r, 3000))
    await k.not('카드를 빼지 마세요', '주문 번호')
    await k.remove()
    await k.page.locator('#k .dlg').waitFor({state: 'detached'})
    await k.insert()
    await k.sees('주문 번호')
    await k.close()
  })
})

describe('종이와 현금', () => {
  it('번호표가 떨어졌으면 번호를 기억해 달라고 한다', async () => {
    const k = await atPay()
    await k.press('없음')
    await k.insert()
    await k.sees('이제 카드를 빼 주세요')
    await k.remove()
    await k.sees('번호를 기억하거나 사진을 찍어 주세요')
    await k.close()
  })
  it('번호표에 번호와 메뉴, 금액이 찍힌다', async () => {
    const k = await atPay()
    await k.insert()
    await k.sees('이제 카드를 빼 주세요')
    await k.remove()
    await k.sees('번호표를 뽑아 주세요')
    const number = /주문 번호 (\d+)/.exec(await k.text())![1]!, paper = await k.printed()
    expect(paper).toContain(`번호 ${number}`)
    expect(paper).toContain('아메리카노 × 1')
    expect(paper).toContain(`합계 ${won(3500)}`)
    await k.close()
  })
  it.each([1, 3, 4] as const)('%i단계: 현금은 직원을 부르고, 직원이 받으면 번호가 나온다', async level => {
    const k = await atPay(level)
    await k.tap('cash')
    await k.sees('현금은 직원이 받아요', won(3500))
    await k.tap('cashcall')
    await k.sees('직원이 현금을 받으러 와요')
    await k.sees('주문 번호')
    await k.close()
  })
  it('직원을 기다리다 카드로 바꾼다', async () => {
    const k = await atPay()
    await k.tap('cash')
    await k.tap('cashcall')
    await k.sees('직원이 현금을 받으러 와요')
    await k.tap('cashno')
    await k.sees('카드를 꽂아 주세요')
    await k.insert()
    await k.sees('주문 번호')
    await k.close()
  })
})

describe('취소와 환불', () => {
  it('매니저가 취소하면 단말기로 돌려주고 손님 화면에 돌려받은 금액이 나온다', async () => {
    const k = await atPay()
    await k.insert()
    await k.sees('이제 카드를 빼 주세요')
    const ask = async <T = Record<string, string>>(method: string, path: string, body: unknown = null, headers = {}) => {
      const r = await k.ask(method, path, body, headers)
      expect(r.status, `${path} ${JSON.stringify(r.body)}`).toBeLessThan(300)
      return r.body as T
    }
    // 더미가 정한 점주 번호와 비밀번호(안내 파일의 demo)
    const {challengeId} = await ask('POST', '/v1/auth/phone', {phone: '01000000000'}), {tokens} = await ask<{tokens: {accessToken: string}}>('POST', '/v1/auth/phone/verify', {challengeId, code: '123456'}), manager = {authorization: `Bearer ${tokens.accessToken}`}
    const number = Number(/주문 번호 (\d+)/.exec(await k.text())![1])
    const {orders} = await ask<{orders: Array<{orderId: string; ticket: {number: number} | null; payment: {attemptId: string}}>}>('GET', '/v1/stores/coffee/orders', null, manager), order = orders.find(o => o.ticket?.number === number)!
    await ask('POST', `/v1/orders/${order.orderId}/refunds`, {attemptId: order.payment.attemptId, amountWon: 3500, reason: 'CUSTOMER_REQUEST', pin: '000000'}, manager)
    await k.sees('주문이 취소됐어요', '낸 돈 3,500원은 돌려 드렸어요')
    await k.not('주문 번호')
    await k.close()
  })
})
