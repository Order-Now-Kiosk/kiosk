// 받아쓰기. 텔레그램의 TinyASR(한국어, 36MB)을 이 기기 안에서 돌린다. 목소리는 밖으로 나가지 않는다.
// 셈은 tools/tiny 에서 만든 파일(tiny.wasm)이 하고, 여기서는 소리와 글을 넘겨주고 받는다.
import {choose, Near, swap, TINY} from './near'
import type {Lesson} from './write.worker'

interface Wasm {
  memory: WebAssembly.Memory
  room(bytes: number): number
  load(): number
  hint(score: number): void
  write(beam: number): number
  said(): number
  odds(): number
}
// 연습 녹음으로 고른 값(docs/devices.md ‘말로 주문’)
const HINT = 1.7
const BEAM = 4
/** 소리가 가까운 것부터 이만큼만 견준다. 더 견줘도 낫지 않았다 */
const MOST = 3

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
  private odds(text: string): number {
    this.give(new TextEncoder().encode(text))
    return this.wasm.odds()
  }

  learn({words, near}: Omit<Lesson, 'boost'>): null {
    this.give(new TextEncoder().encode(words.join('\n')))
    this.wasm.hint(HINT)
    this.near = new Near(near.words, near.known, TINY)
    return null
  }

  /** 한마디(16kHz)를 글로. glance 는 말하는 동안 얼른 적어 보는 것이라 메뉴 이름을 다시 견주지 않는다 */
  write(sound: Float32Array, glance = false): string {
    this.give(sound)
    const length = this.wasm.write(BEAM), text = new TextDecoder().decode(new Uint8Array(this.wasm.memory.buffer, this.wasm.said(), length)).normalize('NFC')
    const guesses = (!glance && this.near?.guesses(text).slice(0, MOST)) || []
    if (!guesses.length) return text
    const was = this.odds(text)
    return Number.isFinite(was) ? choose(text, guesses, guesses.map(g => this.odds(swap(text, [g])) - was)) : text
  }
}
