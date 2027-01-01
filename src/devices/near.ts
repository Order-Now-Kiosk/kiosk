// 받아 적은 글에서 메뉴판에 없는 말이 나온 자리에, 소리가 비슷한 메뉴판의 말을 넣어 본다.
// 정말 그 말이었는지는 모델이 같은 소리로 다시 견줘 보고 정한다(decode.ts). 여기서는 들어 볼 만한 것만 고른다.

export type Kind = 'menu' | 'option' | 'count' | 'say'
export interface Word {text: string; kind: Kind}
export interface Guess {
  /** 들은 글의 이 자리를 */
  from: number
  to: number
  /** 이 말로 바꿔 본다. 바뀐 조사까지 들어 있다 */
  put: string
  /** 원래 글보다 이만큼 덜 그럴듯해도 이 말로 본다(로그 확률의 차이). 메뉴판의 말이 나올 만한 자리이기 때문이다 */
  least: number
}

/** 얼마나 봐줄지. 모델마다 연습 녹음으로 골랐다(docs/devices.md ‘말로 주문’) */
export interface Lean {
  bonus: Record<Kind, number>
  /** 소리가 다를수록 이만큼 덜 봐준다 */
  slope: number
  /** 소리가 이보다 다르면 들어 보지도 않는다 */
  most: number
  /** 같은 홀소리가 이어질 때 하나로 들은 것의 차이. “아아”를 “아”로 */
  echo: number
}
export const COHERE: Lean = {bonus: {menu: 11, option: 11, count: 9, say: 0}, slope: 35, most: 0.3, echo: 1}
export const TINY: Lean = {bonus: {menu: 10, option: 8, count: 4, say: 4}, slope: 10, most: 0.4, echo: 0.3}

const FIRST = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'
const MIDDLE = 'ㅏㅔㅑㅖㅓㅔㅕㅖㅗㅘㅞㅞㅛㅜㅝㅞㅟㅠㅡㅣㅣ'
const LAST = ['', 'ㄱ', 'ㄲ', 'ㄱㅅ', 'ㄴ', 'ㄴㅈ', 'ㄴㅎ', 'ㄷ', 'ㄹ', 'ㄹㄱ', 'ㄹㅁ', 'ㄹㅂ', 'ㄹㅅ', 'ㄹㅌ', 'ㄹㅍ', 'ㄹㅎ', 'ㅁ', 'ㅂ', 'ㅂㅅ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ']
/** 받침으로 쓰이면 일곱 소리 가운데 하나로 난다 */
const CLOSED: Record<string, string> = {ㄲ: 'ㄱ', ㅋ: 'ㄱ', ㅅ: 'ㄷ', ㅆ: 'ㄷ', ㅈ: 'ㄷ', ㅊ: 'ㄷ', ㅌ: 'ㄷ', ㅎ: '', ㅍ: 'ㅂ'}
/** ㅎ 을 만나면 거세진다 */
const STRONG: Record<string, string> = {ㄱ: 'ㅋ', ㄷ: 'ㅌ', ㅂ: 'ㅍ', ㅈ: 'ㅊ'}
const NOSE: Record<string, string> = {ㄱ: 'ㅇ', ㄷ: 'ㄴ', ㅂ: 'ㅁ'}

/** 글을 소리 나는 대로의 자모로. 첫소리 이응은 소리가 없으므로 적지 않는다 */
export function sound(text: string): string {
  const all = [...text.normalize('NFC')].filter(c => c >= '가' && c <= '힣').map(c => {
    const n = c.charCodeAt(0) - 0xac00
    return {first: FIRST[Math.floor(n / 588)]!, middle: MIDDLE[Math.floor((n % 588) / 28)]!, last: LAST[n % 28]!}
  })
  let out = ''
  all.forEach((c, i) => {
    const next = all[i + 1]
    let {last} = c
    if (next && last && last !== 'ㅇ') {
      const end = last.at(-1)!, rest = last.slice(0, -1)
      if (next.first === 'ㅇ') {
        // ㅎ 은 사라지고(좋아), ㅣ 앞의 ㄷ, ㅌ 은 ㅈ, ㅊ 이 된다(같이)
        if (end === 'ㅎ') next.first = rest || 'ㅇ'
        else next.first = next.middle !== 'ㅣ' ? end : end === 'ㅌ' ? 'ㅊ' : end === 'ㄷ' ? 'ㅈ' : end
        last = end === 'ㅎ' ? '' : rest
      } else if (next.first === 'ㅎ') {
        const strong = STRONG[CLOSED[end] ?? end]
        if (strong) [next.first, last] = [end === 'ㅈ' ? 'ㅊ' : strong, rest]
      } else if (end === 'ㅎ') {
        next.first = STRONG[next.first] ?? next.first
        last = rest
      }
    }
    // 겹받침은 뒤에 자음이 오면 하나만 난다
    const one = last.length > 1 ? (last === 'ㄹㄱ' ? 'ㄱ' : last === 'ㄹㅁ' ? 'ㅁ' : last[0]!) : last
    let end = CLOSED[one] ?? one
    if (next && (next.first === 'ㄴ' || next.first === 'ㅁ')) end = NOSE[end] ?? end
    out += (c.first === 'ㅇ' ? '' : c.first) + c.middle + end
  })
  return out
}

