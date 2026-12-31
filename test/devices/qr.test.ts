import {beforeAll, describe, expect, it} from 'vitest'
import {prepareZXingModule, readBarcodes} from 'zxing-wasm/reader'
import {phone, shoot, wasm} from './shoot'
import type {Gray, Shot} from './shoot'

const TEXT = 'ON1/coffee/q3Vd7mXn0aKf2TzPLr8YwA'
const PLAIN: Shot = {size: 200, turn: 0, tilt: 0, blur: 0.8, light: 0.9, noise: 4}
let screen: Gray

beforeAll(async () => {
  prepareZXingModule({overrides: {wasmBinary: wasm('zxing-wasm/reader/zxing_reader.wasm')}})
  screen = await phone(TEXT)
})

async function read({width, height, data}: Gray) {
  const rgba = new Uint8ClampedArray(width * height * 4)
  data.forEach((v, i) => rgba.set([v, v, v, 255], i * 4))
  const found = await readBarcodes({data: rgba, width, height, colorSpace: 'srgb'} as ImageData, {formats: ['QRCode'], maxNumberOfSymbols: 1})
  return found[0]?.text ?? null
}

// 화면의 일꾼(qr.worker.ts)과 같은 해독기, 같은 설정이다.
describe('찍힌 QR코드 읽기', () => {
  it.each<[string, Partial<Shot>]>([
    ['똑바로', {}],
    ['비스듬히 돌려서', {turn: 24}],
    ['거꾸로', {turn: 180}],
    ['옆으로 기울여서', {tilt: 0.35, turn: 8}],
    ['흔들려서 흐릿하게', {blur: 1.7}],
    ['멀리서 작게', {size: 120, blur: 0.8}],
    ['어두운 화면', {light: 0.22, noise: 6}],
    ['좌우가 뒤집힌 카메라', {mirror: true, turn: -12}],
    ['여러 가지가 한꺼번에', {turn: -17, tilt: -0.2, blur: 1.2, light: 0.5, noise: 8, size: 180, at: [90, -50]}],
  ])('%s', async (_, shot) => expect(await read(shoot(screen, {...PLAIN, ...shot}))).toBe(TEXT))

  it('QR코드가 없으면 아무것도 읽지 않는다', async () => {
    expect(await read(shoot({width: 1, height: 1, data: new Uint8Array([255])}, PLAIN))).toBeNull()
  })
})
