import {describe, expect, it} from 'vitest'
import burger from '../../contracts/seed/burger.json'
import korean from '../../contracts/seed/korean.json'
import coffee from '../../contracts/seed/coffee.json'
import {correct, hintWords} from '../../src/bridge/words'
import {Cutter, FRAME} from '../../src/devices/cut'
import {steady} from '../../src/devices/steady'

const FRAME_MS = 32
/** 몫을 차례로 주고 나온 것만 모은다. 조각에는 차례 번호를 채워 어디가 잘렸는지 본다 */
function cut(shares: number[], silenceMs = 800, maxMs = 15_000, parts = false) {
  const cutter = new Cutter(silenceMs, maxMs)
  return shares.flatMap((share, i) => {
    const c = cutter.add(new Float32Array(FRAME).fill(i), share)
    return c && (parts || c.type !== 'part') ? [{at: i, type: c.type, ...('sound' in c ? {from: c.sound[0], to: c.sound.at(-1), size: c.sound.length} : {}), ...('rest' in c ? {rest: c.rest} : {})}] : []
  })
}
const many = (share: number, n: number) => Array<number>(n).fill(share)

describe('한마디 자르기', () => {
  it('말이 시작되면 알리고, 0.8초 조용하면 끝난 것으로 본다', () => {
    const [began, said, ...rest] = cut([...many(0.02, 40), ...many(0.9, 30), ...many(0.02, 60)])
    expect(began).toEqual({at: 41, type: 'began'})
    expect(said!.type).toBe('said')
    expect(said!.at).toBe(69 + 800 / FRAME_MS)
    expect(rest).toEqual([])
  })
  it('첫소리와 끝소리가 잘리지 않게 앞뒤를 0.3초쯤 붙이고, 나머지 조용한 데는 버린다', () => {
    const said = cut([...many(0.02, 40), ...many(0.9, 30), ...many(0.02, 60)])[1]!
    expect((40 - said.from!) * FRAME_MS).toBeGreaterThanOrEqual(290)
    expect((said.to! - 69) * FRAME_MS).toBeGreaterThanOrEqual(290)
    expect((said.to! - 69) * FRAME_MS).toBeLessThan(400)
  })
  it('말 사이에 잠깐 쉬어도 한마디다', () => {
    const all = cut([...many(0.9, 20), ...many(0.02, 20), ...many(0.9, 20), ...many(0.02, 40)])
    expect(all.map(c => c.type)).toEqual(['began', 'said'])
    expect(all[1]!.from).toBe(0)
  })
  it('잠깐 튀는 소리는 말이 아니다', () => {
    expect(cut([...many(0.02, 10), 0.9, ...many(0.02, 40)])).toEqual([])
    expect(cut([...many(0.02, 10), ...many(0.9, 3), ...many(0.02, 40)]).map(c => c.type)).toEqual(['began', 'noise'])
  })
  it('말하는 동안 0.1초마다 지금까지의 소리를 주고, 말이 멈추면 끝났을 때와 똑같은 소리를 먼저 준다', () => {
    const all = cut([...many(0.9, 40), ...many(0.02, 40)], 800, 15_000, true), parts = all.filter(c => c.type === 'part'), said = all.at(-1)!
    expect(parts.filter(p => !p.rest).map(p => p.at).slice(0, 4)).toEqual([5, 8, 11, 14])
    expect(parts.filter(p => p.rest)).toEqual([{...said, type: 'part', rest: true, at: parts.at(-1)!.at}])
    expect((said.at - parts.at(-1)!.at) * FRAME_MS).toBeGreaterThan(400)
  })
  it('15초가 넘으면 거기서 끊고, 이어서 또 듣는다', () => {
    const all = cut(many(0.9, 1000))
    expect(all.map(c => c.type).slice(0, 4)).toEqual(['began', 'said', 'began', 'said'])
    expect(all[1]!.at * FRAME_MS).toBeLessThanOrEqual(15_000)
  })
})

