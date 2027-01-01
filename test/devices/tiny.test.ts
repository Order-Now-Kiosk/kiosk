import {readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {describe, expect, it} from 'vitest'
import coffee from '../../contracts/seed/coffee.json'
import {hintWords, nearWords} from '../../src/bridge/words'
import {Tiny} from '../../src/devices/tiny'

const model = gunzipSync(readFileSync('public/models/ko.tiny'))
const sound = Float32Array.from(new Int16Array(new Uint8Array(readFileSync('public/models/hear-test.wav')).buffer, 44), n => n / 32768)

// 키오스크에 들어 있는 모델과 셈 파일을 그대로 돌린다.
describe.each(['tiny', 'tiny-relaxed'])('받아쓰기(%s.wasm)', name => {
  const open = async () => new Tiny((await WebAssembly.instantiate(readFileSync(`src/devices/${name}.wasm`))).instance, model)

  it('시험 녹음을 글로 적는다. 조용하면 아무것도 적지 않는다', async () => {
    const tiny = await open()
    tiny.learn({...hintWords(coffee), near: nearWords(coffee)})
    expect(tiny.write(sound)).toMatch(/^에어로스미스는 투어 콘서트/)
    expect(tiny.write(new Float32Array(16_000))).toBe('')
    expect(tiny.write(sound, true)).toMatch(/^에어로스미스는 투어 콘서트/)
  })
  it('모델 파일이 아니면 켜지지 않는다', async () => {
    const {instance} = await WebAssembly.instantiate(readFileSync(`src/devices/${name}.wasm`))
    expect(() => new Tiny(instance, model.subarray(0, 1000))).toThrow()
  })
})
