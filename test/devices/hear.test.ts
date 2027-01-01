import {describe, expect, it} from 'vitest'
import coffee from '../../contracts/seed/coffee.json'
import {correct, hintWords} from '../../src/bridge/words'
import {Cutter, FRAME} from '../../src/devices/cut'
import {grow, likely} from '../../src/devices/hints'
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

// 안드로이드의 HintsTest.kt 와 같은 예시다. 둘의 답이 같아야 한다.
describe('힌트', () => {
  const root = grow([[1, 2, 3], [1, 4], [2, 5]])
  const at = (...written: number[]) => [...likely(root, written)].sort()
  it('처음에는 낱말의 첫 조각에, 이어지면 다음 조각에도 한 번씩 더한다', () => {
    expect(at()).toEqual([1, 2])
    expect(at(9, 1)).toEqual([1, 2, 4])
  })
  it('겹친 낱말은 둘 다 잇고, 벗어나면 처음으로 돌아간다', () => {
    expect(at(1, 2)).toEqual([1, 2, 3, 5])
    expect(at(1, 2, 9)).toEqual([1, 2])
  })
  it('메뉴판의 이름과 자주 쓰는 말을 넣고, 점수는 계약의 값을 쓴다', () => {
    const {words, boost} = hintWords(coffee)
    expect(words).toEqual(expect.arrayContaining(['아메리카노', '주세요']))
    expect(boost).toBe(2)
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
