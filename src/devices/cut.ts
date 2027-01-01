// 이어지는 소리에서 한마디의 처음과 끝을 찾는다. 조각마다 사람 말일 몫(0~1)을 받는다.

export const RATE = 16_000
/** 한 조각의 길이. 말소리를 찾는 모델(speech.onnx)이 정한 값이다 */
export const FRAME = 512
const FRAME_MS = (FRAME / RATE) * 1000
/** 이만큼이면 말이 시작됐다고 본다. 끝은 조금 더 너그럽게 본다 */
const START = 0.5
const KEEP = 0.35
/** 첫소리가 잘리지 않게 앞뒤로 더 붙인다 */
const AROUND_MS = 300
/** 말하는 동안 이만큼마다 지금까지의 소리를 내보낸다. 받아쓰기가 이보다 느리면 가장 새것만 적는다(listen.ts) */
const PART_MS = 96
/** 이보다 짧으면 기침이나 부딪히는 소리다 */
const LEAST_MS = 160

export type Cut =
  | {type: 'began'}
  /** 아직 말하는 중. rest 는 말이 멈췄다는 뜻이고, 이대로 끝나면 said 에 똑같은 소리가 온다 */
  | {type: 'part'; sound: Float32Array; rest: boolean}
  | {type: 'said'; sound: Float32Array}
  | {type: 'noise'}

export class Cutter {
  private frames: Float32Array[] = []
  talking = false
  private spoken = 0
  private quiet = 0
  private readonly silenceMs: number
  private readonly maxMs: number
  constructor(silenceMs: number, maxMs: number) {
    this.silenceMs = silenceMs
    this.maxMs = maxMs
  }

  add(frame: Float32Array, share: number): Cut | null {
    this.frames.push(frame)
    const around = Math.ceil(AROUND_MS / FRAME_MS)
    if (!this.talking) {
      this.spoken = share >= START ? this.spoken + 1 : 0
      if (this.frames.length > around + this.spoken) this.frames.shift()
      if (this.spoken < 2) return null
      this.talking = true
      return {type: 'began'}
    }
    if (share >= KEEP) {
      this.spoken++
      this.quiet = 0
    } else this.quiet++
    const over = this.quiet * FRAME_MS >= this.silenceMs
    if (!over && this.frames.length * FRAME_MS < this.maxMs) {
      if (this.spoken * FRAME_MS < LEAST_MS || this.quiet > around) return null
      const rest = this.quiet === around
      return rest || this.frames.length % Math.round(PART_MS / FRAME_MS) === 0 ? {type: 'part', sound: join(this.frames), rest} : null
    }
    const said = this.spoken * FRAME_MS >= LEAST_MS, sound = join(this.frames.slice(0, this.frames.length - Math.max(0, this.quiet - around)))
    this.reset()
    return said ? {type: 'said', sound} : {type: 'noise'}
  }

  reset() {
    this.frames = []
    this.talking = false
    this.spoken = this.quiet = 0
  }
}

function join(frames: Float32Array[]): Float32Array {
  const all = new Float32Array(frames.length * FRAME)
  frames.forEach((f, i) => all.set(f, i * FRAME))
  return all
}
