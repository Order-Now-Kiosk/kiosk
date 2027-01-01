// 받아 적은 글을 메뉴판에 맞춰 바로잡고(voice.mjs), 짧은 말의 뜻을 규칙으로 푼다.
import hints from '../../contracts/voice-hints.json' with {type: 'json'}
import {fixNames, hintList, quickOps} from '../../contracts/voice.mjs'

type Catalog = Record<string, unknown> | null

/** 받아 적을 때 점수를 조금 더 줄 말 */
export const hintWords = (catalog: Record<string, unknown>): {words: string[]; boost: number} => ({words: hintList(catalog, hints), boost: hints.hintBoost})

export function correct(rawText: string, catalog: Catalog): {text: string; similar: string | null} {
  if (!catalog) return {text: rawText, similar: null}
  const {text, ask} = fixNames(rawText, {seed: catalog, hints})
  return {text, similar: ask}
}

export function interpret(text: string, context: Record<string, unknown>, catalog: Catalog): Array<Record<string, unknown>> {
  if (!catalog) return []
  return quickOps({text, seed: catalog, hints, pending: context.pending ?? null}) ?? []
}
