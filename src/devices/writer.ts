import {RATE} from './cut'
import type {Lesson} from './tiny'
import type {Answers, FromWriter, ToWriter} from './tiny.worker'

export interface Writing {
  step: 'LOADING' | 'READY' | 'TOO_SLOW' | 'ERROR'
  percent: number | null
  detail: string | null
  selfTestMs: number | null
  name: string | null
}

const MODEL_BYTES = 37_771_646
/** 3초짜리 시험 녹음을 이보다 오래 받아 적으면 느린 기기다 */
const SLOW_MS = 1500
/** 말하는 동안에는 이 안에 받아 적을 수 있을 때만 적는다. 오래 걸리면 말이 끝났을 때의 답이 그만큼 늦어진다 */
const QUICK_MS = 800

/** 일꾼에게 시키고 답을 기다린다 */
class Helper {
  private readonly worker: Worker
  private readonly waiting = new Map<number, {done(value: never): void; fail(error: Error): void}>()
  private count = 0
  constructor(progress: (loaded: number) => void, broken: (detail: string) => void) {
    this.worker = new Worker(new URL('./tiny.worker.ts', import.meta.url), {type: 'module'})
    this.worker.onmessage = ({data}: MessageEvent<FromWriter>) => {
      if (data.type === 'progress') return progress(data.loaded)
      const w = this.waiting.get(data.id)
      this.waiting.delete(data.id)
      if (data.type === 'answer') w?.done(data.value as never)
      else w?.fail(new Error(data.detail))
    }
    this.worker.onerror = event => {
      for (const w of this.waiting.values()) w.fail(new Error(event.message))
      broken(event.message)
    }
  }
  ask<T extends ToWriter>(message: T): Promise<Answers[T['type']]> {
    const id = ++this.count
    return new Promise((done, fail) => {
      this.waiting.set(id, {done, fail})
      this.worker.postMessage({id, message})
    })
  }
  close() {
    this.worker.terminate()
    for (const w of this.waiting.values()) w.fail(new Error('closed'))
  }
}

/** 소리의 길이(초). 짧아도 걸리는 시간이 있어 1초를 더한다 */
const span = (sound: Float32Array) => sound.length / RATE + 1
const inside = (name: string) => new URL(`${import.meta.env.BASE_URL}models/${name}`, location.href).href

async function testSound(): Promise<Float32Array> {
  const bytes = await (await fetch(inside('hear-test.wav'))).arrayBuffer()
  return Float32Array.from(new Int16Array(bytes, 44), n => n / 32768)
}

class Writer {
  state: Writing = {step: 'LOADING', percent: null, detail: null, selfTestMs: null, name: null}
  private readonly watchers = new Set<() => void>()
  private helper: Helper | null = null
  private loading: Promise<void> | null = null
  private lesson: Lesson | null = null
  private generation = 0
  private teaching: Promise<void> = Promise.resolve()
  /** 가장 최근에 1초 분량을 받아 적는 데 걸린 시간(ms) */
  private pace = 0

  watch(listener: () => void) {
    this.watchers.add(listener)
    return () => void this.watchers.delete(listener)
  }
  private set(patch: Partial<Writing>) {
    this.state = {...this.state, ...patch}
    this.watchers.forEach(fn => fn())
  }
  get usable() {
    return this.state.step === 'READY' || this.state.step === 'TOO_SLOW'
  }
  /** 서로 다른 매장의 같은 판 번호도 구분하는 이 기기 안의 차례 */
  get lessonId() {
    return this.generation
  }
  /** 이만큼의 소리를 얼른 받아 적을 수 있는가 */
  quick(sound: Float32Array) {
    return this.usable && this.pace * span(sound) <= QUICK_MS
  }

  /** 웹과 안드로이드 모두 앱에 들어 있는 한국어 TinyASR를 쓴다. */
  load(): Promise<void> {
    if (this.loading) return this.loading
    if (this.usable) return this.teaching
    this.loading = this.start().catch(error => {
      console.warn('받아쓰기', error)
      this.helper?.close()
      this.helper = null
      this.set({step: 'ERROR', percent: null, detail: '받아쓰기 모델을 켜지 못했어요'})
    }).finally(() => { this.loading = null })
    return this.loading
  }

  private async start() {
    this.helper?.close()
    this.set({step: 'LOADING', percent: 0, detail: null, selfTestMs: null, name: null})
    const helper = (this.helper = new Helper(
      loaded => this.set({percent: Math.min(99, Math.floor(loaded * 100 / MODEL_BYTES))}),
      detail => this.set({step: 'ERROR', percent: null, detail, name: null}),
    ))
    await helper.ask({type: 'open', model: inside('ko.tiny')})
    this.set({percent: null})
    let taught = this.lesson
    if (taught) await helper.ask({type: 'hints', lesson: taught})
    // 켜는 동안에는 다른 일과 겹쳐 느리게 나오기도 한다. 몇 번 해 보고 가장 빠른 것으로 잰다.
    const sound = await testSound(), took: number[] = []
    for (let n = 0; n < 4; n++) {
      const from = performance.now()
      await this.say(sound)
      took.push(performance.now() - from)
    }
    const selfTestMs = Math.round(Math.min(...took))
    // 속도를 재는 동안 메뉴판이 도착하거나 새 판으로 바뀔 수도 있다.
    while (this.lesson && taught !== this.lesson) {
      taught = this.lesson
      await helper.ask({type: 'hints', lesson: taught})
    }
    this.set({step: selfTestMs > SLOW_MS ? 'TOO_SLOW' : 'READY', selfTestMs, name: 'tinyasr-ko'})
  }

  /** 일꾼은 메뉴판과 소리를 보낸 순서로 처리한다. */
  teach(lesson: Lesson) {
    this.generation++
    this.lesson = lesson
    if (!this.usable) return
    const helper = this.helper!
    this.teaching = helper.ask({type: 'hints', lesson}).then(() => {}, error => {
      if (helper !== this.helper || lesson !== this.lesson) return
      // 지운 메뉴가 남은 채로 받아쓰지 않는다. 다음 voice.prepare에서 새 판으로 다시 켠다.
      console.warn('받아쓰기 힌트', error)
      this.set({step: 'ERROR', percent: null, detail: '새 메뉴판을 익히지 못했어요', name: null})
    })
  }

  /** 한마디(16kHz)를 글로. 알아들은 것이 없으면 빈 글 */
  async write(sound: Float32Array): Promise<string> {
    return this.usable ? this.say(sound) : ''
  }
  /** 말하는 동안 지금까지의 소리를 얼른 글로. 메뉴 이름은 다시 견주지 않는다 */
  async glance(sound: Float32Array): Promise<string> {
    return this.usable ? this.say(sound, true) : ''
  }
  private async say(sound: Float32Array, glance = false): Promise<string> {
    const {helper, generation} = this
    const from = performance.now(), text = await helper!.ask({type: 'write', sound, glance})
    // 이전 매장이나 메뉴판으로 쓴 글이 새 판의 주문이 되지 않게 한다.
    if (helper !== this.helper || generation !== this.generation || this.state.step === 'ERROR') return ''
    this.pace = (performance.now() - from) / span(sound)
    return text
  }
}

export const writer = new Writer()
