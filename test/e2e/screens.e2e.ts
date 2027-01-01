import {chromium} from 'playwright-core'
import {afterAll, beforeAll, describe, expect, inject, it} from 'vitest'
import {Kiosk, launch, quit, won} from './kiosk'

beforeAll(launch)
afterAll(quit)

describe('네 가지 화면', () => {
  it('천천히: 큰 컵 두 잔이면 고른 것과 10,000원이 보인다', async () => {
    const k = await Kiosk.open()
    await k.start(4)
    await k.pick('latte')
    await k.tap('ans', 'temp:ice')
    await k.sees('470 mL')
    await k.tap('ans', 'size:l')
    await k.tap('inc', 'draft')
    await k.sees('큰 컵', '470 mL', '2잔', won(10_000))
    await k.close()
  })
  it('전골: 두 사람 양과 밥 두 공기면 26,000원이고, 수량 단추가 없고, 밥은 사람 수까지만', async () => {
    const k = await Kiosk.open('korean')
    await k.start(3)
    await k.pick('mj')
    await k.tap('opt', 'serv:2')
    await k.tap('opt', 'rice:r2')
    await k.sees(won(26_000))
    expect([await k.has('inc', 'draft'), await k.has('opt', 'rice:r3')]).toEqual([false, false])
    await k.close()
  })
  it('안 고르고 담기 자리를 누르면 담지 않고 고를 곳을 테두리로 보인다', async () => {
    const k = await Kiosk.open()
    await k.start(3)
    await k.pick('ame')
    await k.sees('온도를 골라 주세요')
    await k.tap('add')
    await k.k.locator('.og.look').waitFor()
    await k.not('담았어요')
    await k.close()
  })
  it('빠르게 두 번 눌러도 한 번 누른 것과 같다', async () => {
    const k = await Kiosk.open()
    await k.start(3)
    await k.twice('cat', 0)
    await k.button('item', 'ame').waitFor()
    await k.twice('item', 'ame')
    await k.sees('온도를 골라 주세요')
    expect(await k.k.locator('.opt.on').count()).toBe(0)
    await k.tap('opt', 'temp:ice')
    await k.tap('opt', 'size:m')
    await k.twice('add')
    await k.sees('담았어요')
    await k.twice('review')
    await k.sees('이대로 주문할까요?', won(3500))
    await k.twice('pay')
    await k.sees('카드로 내시겠어요?')
    await k.close()
  })
  it('화면을 낮춰도 결제 화면의 금액, 이전, 직원 부르기가 네 단계 모두 화면 안에 있다', async () => {
    const k = await Kiosk.open()
    await k.start(1)
    await k.add('ame')
    await k.toPay()
    await k.tap('low')
    for (const level of [2, 3, 4, 1]) {
      await k.tap('levels')
      await k.tap('level', level)
      await expect.poll(() => k.level()).toBe(level)
      await k.sees(won(3500))
      for (const a of ['review', 'staff', 'card', 'cash']) expect(await k.inside(a), `${level}단계 ${a}`).toBe(true)
    }
    await k.close()
  })
  it('화면을 낮추고 움직임을 줄여도 말풍선이 가리키는 단추를 가리지 않는다', async () => {
    const k = await Kiosk.open('coffee', {still: true})
    await k.start(2)
    await k.add('ame')
    await k.tap('low')
    await k.tap('mic')
    await k.hear('돈은 어디다 내지?')
    await k.sees('여기를 누르세요')
    const boxes = await k.page.evaluate(() => {
      const box = (e: Element) => e.getBoundingClientRect().toJSON() as DOMRect
      return {next: [...document.querySelectorAll('#k [data-next]')].map(box), point: [...document.querySelectorAll('#k .point, #k .tip')].map(box)}
    })
    expect(boxes.point.length).toBeGreaterThan(0)
    for (const p of boxes.point) for (const n of boxes.next) expect(p.bottom <= n.top || p.top >= n.bottom || p.right <= n.left || p.left >= n.right).toBe(true)
    await k.close()
  })
  it('앞 손님이 고른 포장, 글자 크기, 검은 바탕이 다음 손님에게 남지 않는다', async () => {
    const k = await Kiosk.open()
    await k.start(1)
    await k.tap('hc')
    await k.tap('levels')
    await k.tap('level', 3)
    await k.add('ame')
    await k.tap('kinds')
    await k.tap('home')
    await k.tap('reset')
    await k.sees('어디서 드세요?')
    expect(await k.level()).toBe(1)
    expect(await k.k.getAttribute('class')).not.toContain('hc')
    await k.close()
  })
})

