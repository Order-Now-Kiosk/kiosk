import {describe, expect, it} from 'vitest'
import burger from '../../contracts/seed/burger.json'
import coffee from '../../contracts/seed/coffee.json'
import korean from '../../contracts/seed/korean.json'
import {nearWords} from '../../src/bridge/words'
import {score, spun, write} from '../../src/devices/decode'
import type {Decoder} from '../../src/devices/decode'
import {choose, COHERE, far, Near, sound, swap, TINY} from '../../src/devices/near'

describe('소리 나는 대로', () => {
  it.each([['핫윙', '하쉥'], ['닭날개', '당날개'], ['떡볶이', '떡뽁끼'], ['좋아요', '조아요'], ['국물', '궁물'], ['같이', '가치'], ['입학', '이팍'], ['값이', '갑시']])('“%s”는 “%s”와 거의 같다', (a, b) => {
    expect(far(sound(a), sound(b))).toBeLessThanOrEqual(0.2)
  })
  it('다른 말은 멀다', () => {
    expect(far(sound('아메리카노'), sound('된장찌개'))).toBeGreaterThan(0.6)
  })
})

describe('들어 볼 만한 말 고르기', () => {
  const shops = {coffee, burger, korean}
  const texts = (shop: keyof typeof shops, heard: string, lean = COHERE) => {
    const {words, known} = nearWords(shops[shop])
    return new Near(words, known, lean).guesses(heard).map(g => swap(heard, [g]))
  }
  it.each([
    ['coffee', '헤이즐럿 아메리카노 있어요?', '헤이즐넛 아메리카노 있어요?'],
    ['coffee', '아포가 또 있어요?', '아포가토 있어요?'],
    ['coffee', '아메리카노 톨러 주세요.', '아메리카노 톨로 주세요.'],
    ['coffee', '아메리카노 한자는 차갑게', '아메리카노 한 잔은 차갑게'],
    ['burger', '너겟 하나랑 매운 당날개 하나', '너겟 하나랑 매운 닭날개 하나'],
    ['korean', '콜라 말고 시케로 주세요.', '콜라 말고 식혜로 주세요.'],
  ] as const)('%s: “%s” → “%s”', (shop, heard, meant) => {
    expect(texts(shop, heard)).toContain(meant)
  })
  it.each([['coffee', '아이스 아메리카노 큰 거 하나 주세요.'], ['korean', '두 명이요.'], ['coffee', '']] as const)('%s: “%s”는 그대로 둔다', (shop, heard) => {
    expect(texts(shop, heard)).toEqual([])
  })
  it('주문하는 말이 없으면 선택이나 개수로 바꿔 보지 않는다', () => {
    expect(texts('burger', '단풍 구경 가자.').filter(t => /단품/.test(t))).toEqual([])
    expect(texts('burger', '불고기버거 단풍 하나')).toContain('불고기버거 단품 하나')
  })
  it('“아아”를 “아”로 들었으면 뒤에 주문하는 말이 이어질 때만 견줘 본다', () => {
    for (const [heard, meant] of [['아 하나 주세요.', '아아 하나 주세요.'], ['라떼 하나랑 아 두 잔이요', '라떼 하나랑 아아 두 잔이요'], ['아요.', '아아요.']] as const) expect(texts('coffee', heard, TINY)).toContain(meant)
    for (const heard of ['아 진짜 오래 걸리네.', '아, 잠깐만요.', '아 라떼 하나 주세요.']) expect(texts('coffee', heard, TINY).filter(t => t.includes('아아'))).toEqual([])
  })
  it('“파 좀”을 파전으로 바꿔 보지 않는다', () => {
    expect(texts('korean', '파 좀 빼 주세요.', TINY).filter(t => t.includes('파전'))).toEqual([])
  })
  it('점수가 모자라면 그대로 두고, 자리가 겹치면 더 나은 것 하나만 쓴다', () => {
    const a = {from: 0, to: 2, put: '식혜', least: -5}, b = {from: 0, to: 3, put: '수육', least: -5}, c = {from: 4, to: 6, put: '하나', least: -5}
    expect(choose('시케로 하니', [a, b, c], [-1, -3, null])).toBe('식혜로 하니')
    expect(choose('시케로 하니', [a, b, c], [-6, null, -2])).toBe('시케로 하나')
  })
})

// 안드로이드의 DecodeTest.kt 와 같은 예시다. 둘의 답이 같아야 한다.
describe('받아 적기', () => {
  const END = 3
  const next: Record<string, Record<number, number>> = {
    '': {5: 0.6, 6: 0.3, 9: 0.1}, '5': {7: 0.9, [END]: 0.1}, '5,7': {[END]: 1}, '6': {8: 0.5, 7: 0.5}, '6,8': {[END]: 0.8, 7: 0.2}, '9': {9: 1},
  }
  function model() {
    const open = new Set<number[]>()
    const decoder: Decoder<number[]> & {runs: number; open: typeof open} = {
      runs: 0, open,
      run: async (past, ids) => {
        decoder.runs++
        const said = [...(past ?? []), ...ids], at = said.slice(1), share = next[at.length > 1 && at.every(id => id === 9) ? '9' : at.join()]!
        if (past) open.delete(past)
        open.add(said)
        return {past: said, scores: Float32Array.from({length: 12}, (_, id) => Math.log(share[id] ?? 1e-9))}
      },
      free: past => void open.delete(past),
    }
    return decoder
  }
  const none = () => []
  it('가장 그럴듯한 것을 적고, 힌트에 든 조각은 더 쳐준다', async () => {
    const m = model()
    expect((await write(m, [1], none, 0)).tokens).toEqual([5, 7])
    expect((await write(m, [1], ids => (ids.length ? [8] : [6]), 1)).tokens).toEqual([6, 8])
    expect(m.open.size).toBe(0)
  })
  it('다르게 적었다면 얼마나 그럴듯한지 견준다', async () => {
    const m = model(), written = await write(m, [1], none, 0)
    expect(await score(m, [1], written, [6, 8], -9)).toBeCloseTo(Math.log(0.3 * 0.5 * 0.8) - Math.log(0.6 * 0.9), 4)
    expect(m.open.size).toBe(0)
  })
  it('볼 것도 없으면 모델을 더 돌리지 않는다', async () => {
    const m = model(), written = await write(m, [1], none, 0), {runs} = m
    expect(await score(m, [1], written, [6, 8], -0.1)).toBeNull()
    expect(m.runs).toBe(runs)
  })
  it('같은 말만 되풀이하면 한 번만 남기고, 견주지 않는다', async () => {
    const m = model(), written = await write(m, [1], () => [9], 9)
    expect(written.tokens).toEqual([9])
    expect(await score(m, [1], written, [6, 8], -99)).toBeNull()
  })
  it('그만두라면 거기서 그만둔다', async () => {
    expect((await write(model(), [1], none, 0, () => true)).tokens).toEqual([])
  })
  it('되풀이되기 시작한 자리', () => {
    expect([spun([4, 5, ...Array(6).fill(8)]), spun(Array(6).fill([7, 8]).flat()), spun([4, 5, ...Array(5).fill(8)])]).toEqual([3, 2, null])
  })
})
