import {afterAll, beforeAll, describe, it} from 'vitest'
import {Kiosk, launch, quit, won, type Level, type StoreId} from './kiosk'

beforeAll(launch)
afterAll(quit)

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
