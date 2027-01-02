import {afterEach, describe, expect, it, vi} from 'vitest'
import type {FromEar} from '../../src/devices/ear.worker'
import {listener} from '../../src/devices/listen'

const writer = vi.hoisted(() => ({usable: true, lessonId: 1, watch: vi.fn(), write: vi.fn<(audio: Float32Array) => Promise<string>>()}))
vi.mock('../../src/devices/writer', () => ({writer}))
vi.mock('../../src/devices/speaker', () => ({speaker: {speaking: () => false}}))

async function listen() {
  writer.lessonId = 1
  writer.write.mockReset().mockResolvedValueOnce('라떼').mockResolvedValue('유자차')
  const track = {addEventListener() {}, stop() {}}
  vi.stubGlobal('navigator', {mediaDevices: {getUserMedia: async () => ({getTracks: () => [track], getAudioTracks: () => [track]})}})
  vi.stubGlobal('location', new URL('https://kiosk.test/'))
  vi.stubGlobal('AudioContext', class {
    audioWorklet = {addModule: async () => {}}
    createMediaStreamSource() { return {connect() {}} }
    async resume() {}
    async close() {}
  })
  vi.stubGlobal('AudioWorkletNode', class { port = {} })
  let send!: (data: FromEar) => void
  vi.stubGlobal('Worker', class {
    onmessage!: (event: {data: FromEar}) => void
    postMessage() { send = data => this.onmessage({data}) }
  })
  const ear = {heard: vi.fn(), partial: vi.fn(), hearing: vi.fn(), failed: vi.fn()}
  const mic = listener(ear)
  mic.start(800, 15000)
  await settle()
  expect(ear.failed).not.toHaveBeenCalled()
  const sound = new Float32Array(16000)
  send({type: 'began'})
  send({type: 'part', sound, rest: true})
  return {ear, mic, finish: () => send({type: 'said', sound})}
}
const settle = () => new Promise<void>(resolve => setImmediate(resolve))

afterEach(() => { vi.unstubAllGlobals() })

describe('멈춘 사이 미리 받아쓴 글', () => {
  it('같은 메뉴판은 다시 적지 않는다', async () => {
    const {ear, mic, finish} = await listen()
    await settle()
    finish()
    await settle()
    expect(writer.write).toHaveBeenCalledTimes(1)
    expect(ear.heard).toHaveBeenCalledWith('라떼', expect.any(Number))
    mic.stop()
  })
  it.each([true, false])('판이 바뀌면 같은 소리를 새 메뉴로 한 번만 적는다 (이전 답 도착 %s)', async done => {
    const {ear, mic, finish} = await listen()
    if (done) await settle()
    writer.lessonId++
    finish()
    await settle()
    expect(writer.write).toHaveBeenCalledTimes(2)
    expect(ear.heard).toHaveBeenCalledTimes(1)
    expect(ear.heard).toHaveBeenCalledWith('유자차', expect.any(Number))
    mic.stop()
  })
  it('최종 글을 기다리는 중 판이 바뀌어도 새 판으로 듣는다', async () => {
    const {ear, mic, finish} = await listen()
    finish()
    writer.lessonId++
    await settle()
    expect(ear.partial).not.toHaveBeenCalled()
    expect(ear.heard).toHaveBeenCalledWith('유자차', expect.any(Number))
    mic.stop()
  })
  it('그만 듣고 난 뒤에는 메뉴가 바뀌어도 다시 듣지 않는다', async () => {
    const {ear, mic, finish} = await listen()
    finish()
    mic.stop()
    writer.lessonId++
    await settle()
    expect(writer.write).toHaveBeenCalledTimes(1)
    expect(ear.heard).not.toHaveBeenCalled()
  })
})
