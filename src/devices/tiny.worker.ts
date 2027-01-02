// 받아쓰기를 화면과 따로 돌리는 일꾼. 모델은 키오스크에 함께 들어 있다.
import {RATE} from './cut'
import {Tiny} from './tiny'
import relaxed from './tiny-relaxed.wasm?url'
import plain from './tiny.wasm?url'
import type {Lesson} from './tiny'

export type ToWriter =
  | {type: 'open'; model: string}
  | {type: 'hints'; lesson: Lesson}
  | {type: 'write'; sound: Float32Array; glance: boolean}
export interface Answers {open: null; hints: null; write: string}
export type FromWriter =
  | {type: 'progress'; loaded: number}
  | {type: 'answer'; id: number; value: Answers[keyof Answers]}
  | {type: 'failed'; id: number; detail: string}

const tell = (message: FromWriter) => self.postMessage(message)

let tiny: Tiny | null = null

const compile = async (url: string) => WebAssembly.compile(await (await fetch(url)).arrayBuffer())

async function unpack(url: string): Promise<Uint8Array> {
  const answer = await fetch(url)
  if (!answer.ok) throw new Error(`모델 ${answer.status}`)
  let loaded = 0
  const counted = answer.body!.pipeThrough(new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
    transform(bytes, out) {
      tell({type: 'progress', loaded: (loaded += bytes.length)})
      out.enqueue(bytes)
    },
  }))
  return new Uint8Array(await new Response(counted.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())
}

async function open(model: string): Promise<null> {
  // 빠른 셈(relaxed SIMD)을 모르는 브라우저는 앞의 것을 읽지 못한다.
  const [wasm, file] = await Promise.all([compile(relaxed).catch(() => compile(plain)), unpack(model)])
  tiny = new Tiny(await WebAssembly.instantiate(wasm), file)
  return null
}

function work(message: ToWriter) {
  switch (message.type) {
    case 'open': return open(message.model)
    case 'hints': return tiny!.learn(message.lesson)
    case 'write': return tiny!.write(message.sound.length < RATE / 10 ? new Float32Array(RATE / 10) : message.sound, message.glance)
  }
}

// 모델을 다 연 뒤에만 힌트와 소리가 온다. 그 두 작업은 동기식이다.
self.onmessage = async ({data: {id, message}}: MessageEvent<{id: number; message: ToWriter}>) => {
  try {
    tell({type: 'answer', id, value: await work(message)})
  } catch (error) {
    tell({type: 'failed', id, detail: String(error)})
  }
}
