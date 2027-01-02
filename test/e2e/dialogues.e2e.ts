import {join} from 'node:path'
import {afterAll, beforeAll, describe, expect, it} from 'vitest'
import {Kiosk, launch, quit} from './kiosk'

// tools/tiny/eval/speak.py가 만든 합성 음성. 마이크 입력부터 주문 해석 요청까지 확인한다.
const folder = process.env['E2E_VOICE_WAV']
describe.runIf(folder)('주문 대사집', () => {
  beforeAll(launch)
  afterAll(quit)

  it.each([
    ['coffee', 'order-1-1', '아아하나줘'],
    ['coffee', 'order-14-0', '하나주세요'],
    ['coffee', 'brief-12-1', '두유로교체'],
    ['coffee', 'order-16-0', '거두잔더주소'],
    ['coffee', 'replies-1-1', '하나줘'],
    ['burger', 'questions-25-1', '사이드좀골라주세요'],
    ['burger', 'order-40-0', '너겟이랑핫윙하나씩'],
  ] as const)('%s에서 %s을 듣고 “%s”로 보낸다', async (store, id, words) => {
    const k = await Kiosk.open(store, {mic: join(folder!, id + '.wav')})
    await k.start(1)
    await expect.poll(() => k.page.getByText('진짜 목소리: 됨').count(), {timeout: 30_000}).toBe(1)
    const request = k.page.waitForRequest(r => r.method() === 'POST' && r.url().endsWith('/v1/voice/resolve'), {timeout: 20_000})
    await k.tap('mic')
    const body = (await request).postDataJSON()
    if (id === 'brief-12-1') expect(body.text).not.toContain('결제')
    expect(body.text.replace(/[^가-힣]/g, '')).toContain(words)
    await k.close()
  })
})
