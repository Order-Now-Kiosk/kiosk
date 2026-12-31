// QR코드를 휴대폰 화면에 띄워 카메라로 찍은 것 같은 그림을 만든다.
import {readFileSync, writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {prepareZXingModule, writeBarcode} from 'zxing-wasm/writer'

const file = (name: string) => readFileSync(createRequire(import.meta.url).resolve(name))
export const wasm = (name: string) => {
  const {buffer, byteOffset, byteLength} = file(name)
  return buffer.slice(byteOffset, byteOffset + byteLength) as ArrayBuffer
}
prepareZXingModule({overrides: {wasmBinary: wasm('zxing-wasm/writer/zxing_writer.wasm')}})

export interface Shot {
  /** 화면에서 QR코드의 폭(점), 돌아간 각도, 앞뒤로 기운 정도 */
  size: number
  turn: number
  tilt: number
  /** 흐림(점), 밝기 몫, 잡티 */
  blur: number
  light: number
  noise: number
  mirror?: boolean
  at?: [number, number]
}
export interface Gray {width: number; height: number; data: Uint8Array}

/** 휴대폰 화면: 흰 바탕에 QR코드, 둘레 네 칸 */
export async function phone(text: string): Promise<Gray> {
  const {symbol} = await writeBarcode(text, {format: 'QRCode', ecLevel: 'M', scale: 1, addQuietZones: false} as never)
  const cells = symbol!.width, side = cells + 8, data = new Uint8Array(side * side).fill(255)
  for (let y = 0; y < cells; y++) for (let x = 0; x < cells; x++) data[(y + 4) * side + x + 4] = symbol!.data[y * cells + x]! ? 255 : 0
  return {width: side, height: side, data}
}

export function shoot(screen: Gray, {size, turn, tilt, blur, light, noise, mirror = false, at = [0, 0]}: Shot, width = 640, height = 480): Gray {
  const out = new Float32Array(width * height)
  const [c, s] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)]
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let sum = 0
    // 한 점을 넷으로 나눠 봐서 가장자리가 부드럽다
    for (const [ox, oy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]] as const) {
      const px = (mirror ? width - x - ox : x + ox) - width / 2 - at[0], py = y + oy - height / 2 - at[1]
      const depth = 1 - (tilt * px) / size
      const u = ((c * px + s * py) / depth / size + 0.5) * screen.width, v = ((-s * px + c * py) / depth / size + 0.5) * screen.height
      const inside = u >= 0 && v >= 0 && u < screen.width && v < screen.height
      sum += inside ? screen.data[Math.floor(v) * screen.width + Math.floor(u)]! : 90 + 40 * Math.sin(x / 40) * Math.cos(y / 55)
    }
    out[y * width + x] = sum / 4
  }
  const soft = smear(smear(out, width, height, blur, 1), width, height, blur, width)
  let seed = 7
  const chance = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5
  const data = Uint8Array.from(soft, v => Math.max(0, Math.min(255, v * light + 16 + noise * (chance() + chance() + chance()))))
  return {width, height, data}
}

function smear(from: Float32Array, width: number, height: number, sigma: number, step: number) {
  if (!sigma) return from
  const reach = Math.ceil(sigma * 2.5)
  const weights = Array.from({length: reach * 2 + 1}, (_, i) => Math.exp(-((i - reach) ** 2) / (2 * sigma * sigma)))
  const total = weights.reduce((a, b) => a + b)
  return from.map((_, i) => {
    const [x, y] = [i % width, Math.floor(i / width)]
    let sum = 0
    for (let k = -reach; k <= reach; k++) {
      const at = step === 1 ? y * width + Math.min(width - 1, Math.max(0, x + k)) : Math.min(height - 1, Math.max(0, y + k)) * width + x
      sum += from[at]! * weights[k + reach]!
    }
    return sum / total
  })
}

/** 크롬의 가짜 카메라가 읽는 동영상 */
export function saveVideo(path: string, frames: Gray[], fps = 10) {
  const {width, height} = frames[0]!
  const color = Buffer.alloc((width * height) / 2, 128)
  writeFileSync(path, Buffer.concat([
    Buffer.from(`YUV4MPEG2 W${width} H${height} F${fps}:1 Ip A1:1 C420jpeg\n`),
    ...frames.flatMap(f => [Buffer.from('FRAME\n'), Buffer.from(f.data), color]),
  ]))
}
