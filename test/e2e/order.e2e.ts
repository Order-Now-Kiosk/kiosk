import {afterAll, beforeAll, describe, it} from 'vitest'
import {Kiosk, launch, quit, won, type Level, type StoreId} from './kiosk'

beforeAll(launch)
afterAll(quit)

/** 여러 음식 종류를 섞어 담은 것 */
const MANY: Record<StoreId, string[]> = {coffee: ['latte', 'crois', 'lemon'], burger: ['bul', 'fries', 'cola'], korean: ['mj', 'mandu', 'kcola']}
const FIRST: Record<StoreId, [string, string]> = {coffee: ['ame', 'latte'], burger: ['bul', 'fries'], korean: ['kimchi', 'mj']}
describe.each(['coffee', 'burger', 'korean'] as StoreId[])('%s', storeId => {
  it.each([1, 2, 3, 4] as Level[])('%i단계: 고르기부터 번호표까지', async level => {
    const k = await Kiosk.open(storeId)
    await k.start(level)
    const price = await k.add(FIRST[storeId][0])
    await k.sees(won(price))
    await k.toPay()
    await k.sees(won(price))
    await k.insert()
    await k.sees('카드를 빼지 마세요')
    await k.sees('카드를 빼 주세요')
    await k.remove()
    await k.sees('번호표')
    await k.paper()
    await k.close()
  })
})

describe('화면을 낮추고 여러 가지를 담아도 끝까지 된다', () => {
  it.each(([1, 2, 3, 4] as Level[]).flatMap(l => (['coffee', 'burger', 'korean'] as StoreId[]).map((s): [Level, StoreId] => [l, s])))('%i단계 %s', async (level, storeId) => {
    const k = await Kiosk.open(storeId)
    await k.start(level, 'DINE_IN')
    await k.tap('low')
    let total = 0
    for (const [n, itemId] of MANY[storeId].entries()) {
      if (n && level === 3) await k.tap('kinds')
      if (n && level === 4) await k.tap('kinds')
      total += await k.add(itemId)
    }
    await k.sees(won(total))
    await k.toPay()
    await k.sees(won(total))
    await k.tap('card')
    await k.sees('카드를 꽂아 주세요')
    await k.insert()
    await k.sees('이제 카드를 빼 주세요')
    await k.remove()
    await k.paper()
    await k.tap('reset')
    await k.sees('어디서 드세요?')
    await k.close()
  })
})
