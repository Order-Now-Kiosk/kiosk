// 받아쓰기. Cohere Transcribe 2.0 을 이 기기 안에서 돌린다. 목소리는 밖으로 나가지 않는다.
// 안드로이드 앱에서는 모델만 기기 프로그램이 돌리고(웹뷰 안보다 열 배쯤 빠르다), 앞뒤 손질은 여기서 똑같이 한다.
import {AutoFeatureExtractor, AutoTokenizer, CohereAsrV2ForConditionalGeneration, env, Tensor} from '@huggingface/transformers'
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import {RATE} from './cut'
import {score, write as writeDown} from './decode'
import type {Decoder} from './decode'
import {grow, likely} from './hints'
import type {Branch} from './hints'
import {choose, Near, swap} from './near'
import type {Guess, Word} from './near'

export interface ModelFiles {id: string; revision: string}
export type Engine = {device: 'webgpu'; dtype: 'q4f16' | 'q4'} | {device: 'wasm'; dtype: 'q4'} | {device: 'native'}
/** 메뉴판에서 뽑은 말. words 는 점수를 더 줄 말, near 는 잘못 적었을 때 되찾을 말 */
export interface Lesson {words: string[]; boost: number; near: {words: Word[]; known: string[]}}
export type ToWriter =
  | {type: 'load'; files: ModelFiles; engine: Engine}
  | {type: 'hints'; lesson: Lesson}
  /** glance 는 말하는 동안 얼른 적어 보는 것. 다시 견주지 않고, 더 급한 것이 오면 그만둔다 */
  | {type: 'write'; sound: Float32Array; glance: boolean}
  | {type: 'read'; tokens: number[]}
export interface Answers {
  load: null
  /** 낱말마다 글자 조각의 번호 */
  hints: number[][]
  /** 직접 돌렸으면 글, 기기 프로그램이 돌릴 것이면 소리의 모양 */
  write: string | {frames: number; features: Float32Array; prompt: number[]}
  /** 적은 글과, 소리가 비슷해서 다시 견줘 볼 것. tries 는 그렇게 적었을 때의 조각들 */
  read: {text: string; guesses: Guess[]; tries: number[][]}
}
export type FromWriter =
  | {type: 'progress'; loaded: number}
  | {type: 'answer'; id: number; value: Answers[keyof Answers]}
  | {type: 'failed'; id: number; detail: string}

/** 말한 그대로(verbatim), 우리말로(ko). 짧은 말은 언어를 잘못 짚기 쉬워서 정해 넣는다 */
const PROMPT = ['▁', '<|startofcontext|>', '<|startoftranscript|>', '<|pnc|>', '<|verbatim|>', '<|ko|>']

env.allowLocalModels = false
env.useWasmCache = false
env.backends.onnx.wasm!.wasmPaths = {wasm}
env.backends.onnx.wasm!.numThreads = 1

let listen: Awaited<ReturnType<typeof AutoFeatureExtractor.from_pretrained>>
let letters: Awaited<ReturnType<typeof AutoTokenizer.from_pretrained>>
interface Session {
  run(feeds: Record<string, unknown>, only?: string[]): Promise<Record<string, Piece>>
  inputMetadata: Array<{name: string; type: 'float32' | 'float16' | 'int64'; shape: Array<number | string>}>
}
/** 모델이 쓰는 숫자 묶음. 그래픽 장치에 있는 것은 다 쓰면 놓아줘야 한다 */
interface Piece {
  location: string
  dispose(): void
}
type Past = Record<string, Piece>
let model: {encoder: Session; decoder: Session; empty: Past} | null = null
let hints: {root: Branch; boost: number} | null = null
let near: Near | null = null
/** 얼른 적어 보는 동안 더 급한 것이 왔다 */
let urgent = false

const piece = (type: Session['inputMetadata'][number]['type'], data: unknown, dims: number[]) => (new Tensor(type, data as number[], dims) as unknown as {ort_tensor: Piece}).ort_tensor
/** 마지막 조각 다음에 올 것의 점수. 반쪽 정밀도(float16)로 주는 모델도 있다 */
function last(logits: Piece): Float32Array {
  const {data, dims} = new Tensor(logits as never).to('float32')
  return (data as Float32Array).slice(-dims.at(-1)!)
}
const drop = (p: Piece | undefined) => p?.location === 'gpu-buffer' && p.dispose()