describe('말하는 동안 보일 글', () => {
  it('연달아 두 번 같게 적은 데까지만 보이고, 그대로면 줄이지 않는다', () => {
    const calm = steady()
    expect(['카푸치노', '카페라떼', '카페라떼 톨러', '카페라떼 톨로', '카페라떼', '카페라떼 톨로 하나'].map(calm)).toEqual(['', '카', '카페라떼', '카페라떼 톨', '카페라떼', '카페라떼'])
  })
  it('앞에 보인 글이 틀렸으면 고친다', () => {
    const calm = steady()
    expect(['시원한 거', '시원한 거', '시원한 아', '시원한 아메리카노'].map(calm)).toEqual(['', '시원한 거', '시원한', '시원한 아'])
  })
})

describe('받아쓰기 힌트', () => {
  it('메뉴의 이름과 별칭, 선택지, 자주 쓰는 말을 함께 알려 준다', () => {
    const {words} = hintWords(coffee)
    expect(words).toEqual(expect.arrayContaining(['아메리카노', '아아', '아바라', '그란데', '주세요']))
  })
  it('주문과 되묻기, 추천과 재료, 말 고치기, 결제와 지역 표현을 함께 배운다', () => {
    for (const store of [coffee, burger, korean]) {
      const {words} = hintWords(store)
      expect(words).toEqual(expect.arrayContaining(['하나 주세요', '하나 줘', '하나줘', '그거요', '추천 좀', '알레르기', '바꿔 주세요', '추가요', '빼지 말고', '결제해 줘', '카드로 할게요', '주이소', '더 주소', '주셔유']))
      // ‘두유로 교체’가 ‘두유로 결제’가 되기 쉬워 결제에 가산점을 겹쳐 주지 않는다.
      expect(words.filter(w => w.startsWith('결제'))).toEqual(['결제해 줘'])
      expect(new Set(words).size).toBe(words.length)
      expect(words.length).toBeLessThanOrEqual(400)
    }
  })
  it('메뉴판에 맞게 단위와 선택지를 붙이고 불완전한 어간은 피한다', () => {
    const cafe = hintWords(coffee).words
    expect(cafe).toEqual(expect.arrayContaining(['톨이요', '얼음 덜', '라지', '두유로', '시럽 추가', '아아 하나', '뜨아 한 잔']))
    for (const bad of ['한 장', '두 병', '피클 빼', '차갑', '얼음 쪼', '없이로']) expect(cafe).not.toContain(bad)
    expect(hintWords(burger).words).toEqual(expect.arrayContaining(['한 장', '피클 빼', '패티만']))
    const meal = hintWords(korean).words
    expect(meal).toEqual(expect.arrayContaining(['두 병', '한 접시', '식혜']))
    // ‘하나 식혜’를 ‘하나씩 해’로 잘못 듣게 하던 가산점은 붙이지 않는다.
    for (const bad of ['아아 하나', '뜨아 한 잔', '하나씩']) expect(meal).not.toContain(bad)
  })
})

describe('잘못 적은 말 바로잡기', () => {
  it.each(['방금 더 취소해 줘.', '방금 그 취소해 줘.', '방금 더 빼줘.', '방금도 빼 줘', '방금 거취 취소해 줘.'])('“%s”는 방금 거를 말한다', raw => {
    expect(correct(raw, coffee).text).toMatch(/^방금 거 (취소|빼)/)
  })
  it.each(['방금 거 하나 더 줘', '방금 그거 취소해 줘', '아메리카노 하나 더 줘'])('“%s”는 그대로 둔다', raw => {
    expect(correct(raw, coffee).text).toBe(raw)
  })
  it.each(['아아 하나요?', '카페라떼 두 잔이요?', '라떼 하나 주세요?', '쿠키 세 개?'])('개수나 ‘주세요’로 끝나면 말끝이 올라가도 주문이다: “%s”', raw => {
    expect(correct(raw, coffee).text).not.toContain('?')
  })
  it.each(['라떼 얼마예요?', '몇 개 들어 있어요?', '아이스 돼요?', '하나에 몇 잔이 나와요?'])('묻는 말은 그대로 둔다: “%s”', raw => {
    expect(correct(raw, coffee).text).toBe(raw)
  })
})
