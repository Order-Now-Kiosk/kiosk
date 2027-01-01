import {fromNative, native, tellNative} from '../bridge/native'
import type {ToNative} from '../bridge/native'
import {choose} from './near'
import type {Answers, Engine, FromWriter, Lesson, ModelFiles, ToWriter} from './write.worker'

/** 작은 것은 Nano(4억 5천만 개), 큰 것은 기본 모델(20억 개) */
export type Size = 'small' | 'big'
export interface Writing {
  /** ABSENT 는 아직 받지 않음, NONE 은 이 기기에서는 안 됨. TOO_SLOW 는 되기는 하지만 기획서의 기준보다 느림 */
  step: 'NONE' | 'ABSENT' | 'LOADING' | 'READY' | 'TOO_SLOW' | 'ERROR'
  size: Size
  /** 고를 수 있는 것과 받을 크기(MB) */
  choices: Partial<Record<Size, number>>
  percent: number | null
  detail: string | null
  selfTestMs: number | null
  name: string | null
}

// 판을 못 박아 둔다. 저장소가 바뀌어도 확인한 것과 같은 파일을 받는다.
const FILES: Record<Size, ModelFiles> = {
  small: {id: 'onnx-community/cohere-transcribe-2.0-nano-ONNX', revision: '772ddbc4c50b683b944afd58dc48e1bbc9040797'},
  big: {id: 'onnx-community/cohere-transcribe-2.0-ONNX', revision: '03597dd031704c6ca168d70cfe7026176dd952b5'},
}
const NAME: Record<Size, string> = {small: 'cohere-2.0-nano', big: 'cohere-2.0'}
const MB = {small: {q4f16: 375, q4: 546}, big: {q4f16: 1619}}
const SAVED = 'ordernow.stt'
/** 3초짜리 시험 녹음을 이보다 오래 받아 적으면 느린 기기다 */
const SLOW_MS = 1500
/** 이보다 빠른 기기에서만 말하는 동안에도 계속 받아 적는다 */
const QUICK_MS = 800

const saved = {
  get: (): Size | null => {
    try {
      const size = localStorage.getItem(SAVED)
      return size === 'small' || size === 'big' ? size : null
    } catch {
      return null
    }
  },
  set: (size: Size) => {
    try {
      localStorage.setItem(SAVED, size)
    } catch {
      // 저장이 막힌 브라우저. 다음에 켤 때 다시 묻는다.
    }
  },
}

/** 이 브라우저에서 모델을 돌릴 방법 */
async function engine(): Promise<{how: Engine; choices: Writing['choices']}> {
  if (native) return {how: {device: 'native'}, choices: {small: MB.small.q4}}
  const gpu = await navigator.gpu?.requestAdapter().catch(() => null)
  if (!gpu || gpu.info.isFallbackAdapter) return {how: {device: 'wasm', dtype: 'q4'}, choices: {small: MB.small.q4}}
  if (!gpu.features.has('shader-f16')) return {how: {device: 'webgpu', dtype: 'q4'}, choices: {small: MB.small.q4}}
  // 큰 모델은 메모리를 2GB 넘게 쓴다. 메모리를 알려 주지 않는 브라우저에서는 막지 않는다.
  const roomy = ((navigator as {deviceMemory?: number}).deviceMemory ?? 8) >= 8
  return {how: {device: 'webgpu', dtype: 'q4f16'}, choices: {small: MB.small.q4f16, ...(roomy ? {big: MB.big.q4f16} : {})}}
}

/** 받아 둔 것이 아직 있는가. 브라우저는 자리가 모자라면 지운다 */
async function kept(size: Size, how: Engine): Promise<boolean> {
  if (how.device === 'native' || !('caches' in globalThis)) return false
  const {id, revision} = FILES[size], cache = await caches.open('transformers-cache')
  // 큰 모델은 한 파일이 둘로 나뉘어 있다. 받다가 끊기면 몇 개만 남는다.
  const names = [`decoder_model_merged_${how.dtype}.onnx_data`, `encoder_model_${how.dtype}.onnx_data`, ...(size === 'big' ? [`encoder_model_${how.dtype}.onnx_data_1`] : [])]
  const found = await Promise.all(names.map(name => cache.match(`https://huggingface.co/${id}/resolve/${revision}/onnx/${name}`)))
  return found.every(Boolean)
}

