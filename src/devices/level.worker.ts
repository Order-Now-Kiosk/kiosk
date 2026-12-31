// 얼굴로 글자 크기 단계를 고른다. 사진은 이 안에서만 쓰고 바로 지운다. 밖으로는 단계만 나간다.
import * as ort from 'onnxruntime-web/wasm'
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import {FACE_SIZE, findFaces} from './faces'
import type {Box} from './faces'
import {decide} from './level'
import type {Level, Look} from './level'

export type ToWorker = {type: 'load'; models: string} | {type: 'start'} | {type: 'picture'; picture: ImageBitmap}
export type FromWorker = {type: 'ready'} | {type: 'more'} | {type: 'done'; level: Level | null} | {type: 'failed'}

const CROP = 112
// 얼굴 네모보다 이만큼 넓게 자른다. 모델을 만들 때(tools/level-model.py)와 같아야 한다.
const WIDER = 1.25

// 따로 적지 않으면 여러 갈래로 돌리려다 보안 머리글이 없는 서버에서 멈춘다.
ort.env.wasm.numThreads = 1
ort.env.wasm.wasmPaths = {wasm}

const canvas = (size: number) => new OffscreenCanvas(size, size).getContext('2d', {willReadFrequently: true, alpha: false})!
const whole = canvas(FACE_SIZE)
const crop = canvas(CROP)
crop.imageSmoothingQuality = whole.imageSmoothingQuality = 'high'

let faceModel: ort.InferenceSession
let levelModel: ort.InferenceSession
let looks: Look[] = []

/** 그림판의 점을 모델이 먹는 순서(파랑, 초록, 빨강을 따로)로 늘어놓는다. */
function pixels(pen: OffscreenCanvasRenderingContext2D, size: number) {
  const {data} = pen.getImageData(0, 0, size, size)
  const n = size * size
  const out = new Float32Array(3 * n)
  for (let i = 0; i < n; i++) {
    out[i] = data[i * 4 + 2]!
    out[n + i] = data[i * 4 + 1]!
    out[2 * n + i] = data[i * 4]!
  }
  pen.clearRect(0, 0, size, size)
  return new ort.Tensor('float32', out, [1, 3, size, size])
}

async function faces(picture: ImageBitmap): Promise<Box[]> {
  const scale = FACE_SIZE / Math.max(picture.width, picture.height)
  whole.drawImage(picture, 0, 0, picture.width * scale, picture.height * scale)
  const found = findFaces(await faceModel.run({input: pixels(whole, FACE_SIZE)}))
  return found.map(b => ({x: b.x / scale, y: b.y / scale, w: b.w / scale, h: b.h / scale, score: b.score}))
}

async function shares(picture: ImageBitmap, {x, y, w, h}: Box): Promise<number[]> {
  const side = Math.max(w, h) * WIDER
  crop.drawImage(picture, x + w / 2 - side / 2, y + h / 2 - side / 2, side, side, 0, 0, CROP, CROP)
  const out = await levelModel.run({face: pixels(crop, CROP)})
  return [...(out.level!.data as Float32Array)]
}

const tell = (message: FromWorker) => self.postMessage(message)

async function load(models: string) {
  const open = (name: string) => ort.InferenceSession.create(`${models}${name}.onnx`)
  ;[faceModel, levelModel] = await Promise.all([open('face'), open('level')])
  tell({type: 'ready'})
}

async function see(picture: ImageBitmap) {
  const found = await faces(picture)
  looks.push({faces: found.length, shares: found.length === 1 ? await shares(picture, found[0]!) : null})
  picture.close()
  const level = decide(looks)
  if (level === 'MORE') return tell({type: 'more'})
  looks = []
  tell({type: 'done', level})
}

self.onmessage = ({data}: MessageEvent<ToWorker>) => {
  if (data.type === 'start') return void (looks = [])
  const work = data.type === 'load' ? load(data.models) : see(data.picture)
  work.catch(() => {
    looks = []
    tell({type: 'failed'})
  })
}
