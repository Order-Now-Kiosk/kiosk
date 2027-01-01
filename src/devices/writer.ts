import {fromNative, native, tellNative} from '../bridge/native'
import type {ToNative} from '../bridge/native'
import {RATE} from './cut'
import {choose} from './near'
import type {Answers, Engine, FromWriter, Lesson, ModelFiles, ToWriter} from './write.worker'

/** tiny 는 키오스크에 들어 있는 TinyASR. small 과 big 은 따로 받는 Cohere Transcribe 2.0 의 Nano(4억 5천만 개)와 기본 모델(20억 개) */
export type Size = 'tiny' | 'small' | 'big'
export interface Writing {
  /** NONE 은 이 기기에서는 안 됨. TOO_SLOW 는 되기는 하지만 기획서의 기준보다 느림 */
  step: 'NONE' | 'LOADING' | 'READY' | 'TOO_SLOW' | 'ERROR'
  size: Size
  /** 고를 수 있는 것과 크기(MB) */
  choices: Partial<Record<Size, number>>
  percent: number | null
  detail: string | null
  selfTestMs: number | null
  name: string | null
}

// 판을 못 박아 둔다. 저장소가 바뀌어도 확인한 것과 같은 파일을 받는다.
const FILES: Record<Exclude<Size, 'tiny'>, ModelFiles> = {
  small: {id: 'onnx-community/cohere-transcribe-2.0-nano-ONNX', revision: '772ddbc4c50b683b944afd58dc48e1bbc9040797'},
  big: {id: 'onnx-community/cohere-transcribe-2.0-ONNX', revision: '03597dd031704c6ca168d70cfe7026176dd952b5'},
}
const NAME: Record<Size, string> = {tiny: 'tinyasr-ko', small: 'cohere-2.0-nano', big: 'cohere-2.0'}
const MB = {tiny: 38, small: {q4f16: 375, q4: 546}, big: {q4f16: 1619}}
/** 조작판에서 고른 모델 */
const SAVED = 'ordernow.writer'
/** 3초짜리 시험 녹음을 이보다 오래 받아 적으면 느린 기기다 */
const SLOW_MS = 1500
/** 말하는 동안에는 이 안에 받아 적을 수 있을 때만 적는다. 오래 걸리면 말이 끝났을 때의 답이 그만큼 늦어진다 */
const QUICK_MS = 800

const saved = {
  get: (): Size | null => {
    try {
      const size = localStorage.getItem(SAVED)
      return size === 'tiny' || size === 'small' || size === 'big' ? size : null
    } catch {
      return null
    }
  },
  set: (size: Size) => {
    try {
      localStorage.setItem(SAVED, size)
    } catch {
      // 저장이 막힌 브라우저. 다음에 켜면 처음 모델로 돌아간다.
    }
  },
}

/** 이 브라우저에서 모델을 돌릴 방법 */
async function engine(): Promise<{how: Engine; choices: Writing['choices']}> {
  if (native) return {how: {device: 'native'}, choices: {tiny: MB.tiny, small: MB.small.q4}}
  const gpu = await navigator.gpu?.requestAdapter().catch(() => null)
  if (!gpu || gpu.info.isFallbackAdapter) return {how: {device: 'wasm', dtype: 'q4'}, choices: {tiny: MB.tiny, small: MB.small.q4}}
  if (!gpu.features.has('shader-f16')) return {how: {device: 'webgpu', dtype: 'q4'}, choices: {tiny: MB.tiny, small: MB.small.q4}}
  // 큰 모델은 메모리를 2GB 넘게 쓴다. 메모리를 알려 주지 않는 브라우저에서는 막지 않는다.
  const roomy = ((navigator as {deviceMemory?: number}).deviceMemory ?? 8) >= 8
  return {how: {device: 'webgpu', dtype: 'q4f16'}, choices: {tiny: MB.tiny, small: MB.small.q4f16, ...(roomy ? {big: MB.big.q4f16} : {})}}
}

/** 받아 둔 것이 아직 있는가. 브라우저는 자리가 모자라면 지운다 */
async function kept(size: Exclude<Size, 'tiny'>, how: Engine): Promise<boolean> {
  if (how.device === 'native' || !('caches' in globalThis)) return false
  const {id, revision} = FILES[size], cache = await caches.open('transformers-cache')
  // 큰 모델은 한 파일이 둘로 나뉘어 있다. 받다가 끊기면 몇 개만 남는다.
  const names = [`decoder_model_merged_${how.dtype}.onnx_data`, `encoder_model_${how.dtype}.onnx_data`, ...(size === 'big' ? [`encoder_model_${how.dtype}.onnx_data_1`] : [])]
  const found = await Promise.all(names.map(name => cache.match(`https://huggingface.co/${id}/resolve/${revision}/onnx/${name}`)))
  return found.every(Boolean)
}