/** 일꾼에게 시키고 답을 기다린다 */
class Helper {
  private readonly worker = new Worker(new URL('./write.worker.ts', import.meta.url), {type: 'module'})
  private readonly waiting = new Map<number, {done(value: never): void; fail(error: Error): void}>()
  private count = 0
  constructor(progress: (loaded: number) => void, broken: (detail: string) => void) {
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

async function testSound(): Promise<Float32Array> {
  const bytes = await (await fetch(new URL(`${import.meta.env.BASE_URL}models/hear-test.wav`, location.href))).arrayBuffer()
  return Float32Array.from(new Int16Array(bytes, 44), n => n / 32768)
}

/** 말소리를 글로 바꾼다. 웹에서는 브라우저가, 안드로이드 앱에서는 기기 프로그램이 모델을 돌린다 */
class Writer {
  state: Writing = {step: 'ABSENT', size: 'small', choices: {}, percent: null, detail: null, selfTestMs: null, name: null}
  private readonly watchers = new Set<() => void>()
  private helper: Helper | null = null
  private how: Engine | null = null
  private loading: Promise<void> | null = null
  private lesson: Lesson | null = null
  /** 기기 프로그램이 모델을 다 켰거나 못 켰다 */
  private nativeDone: {done(): void; fail(error: Error): void} | null = null
  private readonly answers = new Map<number, (answer: never) => void>()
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
  get quick() {
    return this.usable && this.state.selfTestMs! <= QUICK_MS
  }

  /** 켤 때 한 번. 이미 받아 둔 것이 있으면 바로 켜고, 없으면 묻기 전에는 받지 않는다 */
  async look() {
    const {how, choices} = await engine()
    this.how = how
    const size = saved.get() ?? 'small'
    this.set({choices, size: choices[size] ? size : 'small'})
    if (how.device === 'native') {
      fromNative(message => {
        if (message.type === 'stt.tokens' || message.type === 'stt.scores') {
          this.answers.get(message.id)?.((message.type === 'stt.tokens' ? message.tokens : message.scores) as never)
          this.answers.delete(message.id)
        }
        if (message.type !== 'stt.state') return
        if (message.step === 'READY') return this.nativeDone ? this.nativeDone.done() : void this.load()
        if (message.step === 'LOADING' && !this.loading) void this.load()
        if (message.step === 'ERROR' || message.step === 'NONE') this.nativeDone?.fail(new Error(message.detail ?? message.step))
        this.set({step: message.step, percent: message.percent, detail: message.detail})
      })
      return tellNative({type: 'stt.hello'})
    }
    if (saved.get() && (await kept(this.state.size, how).catch(() => false))) void this.load()
  }

  /** 모델을 받고 켠다. 받아 둔 것이면 켜기만 한다. 끝나면 state 에 결과가 있다 */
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
    const how = this.how, total = (this.state.choices[size] ?? MB.small.q4) * 1e6
    const fresh = how.device !== 'native' && !(await kept(size, how).catch(() => false))
    this.helper?.close()
    const helper = (this.helper = new Helper(
      loaded => fresh && this.state.step === 'LOADING' && this.set({percent: Math.min(99, Math.floor((loaded / total) * 100))}),
      detail => this.helper === helper && this.set({step: 'ERROR', detail}),
    ))
    this.set({step: 'LOADING', size, percent: fresh ? 0 : this.state.percent, detail: null, selfTestMs: null, name: null})
    if (how.device === 'native') {
      const ready = new Promise<void>((done, fail) => (this.nativeDone = {done, fail}))
      tellNative({type: 'stt.get'})
      await Promise.all([helper.ask({type: 'load', files: FILES[size], engine: how}), ready]).finally(() => (this.nativeDone = null))
    } else {
      void navigator.storage?.persist?.().catch(() => false)
      await helper.ask({type: 'load', files: FILES[size], engine: how})
      saved.set(size)
    }
    this.set({percent: null})
    await this.pass()
    // 처음 한 번은 준비하느라 느리다. 두 번째로 잰다.
    const sound = await testSound()
    await this.say(sound)
    const from = performance.now()
    await this.say(sound)
    const selfTestMs = Math.round(performance.now() - from)
    if (this.helper !== helper) return
    this.set({step: selfTestMs > SLOW_MS ? 'TOO_SLOW' : 'READY', selfTestMs, name: `${NAME[size]}-${how.device === 'native' ? 'q4' : how.dtype}`})
  }

  /** 메뉴판이 바뀌면 메뉴 이름을 다시 알려 준다 */
  teach(lesson: Lesson) {
    this.lesson = lesson
    if (this.usable) void this.pass().catch(error => console.warn('받아쓰기 힌트', error))
  }
  private async pass() {
    if (!this.lesson) return
    const {lesson} = this, phrases = await this.helper!.ask({type: 'hints', lesson})
    if (native) tellNative({type: 'stt.hints', phrases, boost: lesson.boost})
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