/** 사람도 기계도 헷갈리는 소리. 다른 소리로 바뀐 것보다 덜 다르게 본다 */
const CLOSE = new Set(['ㄱㅋ', 'ㄱㄲ', 'ㄲㅋ', 'ㄷㅌ', 'ㄷㄸ', 'ㄸㅌ', 'ㅂㅍ', 'ㅂㅃ', 'ㅃㅍ', 'ㅈㅊ', 'ㅈㅉ', 'ㅉㅊ', 'ㅅㅆ', 'ㅓㅗ', 'ㅡㅜ', 'ㅓㅡ', 'ㅔㅖ', 'ㅏㅑ', 'ㅓㅕ', 'ㅗㅛ', 'ㅜㅠ', 'ㅝㅓ', 'ㅝㅗ', 'ㅘㅏ', 'ㅟㅣ', 'ㅞㅔ', 'ㄴㅇ', 'ㄴㅁ', 'ㅁㅇ', 'ㅛㅝ'].flatMap(p => [p, p[1]! + p[0]!]))

/** a 를 b 로 들을 만큼 다른가. 바꾸거나 넣거나 뺀 소리를 a 의 길이로 나눈다 */
export function far(a: string, b: string, echo = 1): number {
  let row = Array.from({length: b.length + 1}, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const now = [i]
    const gone = a[i - 1] === a[i - 2] ? echo : 1
    for (let j = 1; j <= b.length; j++) {
      const swap = a[i - 1] === b[j - 1] ? 0 : CLOSE.has(a[i - 1]! + b[j - 1]!) ? 0.4 : 1
      now[j] = Math.min(row[j]! + gone, now[j - 1]! + 1, row[j - 1]! + swap)
    }
    row = now
  }
  return row[b.length]! / Math.max(1, a.length)
}

const bare = (s: string) => s.normalize('NFC').replace(/[^0-9A-Za-z가-힣]/g, '')
const closed = (s: string) => (s.charCodeAt(s.length - 1) - 0xac00) % 28
/** 받침이 있을 때와 없을 때의 조사 */
const TAILS: Array<[string, string]> = [['은', '는'], ['을', '를'], ['이랑', '랑'], ['이나', '나'], ['이요', '요'], ['과', '와'], ['으로', '로'], ['이', '가']]

/** 앞말이 바뀌었으면 뒤의 조사도 맞춘다. “한자는” → “한 잔은” */
function particle(before: string, put: string, tail: string): {cut: number; add: string} {
  const was = closed(before), now = closed(put)
  if (!was !== !now) for (const [hard, soft] of TAILS) {
    const old = was ? hard : soft
    if (tail.startsWith(old)) return {cut: old.length, add: now && !(hard === '으로' && now === 8) ? hard : soft}
  }
  return {cut: 0, add: ''}
}
/** 앞말에 붙여 쓰는 것. 나머지는 띄운다 */
const STUCK = /^(은|는|이|가|을|를|도|만|요|로|으로|랑|하고|에|의|과|와|나|예요)/

export class Near {
  private readonly words: Array<Word & {bare: string; sound: string}>
  private readonly known: string[]
  private readonly lean: Lean
  /** known 은 메뉴판의 말은 아니지만 아는 말. 들은 그대로 둔다 */
  constructor(words: Word[], known: string[], lean: Lean) {
    this.lean = lean
    const seen = new Set<string>()
    this.words = words.flatMap(w => {
      const b = bare(w.text)
      if (b.length < 2 || !/^[가-힣]+$/.test(b) || seen.has(w.text)) return []
      seen.add(w.text)
      return [{...w, bare: b, sound: sound(b)}]
    })
    this.known = [...new Set([...this.words.map(w => w.bare), ...known.map(bare)])].filter(w => w.length > 1)
  }