/** 일꾼에게 시키고 답을 기다린다 */
class Helper {
  private readonly worker: Worker
  private readonly waiting = new Map<number, {done(value: never): void; fail(error: Error): void}>()
  private count = 0
  constructor(size: Size, progress: (loaded: number) => void, broken: (detail: string) => void) {
    this.worker = size === 'tiny' ? new Worker(new URL('./tiny.worker.ts', import.meta.url), {type: 'module'}) : new Worker(new URL('./write.worker.ts', import.meta.url), {type: 'module'})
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

const base64 = (numbers: Float32Array) => {
  const bytes = new Uint8Array(numbers.buffer, numbers.byteOffset, numbers.byteLength)
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(text)
}

/** 소리의 길이(초). 짧아도 걸리는 시간이 있어 1초를 더한다 */
const span = (sound: Float32Array) => sound.length / RATE + 1
const inside = (name: string) => new URL(`${import.meta.env.BASE_URL}models/${name}`, location.href).href

async function testSound(): Promise<Float32Array> {
  const bytes = await (await fetch(inside('hear-test.wav'))).arrayBuffer()
  return Float32Array.from(new Int16Array(bytes, 44), n => n / 32768)
}

/** 말소리를 글로 바꾼다. TinyASR 은 어디서나 화면 안에서 돈다. Cohere 는 안드로이드 앱에서만 기기 프로그램이 돌린다 */
class Writer {
  state: Writing = {step: 'LOADING', size: 'tiny', choices: {}, percent: null, detail: null, selfTestMs: null, name: null}
  private readonly watchers = new Set<() => void>()
  private helper: Helper | null = null
  private how: Engine | null = null
  private loading: Promise<void> | null = null
  private lesson: Lesson | null = null
  /** 기기 프로그램이 모델을 다 켰거나 못 켰다 */
  private nativeDone: {done(): void; fail(error: Error): void} | null = null
  private readonly answers = new Map<number, (answer: never) => void>()
  /** 가장 최근에 1초 분량을 받아 적는 데 걸린 시간(ms) */
  private pace = 0
  private count = 0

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
  /** 이만큼의 소리를 얼른 받아 적을 수 있는가 */
  quick(sound: Float32Array) {
    return this.usable && this.pace * span(sound) <= QUICK_MS
  }

  /** 켤 때 한 번. 조작판에서 Cohere 를 골라 받아 둔 것이 있으면 그것을, 아니면 들어 있는 모델을 켠다 */
  async look() {
    const {how, choices} = await engine(), native = how.device === 'native', size = saved.get() ?? 'tiny'
    this.how = how
    this.set({choices})
    if (native) {
      fromNative(message => {
        if (message.type === 'stt.tokens' || message.type === 'stt.scores') {
          this.answers.get(message.id)?.((message.type === 'stt.tokens' ? message.tokens : message.scores) as never)
          this.answers.delete(message.id)
        }
        if (message.type !== 'stt.state' || message.step === 'ABSENT' || this.state.size !== 'small') return
        if (message.step === 'READY') return this.nativeDone ? this.nativeDone.done() : void this.load()
        if (message.step === 'LOADING' && !this.loading) void this.load()
        if (message.step === 'ERROR' || message.step === 'NONE') this.nativeDone?.fail(new Error(message.detail ?? message.step))
        this.set({step: message.step, percent: message.percent, detail: message.detail})
      })
    }
    void this.load(size !== 'tiny' && choices[size] && (native || (await kept(size, how).catch(() => false))) ? size : 'tiny')
  }

  /** 모델을 켠다. 없으면 먼저 받는다. 끝나면 state 에 결과가 있다 */
  load(size: Size = this.state.size): Promise<void> {
    if (this.loading && size === this.state.size) return this.loading
    if (this.usable && size === this.state.size) return Promise.resolve()
    const now: Promise<void> = this.start(size).catch(error => {
      if (this.loading !== now) return
      console.warn('받아쓰기', error)
      this.helper?.close()
      this.helper = null
      // 까닭을 기기 프로그램이 이미 알려 줬으면 그대로 둔다.
      if (this.state.step !== 'NONE' && this.state.step !== 'ERROR') this.set({step: 'ERROR', percent: null, detail: '받아쓰기 모델을 켜지 못했어요'})
    }).finally(() => {
      if (this.loading === now) this.loading = null
    })
    return (this.loading = now)
  }

  private async start(size: Size) {
    while (!this.how) await new Promise(done => setTimeout(done, 50))
    const how = this.how, total = this.state.choices[size]! * 1e6
    const fresh = size === 'tiny' || (how.device !== 'native' && !(await kept(size, how).catch(() => false)))
    this.helper?.close()
    const helper = (this.helper = new Helper(
      size,
      loaded => fresh && this.state.step === 'LOADING' && this.set({percent: Math.min(99, Math.floor((loaded / total) * 100))}),
      detail => this.helper === helper && this.set({step: 'ERROR', detail}),
    ))
    this.set({step: 'LOADING', size, percent: fresh ? 0 : null, detail: null, selfTestMs: null, name: null})
    if (size === 'tiny') await helper.ask({type: 'open', model: inside('ko.tiny')})
    else if (how.device === 'native') {
      const ready = new Promise<void>((done, fail) => (this.nativeDone = {done, fail}))
      tellNative({type: 'stt.get'})
      await Promise.all([helper.ask({type: 'load', files: FILES[size], engine: how}), ready]).finally(() => (this.nativeDone = null))
    } else {
      void navigator.storage?.persist?.().catch(() => false)
      await helper.ask({type: 'load', files: FILES[size], engine: how})
    }
    this.set({percent: null})
    await this.pass()
    // 켜는 동안에는 다른 일과 겹쳐 느리게 나오기도 한다. 몇 번 해 보고 가장 빠른 것으로 잰다.
    const sound = await testSound(), took: number[] = []
    for (let n = 0; n < 4; n++) {
      const from = performance.now()
      await this.say(sound)
      took.push(performance.now() - from)
    }
    const selfTestMs = Math.round(Math.min(...took))
    if (this.helper !== helper) return
    saved.set(size)
    this.set({step: selfTestMs > SLOW_MS ? 'TOO_SLOW' : 'READY', selfTestMs, name: size === 'tiny' ? NAME.tiny : `${NAME[size]}-${how.device === 'native' ? 'q4' : how.dtype}`})
  }

  /** 메뉴판이 바뀌면 메뉴 이름을 다시 알려 준다 */
  teach(lesson: Lesson) {
    this.lesson = lesson
    if (this.usable) void this.pass().catch(error => console.warn('받아쓰기 힌트', error))
  }
  private async pass() {
    if (!this.lesson) return
    const {lesson} = this, phrases = await this.helper!.ask({type: 'hints', lesson})
    if (native && phrases) tellNative({type: 'stt.hints', phrases, boost: lesson.boost})
  }

  /** 한마디(16kHz)를 글로. 알아들은 것이 없으면 빈 글 */
  async write(sound: Float32Array): Promise<string> {
    return this.usable ? this.say(sound) : ''
  }
  /** 말하는 동안 지금까지의 소리를 얼른 글로. 한마디가 끝나서 write 가 오면 적다 만다 */
  async glance(sound: Float32Array): Promise<string> {
    return this.usable ? this.say(sound, true) : ''
  }
  private ask<T>(message: (id: number) => ToNative): Promise<T> {
    const id = ++this.count
    return new Promise(done => {
      this.answers.set(id, done as (answer: never) => void)
      tellNative(message(id))
    })
  }
  private async say(sound: Float32Array, glance = false): Promise<string> {
    const from = performance.now(), text = await this.hear(sound, glance)
    this.pace = (performance.now() - from) / span(sound)
    return text
  }
  private async hear(sound: Float32Array, glance: boolean): Promise<string> {
    const helper = this.helper!, written = await helper.ask({type: 'write', sound, glance})
    if (typeof written === 'string') return written
    const {frames, features, prompt} = written
    const tokens = await this.ask<number[] | null>(id => ({type: 'stt.write', id, frames, features: base64(features), prompt, glance}))
    if (!tokens) throw new Error('native')
    const {text, guesses, tries} = await helper.ask({type: 'read', tokens})
    if (glance || !guesses.length) return text
    const scores = await this.ask<Array<number | null> | null>(id => ({type: 'stt.score', id, tries: guesses.map((g, i) => ({tokens: tries[i]!, least: g.least}))}))
    return choose(text, guesses, scores ?? [])
  }
}

export const writer = new Writer()
