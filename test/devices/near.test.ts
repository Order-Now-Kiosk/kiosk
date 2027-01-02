import {describe, expect, it} from 'vitest'
import burger from '../../contracts/seed/burger.json'
import coffee from '../../contracts/seed/coffee.json'
import korean from '../../contracts/seed/korean.json'
import {nearWords} from '../../src/bridge/words'
import {choose, far, Near, sound, swap, TINY} from '../../src/devices/near'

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
  const texts = (shop: keyof typeof shops, heard: string) => {
    const {words, known} = nearWords(shops[shop])
    return new Near(words, known, TINY).guesses(heard).map(g => swap(heard, [g]))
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
    for (const [heard, meant] of [['아 하나 주세요.', '아아 하나 주세요.'], ['라떼 하나랑 아 두 잔이요', '라떼 하나랑 아아 두 잔이요'], ['아요.', '아아요.']] as const) expect(texts('coffee', heard)).toContain(meant)
    for (const heard of ['아 진짜 오래 걸리네.', '아, 잠깐만요.', '아 라떼 하나 주세요.']) expect(texts('coffee', heard).filter(t => t.includes('아아'))).toEqual([])
  })
  it('“파 좀”을 파전으로 바꿔 보지 않는다', () => {
    expect(texts('korean', '파 좀 빼 주세요.').filter(t => t.includes('파전'))).toEqual([])
  })
  it('사이드가 사이다로, 두 명이 두 병으로 바뀌지 않는다', () => {
    expect(texts('burger', '사이드 좀 골라 주세요.').some(t => t.includes('사이다'))).toBe(false)
    for (const heard of ['두 명이요.', '두 명이에요.', '두 명입니다.']) {
      expect(texts('korean', heard).some(t => t.includes('두 병'))).toBe(false)
    }
  })
  it('소리가 비슷하다는 이유로 결제와 취소, 직원 호출을 만들어 내지 않는다', () => {
    const {words} = nearWords(coffee)
    expect(words.filter(w => w.kind === 'say' && /결제|취소|직원/.test(w.text))).toEqual([])
    expect(texts('coffee', '거 두 잔 더 주소.').some(t => t.includes('취소'))).toBe(false)
  })
  it('점수가 모자라면 그대로 두고, 자리가 겹치면 더 나은 것 하나만 쓴다', () => {
    const a = {from: 0, to: 2, put: '식혜', least: -5}, b = {from: 0, to: 3, put: '수육', least: -5}, c = {from: 4, to: 6, put: '하나', least: -5}
    expect(choose('시케로 하니', [a, b, c], [-1, -3, null])).toBe('식혜로 하니')
    expect(choose('시케로 하니', [a, b, c], [-6, null, -2])).toBe('시케로 하나')
  })
})
