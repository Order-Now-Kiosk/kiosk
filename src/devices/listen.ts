import {speaker} from './speaker'
import type {FromEar, ToEar} from './ear.worker'
import {FRAME, RATE} from './cut'
import {writer} from './writer'

export interface Ear {
  hearing(state: 'LISTENING' | 'HEARING' | 'WRITING'): void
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

  async function cut(turn: typeof now, message: FromEar) {
    if (message.type === 'began') return ear.hearing('HEARING')
    if (message.type === 'noise') return ear.hearing('LISTENING')
    if (message.type === 'failed') return ear.failed(message.detail)
    if (message.type !== 'said') return
    const from = performance.now()
    ear.hearing('WRITING')
    const text = await writer.write(message.sound).catch(() => '')
    // 걸린 시간만 이 기기의 성능 기록에 남는다.
    performance.measure('ordernow.stt', {start: from})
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
      close?.()
      close = null
    },
  }
}
