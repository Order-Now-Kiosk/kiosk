import {afterAll, beforeAll, describe, expect, inject, it} from 'vitest'
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {chromium} from 'playwright-core'
import {Kiosk, launch, quit, won} from './kiosk'

beforeAll(launch)
afterAll(quit)

describe('끊김', () => {
  it('10초 넘게 닿지 않으면 가리고, 돌아오면 담은 메뉴에서 이어 간다', async () => {
    const k = await Kiosk.open()
    await k.start(1)
    await k.add('ame')
    await k.cut()
    await k.sees('지금은 여기서 주문할 수 없어요', '계산대에서 도와드릴게요', '담은 메뉴 1개는 그대로 있어요')
    await k.mend()
    await k.sees('아메리카노', won(3500))
    await k.toPay()
    await k.insert()
    await k.sees('주문 번호')
    await k.close()
  })
  it('카드를 읽은 뒤에 끊기면 가리지 않고, 이어지면 번호를 준다', async () => {
    const k = await Kiosk.open()
    await k.start(1)
    await k.add('ame')
    await k.toPay()
    await k.insert()
    await k.sees('카드를 빼지 마세요')
    await k.cut()
    await k.sees('결제는 됐어요', '다시 결제하지 마세요')
    await new Promise(r => setTimeout(r, 13_000))
    await k.not('지금은 여기서')
    await k.sees('결제는 됐어요')
    await k.mend()
    await k.sees('주문 번호')
    await k.close()
  })
})

describe('아무도 누르지 않을 때', () => {
  it('20초 남으면 묻고, 더 쓰겠다고 하면 이어 가고, 그대로 두면 처음으로 간다', async () => {
    const k = await Kiosk.open('coffee', {clock: true})
    await k.start(1)
    await k.add('ame')
    await k.sees('담았어요')
    await k.pass(100)
    await k.sees('아직 고르고 계세요?', '초 뒤에 처음 화면으로 돌아가요')
    await k.tap('close')
    await k.sees(won(3500))
    await k.pass(100)
    await k.sees('아직 고르고 계세요?')
    await k.pass(21)
    await k.sees('어디서 드세요?')
    await k.close()
  })
  it('카드를 60초 동안 안 넣으면 결제 방법으로 돌아간다', async () => {
    const k = await Kiosk.open('coffee', {clock: true})
    await k.start(1)
    await k.add('ame')
    await k.toPay()
    await k.tap('card')
    await k.pass(21)
    await k.sees('카드가 안 들어가나요?')
    await k.pass(41)
    await k.sees('카드를 넣지 않아서 앞 화면으로 왔어요', '결제하시겠어요')
    await k.insert()
    await k.sees('주문 번호')
    await k.close()
  })
})

describe('품절', () => {
  it('담은 메뉴가 다 팔리면 빼고 알려 준다', async () => {
    const k = await Kiosk.open()
    await k.start(1)
    await k.add('ame')
    await k.add('lemon')
    try {
      await k.dummy('PUT', 'stock/coffee/item:lemon', {soldOut: true})
      await k.sees('레몬 탄산음료가 방금 다 팔렸어요', '담은 메뉴에서 뺐어요')
      await k.tap('close')
      await k.toPay()
      await k.sees(won(3500))
    } finally {
      await k.dummy('PUT', 'stock/coffee/item:lemon', {soldOut: false})
    }
    await k.close()
  })
  it('꼭 고를 것이 다 팔리면 다시 고르게 한다', async () => {
    const k = await Kiosk.open()
    await k.start(1)
    await k.add('ame', {size: 'l'})
    try {
      await k.dummy('PUT', 'stock/coffee/option:size:l', {soldOut: true})
      await k.sees('방금 다 팔렸어요', '다시 골라 주세요')
      await k.tap('refix')
      await k.tap('opt', 'size:m')
      await k.tap('add')
      await k.sees('바꿨어요', won(3500))
    } finally {
      await k.dummy('PUT', 'stock/coffee/option:size:l', {soldOut: false})
    }
    await k.close()
  })
  it('결제하러 가는 사이에 값이 바뀌면 무엇이 바뀌었는지 보이고 다시 누르게 한다', async () => {
    const k = await Kiosk.open()
    await k.start(1)
    await k.add('ame')
    await k.tap('review')
    await k.dummy('POST', 'fail', {operationId: 'createOrder', code: 'QUOTE_CHANGED', times: 1})
    await k.tap('pay')
    await k.sees('주문하신 메뉴를 확인해 주세요')
    await k.tap('pay')
    await k.sees('결제하시겠어요')
    await k.insert()
    await k.sees('주문 번호')
    await k.close()
  })
})

describe('매장', () => {
  it('서버가 이 기기를 잊으면 다시 등록하고 이어서 쓴다', async () => {
    const k = await Kiosk.open()
    await k.dummy('POST', 'reset')
    await k.page.reload()
    await k.start(1)
    await k.add('ame')
    await k.sees(won(3500))
    await k.close()
  })
  it('직원 부르기: 부르고, 오고, 끝난다', async () => {
    const k = await Kiosk.open()
    await k.start(2)
    await k.tap('staff')
    await k.sees('직원을 불렀어요')
    await k.sees('직원이 가고 있어요')
    await k.sees('도움이 끝났어요')
    await k.close()
  })
  it('직원 부르기를 취소한다', async () => {
    const k = await Kiosk.open()
    await k.start(1)
    await k.tap('staff')
    await k.tap('uncall')
    await k.sees('직원 부르기를 취소했어요')
    expect(await k.text()).toContain('직원 부르기')
    await k.close()
  })
})

describe('기기에 적을 수 없을 때', () => {
  it('사이트 저장을 막은 크롬이면 결제 결과를 지킬 수 없으니, 시작 그림에 멈추지 않고 주문할 수 없다고 말한다', async () => {
    const profile = mkdtempSync(join(tmpdir(), 'ordernow-blocked-')), told: string[] = []
    mkdirSync(join(profile, 'Default'))
    writeFileSync(join(profile, 'Default/Preferences'), JSON.stringify({profile: {default_content_setting_values: {cookies: 2}}}))
    const context = await chromium.launchPersistentContext(profile, {channel: 'chrome', viewport: {width: 1080, height: 1920}})
    try {
      const page = await context.newPage()
      page.on('console', m => told.push(m.text()))
      await page.goto(`${inject('app')}?api=${encodeURIComponent(inject('api'))}`)
      await page.getByText('계산대에서 도와드릴게요').waitFor({timeout: 20_000})
      expect((await page.locator('#k').innerText()).replace(/\s+/g, ' ')).toContain('지금은 여기서 주문할 수 없어요')
      expect(told.join()).toContain('켜는 중')
    } finally {
      await context.close()
      rmSync(profile, {recursive: true, force: true})
    }
  })
})