/** 그 소리(encoder 의 답)를 듣고 적는 모델. 소리 쪽 셈은 처음 것을 끝까지 쓴다 */
function decoder(sound: Piece): Decoder<Past> {
  const {decoder, empty} = model!
  return {
    async run(past, ids) {
      const out = await decoder.run({...(past ?? empty), input_ids: piece('int64', ids, [1, ids.length]), encoder_hidden_states: sound}), next: Past = {}
      for (const name of Object.keys(empty)) {
        const fresh = out[name.replace('past_key_values', 'present')]!, kept = past && name.includes('.encoder.')
        next[name] = kept ? past[name]! : fresh
        drop(kept ? fresh : past?.[name])
      }
      return {past: next, scores: last(out.logits!)}
    },
    free: past => Object.values(past).forEach(drop),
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
  if (engine.device === 'native') return null
  const {sessions} = (await CohereAsrV2ForConditionalGeneration.from_pretrained(id, {...options, device: engine.device, dtype: engine.dtype})) as unknown as {sessions: {model: Session; decoder_model_merged: Session}}
  // 처음에는 앞에서 셈한 것이 없다. 길이를 0 으로 채운다.
  const empty: Past = {}
  for (const {name, type, shape} of sessions.decoder_model_merged.inputMetadata) if (name.startsWith('past_key_values.')) {
    const half = typeof Float16Array === 'undefined' ? Uint16Array : Float16Array
    empty[name] = piece(type, new (type === 'float16' ? half : Float32Array)(0), shape.map(n => (typeof n === 'number' ? n : 0)))
  }
  model = {encoder: sessions.model, decoder: sessions.decoder_model_merged, empty}
  return null
}

const split = (text: string) => letters.encode(text, {add_special_tokens: false})

function read(tokens: number[]): Answers['read'] {
  const text = letters.decode(tokens, {skip_special_tokens: true}).trim().normalize('NFC'), guesses = near?.guesses(text) ?? []
  return {text, guesses, tries: guesses.map(g => split(swap(text, [g])))}
}

async function write(sound: Float32Array, glance: boolean): Promise<Answers['write']> {
  const {input_features, attention_mask} = await listen(sound)
  const frames = Number((attention_mask.sum() as Tensor).item()), features = (input_features.slice(null, [0, frames]) as Tensor).data as Float32Array
  const prompt = letters.convert_tokens_to_ids(PROMPT) as number[]
  if (!model) return {frames, features, prompt}
  const heard = (await model.encoder.run({input_features: piece('float32', features, [1, frames, features.length / frames])}, ['last_hidden_state'])).last_hidden_state!
  const turn = decoder(heard), written = await writeDown(turn, prompt, ids => (hints ? likely(hints.root, ids) : []), hints?.boost ?? 0, () => glance && urgent)
  // 적다 만 글은 앞서 보인 것보다 짧다. 보이지 않는다.
  if (glance && urgent) {
    drop(heard)
    return ''
  }
  const {text, guesses, tries} = read(written.tokens), scores: Array<number | null> = []
  if (!glance) for (const [i, g] of guesses.entries()) scores.push(await score(turn, prompt, written, tries[i]!, g.least))
  drop(heard)
  return choose(text, guesses, scores)
}

function learn({words, boost, near: {words: names, known}}: Lesson): number[][] {
  const phrases = [...new Set(words.flatMap(w => [w, ` ${w}`]))].map(split)
  hints = {root: grow(phrases), boost}
  near = new Near(names, known)
  return phrases
}

const tell = (message: FromWriter) => self.postMessage(message)

let turn: Promise<unknown> = Promise.resolve()
self.onmessage = ({data: {id, message}}: MessageEvent<{id: number; message: ToWriter}>) => {
  if (message.type === 'write') urgent = !message.glance
  turn = turn
    .then((): Answers[keyof Answers] | Promise<Answers[keyof Answers]> => {
      switch (message.type) {
        case 'load': return load(message)
        case 'hints': return learn(message.lesson)
        case 'write': return write(message.sound.length < RATE / 10 ? new Float32Array(RATE / 10) : message.sound, message.glance)
        case 'read': return read(message.tokens)
      }
    })
    .then(value => tell({type: 'answer', id, value}), error => tell({type: 'failed', id, detail: String(error)}))
}