  /** 들어 볼 만한 것. 소리가 비슷한 것부터 */
  guesses(text: string): Guess[] {
    const at: Array<{i: number; head: boolean; last: boolean}> = []
    for (const m of text.matchAll(/[가-힣]+/g)) for (let j = 0; j < m[0].length; j++) at.push({i: m.index + j, head: !j, last: j === m[0].length - 1})
    const all = at.map(c => text[c.i]).join('')
    const marks = (list: string[]) => {
      const on = new Uint8Array(all.length)
      for (const w of list) for (let i = all.indexOf(w); i >= 0; i = all.indexOf(w, i + 1)) on.fill(1, i, i + w.length)
      return on
    }
    const known = marks(this.known), order = marks(this.words.map(w => w.bare)), after = marks(this.words.filter(w => w.kind !== 'menu').map(w => w.bare))
    const {bonus, slope, most, echo} = this.lean
    const best = new Map<string, Guess & {gap: number}>()
    at.forEach((start, a) => {
      if (!start.head) return
      for (const w of this.words) for (let n = Math.max(1, w.bare.length - 1); n <= w.bare.length + 1 && a + n <= all.length; n++) {
        const old = all.slice(a, a + n), end = at[a + n - 1]!
        // 다 아는 말이거나 이미 그 말이 들어 있으면 그대로 둔다
        if (old.includes(w.bare) || known.subarray(a, a + n).every(Boolean)) continue
        // 알아들은 메뉴나 선택을 지우고 다른 것을 넣지 않는다
        if (this.words.some(k => k.kind !== 'say' && old.includes(k.bare) && !w.bare.includes(k.bare))) continue
        // 선택과 개수는 짧아서 아무 말에나 비슷하다. 주문하는 말이 함께 있을 때만 본다(“단풍 구경 가자”)
        if ((w.kind === 'option' || w.kind === 'count') && all.length > n + 1 && !order.some((on, i) => on && (i < a || i >= a + n))) continue
        // “파 좀 빼 주세요”는 파전이 아니다
        if (n > 1 && end.head && end.last && text[end.i] === '좀') continue
        // 한 글자는 뒤에 주문하는 말이 바로 이어질 때만 본다. “아 하나 주세요”는 되고 “아 진짜 오래 걸리네”는 안 된다
        if (n === 1 && !after[a + 1] && !STUCK.test(text.slice(end.i + 1))) continue
        const gap = far(w.sound, sound(old), echo)
        if (gap > most) continue
        const tail = text.slice(end.i + 1), {cut, add} = particle(old, w.text, tail)
        const guess = {from: start.i, to: end.i + 1 + cut, put: w.text + add + (cut || end.last || STUCK.test(tail) ? '' : ' '), least: slope * gap - bonus[w.kind], gap}
        const key = `${guess.from} ${guess.to} ${guess.put}`, other = best.get(key)
        if (!other || guess.least < other.least) best.set(key, guess)
      }
    })
    return [...best.values()].sort((x, y) => x.gap - y.gap).map(({gap: _, ...g}) => g)
  }
}

/** 글의 그 자리를 바꾼다. 겹치지 않는 것만 준다 */
export const swap = (text: string, guesses: Guess[]): string =>
  [...guesses].sort((a, b) => b.from - a.from).reduce((t, g) => t.slice(0, g.from) + g.put + t.slice(g.to), text)

/** 들어 본 점수로 고른다. 점수는 원래 글과의 차이이고, 볼 것도 없으면 null 이다. 자리가 겹치면 더 나은 것만 쓴다 */
export function choose(text: string, guesses: Guess[], scores: Array<number | null>): string {
  const take: Guess[] = []
  const good = guesses.flatMap((g, i) => (scores[i] != null && scores[i] > g.least ? [{g, by: scores[i] - g.least}] : [])).sort((a, b) => b.by - a.by)
  for (const {g} of good) if (!take.some(t => t.from < g.to && g.from < t.to)) take.push(g)
  return swap(text, take)
}
