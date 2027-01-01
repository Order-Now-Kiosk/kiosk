// 받아 적은 글을 메뉴판에 맞춰 바로잡고(voice.mjs), 짧은 말의 뜻을 규칙으로 푼다.
import hints from '../../contracts/voice-hints.json' with {type: 'json'}
import {fixNames, hintList, quickOps} from '../../contracts/voice.mjs'
import type {Kind, Word} from '../devices/near'
import {toward} from '../state/words.ts'

interface Menu {
  items: Array<{name: string; easyName: string; aliases: string[]; unit: string}>
  groups: Array<{options: Array<{name: string; easyName: string}>}>
  alternatives: Array<{names: string[]}>
}
type Catalog = Record<string, unknown> | null

/** 받아 적을 때 점수를 조금 더 줄 말 */
export const hintWords = (catalog: Record<string, unknown>): {words: string[]; boost: number} => ({words: hintList(catalog, hints), boost: hints.hintBoost})

const COUNTS = ['한', '두', '세', '네', '다섯', '여섯']
/** 잘못 적었을 때 되찾을 말(near.ts). known 은 메뉴판에 없어도 들은 그대로 둘 말 */
export function nearWords(catalog: Record<string, unknown>): {words: Word[]; known: string[]} {
  const {items, groups, alternatives} = catalog as unknown as Menu
  const all = (kind: Kind, texts: string[]) => texts.map((text): Word => ({text, kind}))
  const options = groups.flatMap(g => g.options.flatMap(o => [o.name.replace(/\s*\(.*/, ''), o.easyName]))
  return {
    words: [
      ...all('menu', items.flatMap(i => [i.name, i.easyName, ...i.aliases])),
      // 한 글자(톨, 핫)는 아무 말에나 비슷하므로 조사를 붙인다.
      ...all('option', options.map(t => (t.length > 1 ? t : toward(t)))),
      ...all('count', COUNTS.flatMap(n => [...new Set(['개', '잔', '컵', '인분', ...items.map(i => i.unit)])].map(u => `${n} ${u}`))),
      ...all('say', hints.say),
    ],
    known: [
      ...hints.filler, ...hints.cancel, ...Object.values(hints.numbers).flat(), ...Object.values(hints.short).flat(), ...alternatives.flatMap(a => a.names),
      ...COUNTS.flatMap(n => ['사람', '명', '분'].map(u => `${n} ${u}`)),
    ],
  }
}

/** 모델을 받기 전에 눌러 볼 말 */
export function examples(catalog: Record<string, unknown>): string[] {
  const [a, b] = (catalog as unknown as Menu).items
  return a && b ? [`${a.name} 하나 줘`, `${b.name} 얼마예요?`] : []
}

// 받아쓰기는 말끝이 올라가면 물음표를 붙인다. 개수나 ‘주세요’로 끝난 말은 묻는 말이 아니라 주문이다. “아아 하나요?”
const ORDERED = new RegExp(`((하나|둘|셋|넷|(${Object.values(hints.numbers).flat().join('|')})\\s*(${hints.units.join('|')}))(이?요)?|주세요|줘요?|할게요)\\?$`)

export function correct(rawText: string, catalog: Catalog): {text: string; similar: string | null} {
  if (!catalog) return {text: rawText, similar: null}
  const {text, ask} = fixNames(rawText.trim().replace(ORDERED, '$1.'), {seed: catalog, hints})
  return {text, similar: ask}
}

export function interpret(text: string, context: Record<string, unknown>, catalog: Catalog): Array<Record<string, unknown>> {
  if (!catalog) return []
  return quickOps({text, seed: catalog, hints, pending: context.pending ?? null}) ?? []
}
