import {speaker} from './speaker'
import type {FromEar, ToEar} from './ear.worker'
import {FRAME, RATE} from './cut'
import {steady} from './steady'
import {writer} from './writer'

export interface Ear {
  hearing(state: 'LISTENING' | 'HEARING' | 'WRITING'): void
  /** 말하는 동안, 지금까지 받아 적은 글 */
  partial(text: string): void
  heard(text: string, ms: number): void
  failed(detail: string): void
}

// 소리를 다루는 자리(AudioWorklet)에서 도는 몇 줄. 128개씩 오는 소리를 한 조각으로 모아 넘긴다.
const MIC = `registerProcessor('mic', class extends AudioWorkletProcessor {
  all = new Float32Array(${FRAME}); n = 0
  process([[sound]]) {
    for (const v of sound ?? []) {
      this.all[this.n++] = v
      if (this.n === ${FRAME}) { this.port.postMessage(this.all); this.n = 0 }
    }
    return true
  }
})`

const why = (error: unknown) => {
  const name = error instanceof DOMException ? error.name : ''
  return name === 'NotAllowedError' ? '마이크 권한이 꺼져 있어요' : name === 'NotFoundError' ? '마이크가 없어요' : name === 'NotReadableError' ? '다른 프로그램이 마이크를 쓰고 있어요' : '이 브라우저에서는 마이크를 못 써요'
}

/** 마이크를 켜고 한마디씩 글로 바꾼다. 소리는 메모리에서만 쓰고, 그만 들으면 바로 지운다 */
export function listener(ear: Ear) {
  /** 지금 듣는 차례. 그만 들으면 늦게 온 것을 모두 버린다 */
  let now: {silenceMs: number; maxMs: number} | null = null
  let close: (() => void) | null = null
  let worker: Worker | null = null
  const tell = (message: ToEar) => worker!.postMessage(message, message.type === 'sound' ? [message.sound.buffer] : [])

  async function open(turn: NonNullable<typeof now>) {
    const stop: Array<() => void> = []
    const shut = () => stop.splice(0).forEach(fn => fn())
    close = shut
    try {
      const stream = await navigator.mediaDevices.getUserMedia({audio: {channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true}})
      stop.push(() => stream.getTracks().forEach(t => t.stop()))
      if (now !== turn) return shut()
      const sound = new AudioContext({sampleRate: RATE})
      stop.push(() => void sound.close())
      const code = URL.createObjectURL(new Blob([MIC], {type: 'text/javascript'}))
      await sound.audioWorklet.addModule(code).finally(() => URL.revokeObjectURL(code))
      if (now !== turn) return shut()
      worker ??= new Worker(new URL('./ear.worker.ts', import.meta.url), {type: 'module'})
      stop.push(() => tell({type: 'drop'}))
      worker.onmessage = ({data}: MessageEvent<FromEar>) => now === turn && void cut(turn, data)
      tell({type: 'start', model: new URL(`${import.meta.env.BASE_URL}models/speech.onnx`, location.href).href, ...turn})
      const mic = new AudioWorkletNode(sound, 'mic', {numberOfOutputs: 0})
      // 안내 음성을 내는 동안에 들린 것은 손님 말이 아니다.
      mic.port.onmessage = ({data}: MessageEvent<Float32Array>) => now === turn && tell(speaker.speaking() ? {type: 'drop'} : {type: 'sound', sound: data})
      sound.createMediaStreamSource(stream).connect(mic)
      await sound.resume()
      stream.getAudioTracks()[0]!.addEventListener('ended', () => now === turn && ear.failed('마이크가 빠짐'))
    } catch (error) {
      shut()
      console.warn('마이크', error)
      if (now === turn) ear.failed(why(error))
    }
  }

  /** 몇 번째 말인지. 말이 끝난 뒤에 늦게 온 글은 보이지 않는다 */
  let speech = 0
  /** 말하는 동안 받아 적을 소리. 밀리면 가장 새것만 적는다 */
  let next: Float32Array | null = null
  let following = false
  let calm = steady()
  /** 말이 멈춘 사이에 미리 받아 적은 것. 그대로 끝나면 이것을 쓴다 */
  let early: {length: number; lessonId: number; text: Promise<string>} | null = null

  const write = async (sound: Float32Array) => {
    const from = performance.now(), text = await writer.write(sound).catch(() => '')
    // 걸린 시간만 이 기기의 성능 기록에 남는다.
    performance.measure('ordernow.stt', {start: from})
    return text
  }
  async function follow() {
    if (following) return
    following = true
    while (next) {
      const sound = next, mine = speech
      next = null
      const text = await writer.glance(sound).catch(() => '')
      if (mine !== speech || !text) continue
      const sure = calm(text)
      if (sure) ear.partial(sure)
    }
    following = false
  }
  function part({sound, rest}: Extract<FromEar, {type: 'part'}>) {
    if (!rest) {
      if (!writer.quick(sound)) return
      next = sound
      return void follow()
    }
    const mine = speech, {lessonId} = writer
    next = null
    early = {length: sound.length, lessonId, text: write(sound)}
    void early.text.then(text => mine === speech && lessonId === writer.lessonId && text && ear.partial(text))
  }

  async function cut(turn: typeof now, message: FromEar) {
    if (message.type === 'failed') return ear.failed(message.detail)
    if (message.type === 'part') return part(message)
    if (message.type === 'ready') return
    const ready = early
    speech++
    next = early = null
    calm = steady()
    if (message.type === 'began') return ear.hearing('HEARING')
    if (message.type === 'noise') return ear.hearing('LISTENING')
    const from = performance.now()
    ear.hearing('WRITING')
    // 미리 적은 뒤나 적는 중에 메뉴판이 바뀌면 같은 소리를 새 판으로 다시 듣는다.
    const {lessonId} = writer
    let text = await (ready?.length === message.sound.length && ready.lessonId === lessonId ? ready.text : write(message.sound))
    if (now === turn && lessonId !== writer.lessonId) text = await write(message.sound)
    if (now !== turn) return
    if (text) ear.heard(text, Math.round(performance.now() - from))
    else ear.hearing('LISTENING')
  }

  // 듣는 중에 모델이 다 켜지면 그때 마이크를 켠다.
  writer.watch(() => now && !close && writer.usable && void open(now))

  return {
    start(silenceMs: number, maxMs: number) {
      if (now) return
      now = {silenceMs, maxMs}
      if (writer.usable) void open(now)
    },
    stop() {
      now = null
      speech++
      next = early = null
      close?.()
      close = null
    },
  }
}
