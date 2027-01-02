// 받아쓰기. 텔레그램의 TinyASR(한국어, 38MB)을 이 기기 안에서 돌린다. 목소리는 밖으로 나가지 않는다.
// 셈은 tools/tiny 에서 만든 파일(tiny.wasm)이 하고, 여기서는 소리와 글을 넘겨주고 받는다.
import {bare, choose, Near, swap, TINY} from './near'
import type {MenuGuess, Word} from './near'

/** words는 받아쓸 때 점수를 더 줄 말, near는 잘못 들었을 때 다시 견줄 말이다. */
export interface Lesson {words: string[]; near: {words: Word[]; known: string[]}}

interface Wasm {
  memory: WebAssembly.Memory
  room(bytes: number): number
  load(): number
  hint(score: number): void
  write(beam: number): number
  said(): number
  odds(): number
  retry(beam: number, bonus: number): number
  retry_odds(bonus: number): number
}
// 연습 녹음으로 고른 값(docs/devices.md ‘말로 주문’)
const HINT = 1.7
const BEAM = 4
/** 소리가 가까운 것부터 이만큼만 견준다. 더 견줘도 낫지 않았다 */
const MOST = 3
const BOOST = 6

export class Tiny {
  private near: Near | null = null
  private readonly wasm: Wasm
  constructor(wasm: WebAssembly.Instance, model: Uint8Array) {
    this.wasm = wasm.exports as unknown as Wasm
    this.give(model)
    if (!this.wasm.load()) throw new Error('모델 파일이 아니다')
  }

  private give({buffer, byteOffset, byteLength}: Uint8Array | Float32Array) {
    const at = this.wasm.room(byteLength)
    new Uint8Array(this.wasm.memory.buffer, at, byteLength).set(new Uint8Array(buffer, byteOffset, byteLength))
  }
  private said(length: number): string {
    return new TextDecoder().decode(new Uint8Array(this.wasm.memory.buffer, this.wasm.said(), length)).normalize('NFC')
  }
  private odds(text: string, menus?: string): number {
    this.give(new TextEncoder().encode(menus ? text + '\n' + menus : text))
    return menus ? this.wasm.retry_odds(BOOST) : this.wasm.odds()
  }

  learn({words, near}: Lesson): null {
    this.give(new TextEncoder().encode(words.join('\n')))
    this.wasm.hint(HINT)
    this.near = new Near(near.words, near.known, TINY)
    return null
  }

  /** 처음 글에 없던 메뉴가 정말 들렸는지 같은 소리로 한 번 더 본다. 다른 글까지 바뀌면 버린다. */
  private retry(text: string, choices: MenuGuess[]): string {
    if (!choices.length) return text
    const menus = [...new Set(choices.map(g => g.menu))].join('\n')
    this.give(new TextEncoder().encode(menus))
    const heard = this.said(this.wasm.retry(BEAM, BOOST))
    if (!heard) return text
    const alternatives = choices.map(g => swap(text, [g]))
    const match = alternatives.find(t => bare(t) === bare(heard))
    if (match) return match
    if (bare(heard) !== bare(text) || choices.every(g => g.requireMatch)) return text
    // 처음과 같이 적었어도 끝까지 경쟁한 후보가 있으면 같은 가산점으로 문장 전체의 점수를 확인한다.
    const was = this.odds(text, menus)
    if (!Number.isFinite(was)) return text
    const passed = alternatives.filter((t, i) => !choices[i]!.requireMatch && this.odds(t, menus) - was > choices[i]!.least)
    return passed.length === 1 ? passed[0]! : text
  }

  /** 한마디(16kHz)를 글로. glance 는 말하는 동안 얼른 적어 보는 것이라 메뉴 이름을 다시 견주지 않는다 */
  write(sound: Float32Array, glance = false): string {
    this.give(sound)
    const text = this.said(this.wasm.write(BEAM))
    if (glance || !this.near || !text) return text
    const {guesses, menus} = this.near.candidates(text)
    if (!guesses.length) return this.retry(text, menus.slice(0, MOST))
    const was = this.odds(text)
    if (!Number.isFinite(was)) return text
    const first = guesses.slice(0, MOST)
    const result = choose(text, first, first.map(g => this.odds(swap(text, [g])) - was))
    return result === text ? this.retry(text, menus.slice(0, MOST)) : result
  }
}
