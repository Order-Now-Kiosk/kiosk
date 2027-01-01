// 마이크 소리에서 사람 말만 골라 한마디씩 자른다. 소리는 이 안에서만 쓰고, 자른 한마디만 받아쓰기로 간다.
import * as ort from 'onnxruntime-web/wasm'
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import {Cutter, FRAME, RATE} from './cut'
import type {Cut} from './cut'

export type ToEar = {type: 'start'; model: string; silenceMs: number; maxMs: number} | {type: 'sound'; sound: Float32Array} | {type: 'drop'}
export type FromEar = Cut | {type: 'ready'} | {type: 'failed'; detail: string}

/** 모델은 앞 조각의 끝을 조금 붙여 줘야 제대로 듣는다 */
const BEFORE = 64

ort.env.wasm.numThreads = 1
ort.env.wasm.wasmPaths = {wasm}

const tell = (message: FromEar) => self.postMessage(message, {transfer: message.type === 'said' ? [message.sound.buffer] : []})
const sr = new ort.Tensor('int64', BigInt64Array.of(BigInt(RATE)), [])
let model: ort.InferenceSession | null = null
let cutter = new Cutter(800, 15_000)
let state = new Float32Array(2 * 128)
const input = new Float32Array(BEFORE + FRAME)

function forget() {
  // 말하는 도중에 버렸으면 화면도 ‘듣고 있어요’로 돌아가야 한다.
  if (cutter.talking) tell({type: 'noise'})
  cutter.reset()
  state = new Float32Array(2 * 128)
  input.fill(0)
}

async function share(sound: Float32Array): Promise<number> {
  input.copyWithin(0, FRAME)
  input.set(sound, BEFORE)
  const out = await model!.run({input: new ort.Tensor('float32', input, [1, input.length]), state: new ort.Tensor('float32', state, [2, 1, 128]), sr})
  state = out.stateN!.data as Float32Array<ArrayBuffer>
  return (out.output!.data as Float32Array)[0]!
}

async function take(message: ToEar) {
  if (message.type === 'drop') return forget()
  if (message.type === 'start') {
    model ??= await ort.InferenceSession.create(message.model)
    cutter = new Cutter(message.silenceMs, message.maxMs)
    forget()
    return tell({type: 'ready'})
  }
  const cut = model && cutter.add(message.sound, await share(message.sound))
  if (cut) tell(cut)
}

let turn: Promise<unknown> = Promise.resolve()
self.onmessage = ({data}: MessageEvent<ToEar>) => {
  turn = turn.then(() => take(data)).catch(error => tell({type: 'failed', detail: String(error)}))
}