describe('등록', () => {
  it('더미가 아니면 등록 화면이 뜨고, 틀린 번호는 거절하고, 맞는 번호면 켜진다', async () => {
    const browser = await chromium.launch({channel: 'chrome'}), page = await browser.newPage({viewport: {width: 1080, height: 1920}}), api = inject('api')
    await page.route(`${api}/ordernow.json`, async r => {
      const guide = await (await r.fetch()).json()
      delete guide.demo
      await r.fulfill({json: guide})
    })
    await page.goto(`${inject('app')}?api=${encodeURIComponent(api)}`)
    const press = async (code: string) => {
      for (const n of code) await page.locator(`.pad [data-v="${n}"]`).click()
      await page.locator('.pad [data-a="enter"]').click()
    }
    await page.getByText('8자리 번호를 눌러 주세요').waitFor()
    await press('00000000')
    await page.getByText('8자리 번호를 눌러 주세요').waitFor({state: 'detached'})
    for (let n = 0; n < 8; n++) await page.locator('.pad [data-a="erase"]').click()
    await press('22222222')
    await page.locator('#k.idle').waitFor()
    expect(await page.title()).toBe('모은버거')
    await browser.close()
  })
})

describe('더미가 아닌 서버', () => {
  it.runIf(inject('api').startsWith('http://'))('모의 단말기를 쓰지 않는다. 카드 단추와 조작판이 없고 현금으로 주문이 끝난다', async () => {
    const browser = await chromium.launch({channel: 'chrome'}), page = await browser.newPage({viewport: {width: 1080, height: 1920}}), api = inject('api'), results: string[] = []
    await page.route(`${api}/ordernow.json`, r => r.fulfill({status: 404, body: ''}))
    // 받아쓰기 모델을 받지 못하는 곳. 진짜로 받으면 시험 한 번에 수백 MB다
    let model = 0
    await page.route('https://huggingface.co/**', r => (model++, r.abort()))
    page.on('request', r => /\/payments\/.*\/result$/.test(r.url()) && results.push(r.url()))
    await page.goto(`${inject('app')}?api=${encodeURIComponent(api)}`)
    for (const n of '11111111') await page.locator(`.pad [data-v="${n}"]`).click()
    await page.locator('.pad [data-a="enter"]').click()
    await page.locator('#k.idle').waitFor()
    expect(await page.locator('.mockp').count()).toBe(0)
    await expect.poll(() => model).toBeGreaterThan(0)
    expect(await page.locator('#k [data-a="mic"]').count()).toBe(0)
    const tap = async (a: string, v = '') => {
      const b = `#k [data-a="${a}"]${v && `[data-v="${v}"]`}`
      await page.locator(`${b}:enabled`).first().waitFor()
      // 화면이 바뀐 직후 0.5초는 누름을 받지 않는다
      await page.waitForTimeout(550)
      await page.locator(b).first().click()
    }
    await tap('start', 'TAKEOUT')
    await tap('cat', '0')
    await tap('item', 'ame')
    await tap('opt', 'temp:ice')
    await tap('opt', 'size:m')
    await tap('add')
    await tap('review')
    await tap('pay')
    await page.locator('#k [data-a="cash"]').waitFor()
    expect(await page.locator('#k [data-a="card"]').count()).toBe(0)
    await tap('cash')
    expect(await page.locator('#k [data-a="tocard"]').count()).toBe(0)
    await tap('cashcall')
    await page.getByText('직원이 현금을').waitFor()
    expect(results).toEqual([])
    await browser.close()
  })
})

describe('켜질 때', () => {
  it('준비하는 동안만 시작 그림이 보이고, 서버에 닿지 않으면 가리지 않고 말한다', async () => {
    const k = await Kiosk.open(), boot = k.page.locator('img.boot'), closed = k.page.getByText('계산대에서 도와드릴게요')
    expect(await boot.count()).toBe(0)
    await k.context.route('**/ordernow.json', r => r.abort())
    await k.page.reload()
    await boot.waitFor()
    await closed.waitFor()
    expect(await boot.count()).toBe(0)
    await k.context.unroute('**/ordernow.json')
    await k.page.locator('#k.idle').waitFor()
    expect(await closed.count()).toBe(0)
    await k.close()
  })
})
