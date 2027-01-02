// 받아 적은 글에서 메뉴판에 없는 말이 나온 자리에, 소리가 비슷한 메뉴판의 말을 넣어 본다.
// 정말 그 말이었는지는 모델이 같은 소리로 다시 견줘 보고 정한다(tiny.ts). 여기서는 들어 볼 만한 것만 고른다.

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

export interface MenuGuess extends Guess {
  menu: string
  /** 소리 차이가 크거나 주문 문맥이 약하면 다시 받아쓴 글도 일치해야 한다. */
  requireMatch: boolean
}

/** 얼마나 봐줄지. 연습 녹음으로 골랐다(docs/devices.md ‘말로 주문’) */
export interface Lean {
  bonus: Record<Kind, number>
  /** 소리가 다를수록 이만큼 덜 봐준다 */
  slope: number
  /** 소리가 이보다 다르면 들어 보지도 않는다 */
  most: number
  /** 같은 홀소리가 이어질 때 하나로 들은 것의 차이. “아아”를 “아”로 */
  echo: number
}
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
// sound가 돌려주는 한글 자모 두 글자의 비용은 한 번만 정한다.
const FIRST_JAMO = 'ㄱ'.charCodeAt(0), JAMO = 'ㅣ'.charCodeAt(0) - FIRST_JAMO + 1
const costs = new Float64Array(JAMO * JAMO).fill(1)
for (const pair of ['ㄱㅋ', 'ㄱㄲ', 'ㄲㅋ', 'ㄷㅌ', 'ㄷㄸ', 'ㄸㅌ', 'ㅂㅍ', 'ㅂㅃ', 'ㅃㅍ', 'ㅈㅊ', 'ㅈㅉ', 'ㅉㅊ', 'ㅅㅆ', 'ㅓㅗ', 'ㅡㅜ', 'ㅓㅡ', 'ㅔㅖ', 'ㅏㅑ', 'ㅓㅕ', 'ㅗㅛ', 'ㅜㅠ', 'ㅝㅓ', 'ㅝㅗ', 'ㅘㅏ', 'ㅟㅣ', 'ㅞㅔ', 'ㄴㅇ', 'ㄴㅁ', 'ㅁㅇ', 'ㅛㅝ']) {
  const a = pair.charCodeAt(0) - FIRST_JAMO, b = pair.charCodeAt(1) - FIRST_JAMO
  costs[a * JAMO + b] = costs[b * JAMO + a] = 0.4
}

/** a 를 b 로 들을 만큼 다른가. 바꾸거나 넣거나 뺀 소리를 a 의 길이로 나눈다 */
export function far(a: string, b: string, echo = 1): number {
  return distance(a, b, echo, new Float64Array(b.length + 1), Infinity)
}

// 후보가 많은 매장에서도 한 줄만 돌려 쓴다. 어느 길로 가도 한계를 넘으면 거기서 멈춘다.
function distance(a: string, b: string, echo: number, row: Float64Array, limit: number): number {
  for (let j = 0; j <= b.length; j++) row[j] = j
  for (let i = 1; i <= a.length; i++) {
    const x = a.charCodeAt(i - 1) - FIRST_JAMO
    const gone = a[i - 1] === a[i - 2] ? echo : 1
    let diagonal = row[0]!, low = i
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const y = b.charCodeAt(j - 1) - FIRST_JAMO
      const swap = x === y ? 0 : costs[x * JAMO + y] ?? 1
      const above = row[j]!
      row[j] = Math.min(above + gone, row[j - 1]! + 1, diagonal + swap)
      diagonal = above
      low = Math.min(low, row[j]!)
    }
    if (low > limit) return Infinity
  }
  return row[b.length]! / Math.max(1, a.length)
}

export const bare = (s: string) => s.normalize('NFC').replace(/[^0-9A-Za-z가-힣]/g, '')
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

// 메뉴가 나올 만한 때에만 다시 듣는다. 가게마다 다른 단위·선택은 after에서 함께 본다.
const FOOD = /주세요|주이소|주실|주셔|주세유|줘|얼마|추천|시킬|시키|먹|담아|담았|팔아|넣어|빼|포장|바꿔|맵|매워|소스|추가|말고|되는지|더요/
// 지시어와 주문 동사, 부정이나 개수를 말한 자리를 메뉴 이름으로 바꾸지 않는다.
const KEEP = /(?:^| )(?:안|못|빼|더|한|두|세|네|줘|전|그|이|저)(?: |$)|취소|결제|직원|하지마|말고|아니|(?:^| )(?:전거|이거|저거|그거|걸로|사이즈|크기|수량|옵션|시켜|골라|주셔|줘요|됐|된[다대]|돼요)/

