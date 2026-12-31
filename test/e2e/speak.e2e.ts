import {afterAll, beforeAll, describe, expect, it} from 'vitest'
import {Kiosk, launch, quit, won} from './kiosk'

beforeAll(launch)
afterAll(quit)

describe('말로 주문', () => {
  it('한마디로 담고, 되물으면 눌러서 답하고, 방금 것을 취소한다', async () => {
    const k = await Kiosk.open()
    await k.start(1)
    await k.tap('mic')
    await k.sees('듣고 있어요')
    await k.hear('아이스 아메리카노 큰 거 하나 줘')
    await k.sees('담았어요', won(4000))
    await k.hear('카페라떼 하나 주세요')
    await k.sees('이 메뉴는 안 담을래요')
    await k.tap('askans', 'hot')
    await k.sees('이 메뉴는 안 담을래요')
    await k.tap('askans', 'm')
    await k.sees(won(8500))
    await k.hear('방금 거 취소해 줘')
    await k.sees('뺐어요', won(4000))
    await k.close()
  })
  it('첫 화면에서 바로 말해도 된다', async () => {
    const k = await Kiosk.open('korean')
    await k.tap('mic')
    await k.hear('된장찌개 두 개 주세요')
    await k.sees('담았어요', won(18000))
    await k.close()
  })
  it('알레르기를 물으면 답을 지어내지 않고 직원을 권한다', async () => {
    const k = await Kiosk.open()
    await k.start(3)
    await k.tap('mic')
    await k.hear('카페라떼에 땅콩 들어가요?')
    await k.sees('직원 부르기', '괜찮아요')
    await k.tap('staff')
    await k.sees('직원을 불렀어요')
    await k.close()
  })
  it('못 알아들으면 화면에서 골라 달라고 한다', async () => {
    const k = await Kiosk.open()
    await k.start(1)
    await k.tap('mic')
    await k.hear('어제 비가 왔지')
    await k.sees(/잘 못|다시|골라/)
    await k.close()
  })
  it('매장이 말로 주문을 끄면 단추가 사라지고 주문은 이어진다', async () => {
    const k = await Kiosk.open()
    await k.start(1)
    await k.add('ame')
    try {
      await k.dummy('PUT', 'stores/coffee', {capabilities: {voice: false}})
      await expect.poll(() => k.has('mic'), {timeout: 20_000}).toBe(false)
      await k.sees(won(3500))
    } finally {
      await k.dummy('PUT', 'stores/coffee', {capabilities: {voice: true}})
    }
    await k.close()
  })
})

describe('소리로 주문', () => {
  it('이어폰을 꽂고 키패드만으로 주문을 마친다', async () => {
    const k = await Kiosk.open()
    expect(await k.heardAloud()).toEqual([])
    await k.press('이어폰 꽂기')
    const last = async () => (await k.heardAloud()).at(-1) ?? ''
    await expect.poll(last).toContain('소리로 안내할게요')
    /** 듣고 싶은 말이 나올 때까지 내려가서 고른다 */
    const choose = async (words: RegExp) => {
      for (let n = 0; n < 30; n++) {
        const now = await last(), item = /[^.?!]*\. (?=\d+개 중 \d+번째)/.exec(now)?.[0] ?? now
        if (words.test(item)) break
        await k.press('다음')
        await expect.poll(last).not.toBe(now)
      }
      const before = (await k.heardAloud()).length
      await k.press('고르기')
      await expect.poll(async () => (await k.heardAloud()).length, {timeout: 15_000}).toBeGreaterThan(before)
      await new Promise(r => setTimeout(r, 400))
    }
    await choose(/포장하기/)
    await choose(/커피/)
    await choose(/아메리카노/)
    await choose(/차가운|아이스|시원/)
    await choose(/작은|보통|톨|중간/)
    await choose(/담아 주세요/)
    await k.sees('더 드실 거 있으세요?')
    await choose(/결제/)
    await choose(/카드로/)
    await k.insert()
    await expect.poll(async () => (await k.heardAloud()).join(' '), {timeout: 15_000}).toMatch(/번호는 \d+번이에요.*카드를 빼 주세요/)
    await k.remove()
    await expect.poll(last, {timeout: 15_000}).toContain('번호표를 뽑아 주세요')
    await k.paper()
    await expect.poll(last, {timeout: 15_000}).toContain('가져다')
    await k.close()
  })
  it('이어폰을 빼면 말을 멈추고 담은 메뉴는 그대로다', async () => {
    const k = await Kiosk.open()
    await k.start(3)
    await k.add('ame')
    await k.press('이어폰 꽂기')
    await expect.poll(async () => (await k.heardAloud()).length).toBeGreaterThan(0)
    await k.press('이어폰 빼기')
    const n = (await k.heardAloud()).length
    await k.tap('home')
    await k.sees('담은 메뉴 1개가 모두 지워져요')
    expect((await k.heardAloud()).length).toBe(n)
    await k.close()
  })
})
