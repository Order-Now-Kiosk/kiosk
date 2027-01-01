// 받아쓰기. Cohere Transcribe 2.0 을 이 기기 안에서 돌린다. 목소리는 밖으로 나가지 않는다.
// 안드로이드 앱에서는 모델만 기기 프로그램이 돌리고(웹뷰 안보다 열 배쯤 빠르다), 앞뒤 손질은 여기서 똑같이 한다.
import {AutoFeatureExtractor, AutoTokenizer, CohereAsrV2ForConditionalGeneration, env, LogitsProcessor, LogitsProcessorList, Tensor} from '@huggingface/transformers'
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import {grow, likely} from './hints'
import type {Branch} from './hints'
import {RATE} from './cut'

export interface ModelFiles {id: string; revision: string}
export type Engine = {device: 'webgpu'; dtype: 'q4f16' | 'q4'} | {device: 'wasm'; dtype: 'q4'} | {device: 'native'}
export type ToWriter =
  | {type: 'load'; files: ModelFiles; engine: Engine}
  | {type: 'hints'; words: string[]; boost: number}
  | {type: 'write'; sound: Float32Array}
  | {type: 'read'; tokens: number[]}
export interface Answers {
  load: null
  /** 낱말마다 글자 조각의 번호 */
  hints: number[][]
  /** 직접 돌렸으면 글, 기기 프로그램이 돌릴 것이면 소리의 모양 */
  write: string | {frames: number; features: Float32Array; prompt: number[]}
  read: string
}
export type FromWriter =
  | {type: 'progress'; loaded: number}
  | {type: 'answer'; id: number; value: Answers[keyof Answers]}
  | {type: 'failed'; id: number; detail: string}

/** 말한 그대로(verbatim), 우리말로(ko). 짧은 말은 언어를 잘못 짚기 쉬워서 정해 넣는다 */
const PROMPT = ['▁', '<|startofcontext|>', '<|startoftranscript|>', '<|pnc|>', '<|verbatim|>', '<|ko|>']
const MOST_TOKENS = 160

env.allowLocalModels = false
env.useWasmCache = false
env.backends.onnx.wasm!.wasmPaths = {wasm}
env.backends.onnx.wasm!.numThreads = 1

let listen: Awaited<ReturnType<typeof AutoFeatureExtractor.from_pretrained>>
let letters: Awaited<ReturnType<typeof AutoTokenizer.from_pretrained>>
let model: Awaited<ReturnType<typeof CohereAsrV2ForConditionalGeneration.from_pretrained>> | null = null
let hints: {root: Branch; boost: number} | null = null

class Hints extends LogitsProcessor {
  _call(ids: bigint[][], logits: Tensor) {
    const scores = logits.data as Float32Array
    if (hints) for (const id of likely(hints.root, ids[0]!.slice(PROMPT.length).map(Number))) scores[id]! += hints.boost
    return logits
  }
}

async function load({files: {id, revision}, engine}: Extract<ToWriter, {type: 'load'}>): Promise<null> {
  const got = new Map<string, number>()
  const progress_callback = (p: {status: string; file?: string; loaded?: number}) => {
    if (p.status !== 'progress') return
    got.set(p.file!, p.loaded!)
    tell({type: 'progress', loaded: [...got.values()].reduce((a, b) => a + b, 0)})
  }
  const options = {revision, progress_callback}
  ;[listen, letters] = await Promise.all([AutoFeatureExtractor.from_pretrained(id, options), AutoTokenizer.from_pretrained(id, options)])
  if (engine.device !== 'native') model = await CohereAsrV2ForConditionalGeneration.from_pretrained(id, {...options, device: engine.device, dtype: engine.dtype})
  return null
}

const read = (tokens: number[]) => letters.decode(tokens, {skip_special_tokens: true}).trim()

async function write(sound: Float32Array): Promise<Answers['write']> {
  const {input_features, attention_mask} = await listen(sound)
  const frames = Number((attention_mask.sum() as Tensor).item()), whole = input_features.slice(null, [0, frames]) as Tensor
  const prompt = letters.convert_tokens_to_ids(PROMPT) as number[]
  if (!model) return {frames, features: whole.data as Float32Array, prompt}
  const processors = new LogitsProcessorList()
  processors.push(new Hints())
  const out = (await model.generate({
    input_features: whole, decoder_input_ids: new Tensor('int64', prompt, [1, prompt.length]), max_new_tokens: MOST_TOKENS, logits_processor: processors,
  } as never)) as Tensor
  return read((out.tolist() as bigint[][])[0]!.map(Number))
}

function learn(words: string[], boost: number): number[][] {
  const phrases = [...new Set(words.flatMap(w => [w, ` ${w}`]))].map(w => letters.encode(w, {add_special_tokens: false}))
  hints = {root: grow(phrases), boost}
  return phrases
}

const tell = (message: FromWriter) => self.postMessage(message)

let turn: Promise<unknown> = Promise.resolve()
self.onmessage = ({data: {id, message}}: MessageEvent<{id: number; message: ToWriter}>) => {
  turn = turn
    .then((): Answers[keyof Answers] | Promise<Answers[keyof Answers]> => {
      switch (message.type) {
        case 'load': return load(message)
        case 'hints': return learn(message.words, message.boost)
        case 'write': return write(message.sound.length < RATE / 10 ? new Float32Array(RATE / 10) : message.sound)
        case 'read': return read(message.tokens)
      }
    })
    .then(value => tell({type: 'answer', id, value}), error => tell({type: 'failed', id, detail: String(error)}))
}