export class Near {
  private readonly words: Array<Word & {bare: string; sound: string}>
  private readonly known: string[]
  private readonly order: string[]
  private readonly after: string[]
  private readonly commands: Set<string>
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
    this.order = this.words.map(w => w.bare)
    this.commands = new Set(known.flatMap(s => s.split(/\s+/)).filter(w => w.length >= 2))
    this.after = this.words.filter(w => w.kind !== 'menu').map(w => w.bare)
    this.known = [...new Set([...this.order, ...known.map(bare)])].filter(w => w.length > 1)
  }

  /** 들어 볼 만한 것. 소리가 비슷한 것부터 */
  guesses(text: string): Guess[] {
    return this.candidates(text).guesses
  }

  candidates(text: string): {guesses: Guess[]; menus: MenuGuess[]} {
    const at: Array<{i: number; head: boolean; last: boolean}> = []
    for (const m of text.matchAll(/[가-힣]+/g)) for (let j = 0; j < m[0].length; j++) at.push({i: m.index + j, head: !j, last: j === m[0].length - 1})
    const all = at.map(c => text[c.i]).join('')
    const marks = (list: string[]) => {
      const on = new Uint8Array(all.length)
      for (const w of list) for (let i = all.indexOf(w); i >= 0; i = all.indexOf(w, i + 1)) on.fill(1, i, i + w.length)
      return on
    }
    const known = marks(this.known), order = marks(this.order), after = marks(this.after)
    // 같은 자리는 후보마다 다시 발음으로 바꾸지 않는다. 실제로 들린 단어만 겹치는지 견준다.
    const heard = this.words.filter(w => w.kind !== 'say' && all.includes(w.bare))
    const sounds = new Map<string, string>()
    const row = new Float64Array(all.length * 3 + 1)
    const {bonus, slope, most, echo} = this.lean
    const best = new Map<string, Guess & {gap: number}>()
    const menus = new Map<string, MenuGuess & {gap: number}>()
    at.forEach((start, a) => {
      if (!start.head) return
      for (const w of this.words) for (let n = Math.max(1, w.bare.length - 1); n <= w.bare.length + 1 && a + n <= all.length; n++) {
        const old = all.slice(a, a + n), end = at[a + n - 1]!
        // 다 아는 말이거나 이미 그 말이 들어 있으면 그대로 둔다
        if (old.includes(w.bare) || known.subarray(a, a + n).every(Boolean)) continue
        // 알아들은 메뉴나 선택을 지우고 다른 것을 넣지 않는다
        if (heard.some(k => old.includes(k.bare) && !w.bare.includes(k.bare))) continue
        // 선택과 개수는 짧아서 아무 말에나 비슷하다. 주문하는 말이 함께 있을 때만 본다(“단풍 구경 가자”)
        if ((w.kind === 'option' || w.kind === 'count') && all.length > n + 1 && !order.some((on, i) => on && (i < a || i >= a + n))) continue
        // “파 좀 빼 주세요”는 파전이 아니다
        if (n > 1 && end.head && end.last && text[end.i] === '좀') continue
        // 한 글자는 뒤에 주문하는 말이 바로 이어질 때만 본다. “아 하나 주세요”는 되고 “아 진짜 오래 걸리네”는 안 된다
        if (n === 1 && !after[a + 1] && !STUCK.test(text.slice(end.i + 1))) continue
        let spoken = sounds.get(old)
        if (spoken === undefined) sounds.set(old, spoken = sound(old))
        const gap = distance(w.sound, spoken, echo, row, Math.max(most, 0.55) * w.sound.length)
        // 긴 메뉴는 음절 수가 맞고 주문 문맥이 있을 때만 한 번 더 찾는다.
        const wide = gap > most
        if (wide && (w.kind !== 'menu' || gap > 0.55 || n < 3 || n !== w.bare.length)) continue
        const tail = text.slice(end.i + 1), {cut, add} = particle(old, w.text, tail)
        // 두 번째 받아쓰기는 낱말 하나가 온전히 바뀔 때만 허용한다.
        // 수량·부정·기존에 알아들은 말을 삼키거나 문장 경계를 건너면 안 된다.
        const guess = {from: start.i, to: end.i + 1 + cut, put: w.text + add + (cut || end.last || STUCK.test(tail) ? '' : ' '), least: slope * gap - bonus[w.kind], gap}
        const key = `${guess.from} ${guess.to} ${guess.put}`, other = best.get(key)
        if (!wide && (!other || guess.least < other.least)) best.set(key, guess)
        if (w.kind !== 'menu' || n < 2 || (!end.last && !STUCK.test(tail) && !after[a + n])) continue
        // 소리 차이가 큰데 주격·목적격 조사까지 먹어야만 맞는 후보는 버린다.
        if (gap >= 0.3 && end.last && /[이가을를은는]$/.test(old) && old.at(-1) !== w.bare.at(-1)) continue
        const original = text.slice(start.i, end.i + 1)
        if (known.subarray(a, a + n).some(Boolean) || !/^[가-힣 ]+$/.test(original) || KEEP.test(original) || this.commands.has(old) ||
            !/^[가-힣 ]+$/.test(w.text) || /결제|직원|취소/.test(w.text)) continue
        // 앞 문장의 ‘포장’ 같은 말은 다음 문장에 메뉴가 나온다는 근거가 되지 않는다.
        // 멀리 떨어진 다른 메뉴의 개수까지 끌어오지 않는다. 조사와 다음 한두 어절만 본다.
        const rest = tail.split(/[.!?。！？]/, 1)[0]!.replace(/\s/g, '').slice(0, 6)
        const until = a + n + rest.replace(/[^가-힣]/g, '').length
        const joined = /^(이?랑|하고|과|와)/.test(rest) && order.subarray(a + n, until).some(Boolean)
        const context = joined || after.subarray(a + n, until).some(Boolean) || FOOD.test(rest)
        const alone = start.i === 0 && /^(이?요)?$/.test(bare(tail)) && gap <= (n > 2 ? 0.3 : 0.15)
        if (context || alone) menus.set(key, {...guess, menu: w.text, requireMatch: wide || !context || !!cut})
      }
    })
    const sorted = <T extends Guess & {gap: number}>(list: Map<string, T>) =>
      [...list.values()].sort((x, y) => x.gap - y.gap).map(({gap: _, ...g}) => g)
    return {guesses: sorted(best), menus: sorted(menus)}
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
