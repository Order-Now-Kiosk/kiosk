// 받아 적은 글을 메뉴판에 맞춰 바로잡고(voice.mjs), 짧은 말의 뜻을 규칙으로 푼다.
import hints from '../../contracts/voice-hints.json' with {type: 'json'}
import {fixNames, hintList, plain, quickOps} from '../../contracts/voice.mjs'
import type {Kind, Word} from '../devices/near'
import {phrases} from './phrases.ts'
import {josa, toward} from '../state/words.ts'

interface Menu {
  items: Array<{name: string; easyName: string; aliases: string[]; unit: string; groupIds?: string[]; active?: boolean}>
  groups: Array<{groupId?: string; options: Array<{name: string; easyName: string; aliases?: string[]}>}>
  alternatives: Array<{names: string[]}>
}
type Catalog = Record<string, unknown> | null

// 일시 품절은 물어볼 수 있다. 판매를 종료한 메뉴와 거기에만 쓰이던 옵션은 다시 가르치지 않는다.
function current(catalog: Record<string, unknown>) {
  const menu = catalog as unknown as Menu
  const items = menu.items.filter(i => i.active !== false)
  const used = new Set(items.flatMap(i => i.groupIds ?? []))
  const groups = items.every(i => i.groupIds) ? menu.groups.filter(g => g.groupId && used.has(g.groupId)) : menu.groups
  return {items, groups}
}

const clean = (word: string) => word.normalize('NFC').replace(/\s+/g, ' ').trim()
// context.rs의 from_phrases가 읽는 최대 줄 수. 그 뒤의 이름도 nearWords에서 다시 견준다.
const MAX_HINTS = 1600
const COUNTS = ['한', '두', '세', '네', '다섯', '여섯']
/** 말뜻용 별칭에는 '뜨겁', '얼음 넣지' 같은 말조각도 있다. 따로 말할 수 있는 형태만 힌트에 더한다. */
const SPOKEN = /(?:추가|더|빼|덜|약간|살짝|조금|인분|라지|미디엄|소이|공기|단품|만)$/

export function hintWords(catalog: Record<string, unknown>): {words: string[]} {
  const {items, groups} = current(catalog)
  const units = new Set(items.map(i => i.unit))
  const options = groups.flatMap(g => g.options.flatMap(o => {
    const name = o.name.replace(/\s*\(.*/, '')
    const words = (o.aliases ?? []).filter(a => SPOKEN.test(a))
    if (/^[가-힣]{1,3}$/.test(name)) {
      words.push(josa(name, '이요', '요'))
      if (!/(게|없이)$/.test(name)) words.push(toward(name))
    }
    // '피클 빼기'를 '피클만', '피클 빼'로도 말한다.
    const ingredient = /^([가-힣]+) (?:추가|빼기)$/.exec(name)?.[1]
    if (ingredient) words.push(ingredient, ingredient + '만')
    if (ingredient === '패티' || ingredient === '치즈') units.add('장')
    return words
  }))
  const counts = [...units].flatMap(unit => COUNTS.slice(0, 4).map(n => n + ' ' + unit))
  // 이름에 그대로 나오지 않는 두 글자 별칭은 한 조각이라도 힌트가 되도록 수량과 붙여 준다.
  const short = items.flatMap(i => i.aliases.filter(n => /^[가-힣]{2}$/.test(n) && !i.name.includes(n)).flatMap(n =>
    [n + '요', n + ' 하나', n + ' 한 ' + i.unit, n + ' 두 ' + i.unit, n + ' 얼마', n + ' 주세요']))
  // 앞 메뉴의 별칭이 많아도 뒤 메뉴의 정식 이름이 먼저 들어간다.
  const names = items.map(i => i.name)
  const words = [...names, ...hintList({items, groups}, hints), ...options, ...counts, ...short, ...phrases]
  return {words: [...new Set(words.map(clean).filter(Boolean))].slice(0, MAX_HINTS)}
}

/** 잘못 적었을 때 되찾을 말(near.ts). known 은 메뉴판에 없어도 들은 그대로 둘 말 */
export function nearWords(catalog: Record<string, unknown>): {words: Word[]; known: string[]} {
  const {items, groups} = current(catalog)
  const {alternatives} = catalog as unknown as Menu
  const all = (kind: Kind, texts: string[]) => texts.map((text): Word => ({text, kind}))
  const options = groups.flatMap(g => g.options.flatMap(o => [o.name.replace(/\s*\(.*/, ''), o.easyName]))
  // 서로 다른 메뉴가 공유하는 별칭은 들은 그대로 두되 둘 중 하나로 유도하지 않는다.
  const menus = items.map(i => [i.name, i.easyName, ...i.aliases].map(clean))
  const owners = new Map<string, number>()
  for (const names of menus) for (const name of new Set(names.map(plain))) owners.set(name, (owners.get(name) ?? 0) + 1)
  const shared = (s: string) => owners.get(plain(s))! > 1
  const units = [...new Set(['개', '잔', '컵', '인분', ...items.map(i => i.unit)])]
  // 결제·취소·직원 호출은 발음이 비슷하다는 이유로 새로 만들면 안 된다.
  const say = hints.say.filter(t => !/취소|결제|직원/.test(t))
  return {
    words: [
      ...all('menu', menus.flat().filter(n => !shared(n))),
      // 한 글자(톨, 핫)는 아무 말에나 비슷하므로 조사를 붙인다.
      ...all('option', options.map(t => (t.length > 1 ? t : toward(t)))),
      ...all('count', COUNTS.flatMap(n => units.map(u => `${n} ${u}`))),
      ...all('say', [...say, '얼마', '몇 개', '하나만', '한 잔이요']),
    ],
    known: [
      ...menus.flat().filter(shared), ...phrases, '교체', '결제 안', '결제하지', '사이드', '하나씩', '대신에', '아까 거', ...hints.say, ...hints.filler, ...hints.cancel, ...Object.values(hints.numbers).flat(), ...Object.values(hints.short).flat(), ...alternatives.flatMap(a => a.names),
      // '두 명이요'의 '명이'를 잘라 '두 병이요'로 바꿔 보지 않는다.
      ...COUNTS.flatMap(n => ['사람', '명', '분'].flatMap(u => ['', '이요', '이에요', '입니다'].map(end => `${n} ${u}${end}`))),
    ],
  }
}

/** 모델을 켜는 동안 눌러 볼 말 */
export function examples(catalog: Record<string, unknown>): string[] {
  const [a, b] = current(catalog).items
  return a && b ? [`${a.name} 하나 줘`, `${b.name} 얼마예요?`] : []
}

export function correct(rawText: string, catalog: Catalog): {text: string; similar: string | null} {
  if (!catalog) return {text: rawText, similar: null}
  const {text, ask} = fixNames(rawText, {seed: {...catalog, ...current(catalog)}, hints})
  return {text, similar: ask}
}

export function interpret(text: string, context: Record<string, unknown>, catalog: Catalog): Array<Record<string, unknown>> {
  if (!catalog) return []
  return quickOps({text, seed: catalog, hints, pending: context.pending ?? null}) ?? []
}
