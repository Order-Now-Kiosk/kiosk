// 늦게 켜지는 가짜 카메라로, 켜는 도중에 껐다 켜는 일을 본다.
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {camera as Camera} from '../../src/devices/camera'

let camera: typeof Camera
/** 카메라가 켜지는 데 걸리는 시간. 부를 때마다 하나씩 쓴다 */
let delays: number[]
let streams: FakeStream[]

class FakeStream {
  active = true
  private readonly track = {stop: () => void (this.active = false), addEventListener() {}}
  getTracks = () => [this.track]
  getVideoTracks = () => [this.track]
}
const live = () => streams.filter(s => s.active).length

beforeEach(async () => {
  vi.useFakeTimers()
  delays = []
  streams = []
  const getUserMedia = async () => {
    await new Promise(done => setTimeout(done, delays.shift() ?? 20))
    const stream = new FakeStream()
    streams.push(stream)
    return stream
  }
  vi.stubGlobal('window', {isSecureContext: true})
  vi.stubGlobal('navigator', {mediaDevices: {getUserMedia, enumerateDevices: async () => [{kind: 'videoinput'}], addEventListener() {}}})
  vi.stubGlobal('document', {addEventListener() {}, createElement: () => ({play: () => new Promise<void>(done => setTimeout(done, 5))})})
  vi.stubGlobal('localStorage', {getItem: () => null, setItem() {}, removeItem() {}})
  vi.resetModules()
  ;({camera} = await import('../../src/devices/camera'))
  await camera.ready()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** 끝날 때까지 1/1000초씩 보면서, 한꺼번에 켜져 있던 가장 많은 수를 돌려준다 */
async function most(ms: number): Promise<number> {
  let top = 0
  for (let n = 0; n < ms; n++) {
    await vi.advanceTimersByTimeAsync(1)
    top = Math.max(top, live())
  }
  return top
}

describe('켜는 도중에 껐다 켜기', () => {
  it.each([
    ['먼저 켠 것이 늦게', [90, 70, 50, 30, 10]],
    ['차례대로', [10, 30, 50, 70, 90]],
    ['뒤섞여', [40, 5, 80, 20, 60]],
  ])('여러 번 해도 스트림은 하나이고, 다 놓으면 하나도 없다 (%s 켜질 때)', async (_, slow) => {
    delays = [...slow]
    const uses = [camera.use()]
    for (let n = 1; n < slow.length; n++) {
      await vi.advanceTimersByTimeAsync(3)
      camera.permit.allow(false)
      camera.permit.allow(true)
      uses.push(camera.use())
    }
    expect(await most(300)).toBe(1)
    const got = await Promise.all(uses)
    expect(live()).toBe(1)
    // 모두가 켜져 있는 그 스트림을 본다.
    expect(got.every(u => (u.video.srcObject as unknown as FakeStream).active)).toBe(true)
    for (const u of got) u.release()
    expect(live()).toBe(0)
  })

  it('다른 카메라로 바꾸거나 잠시 빠졌다 돌아와도 하나다', async () => {
    delays = [50, 10, 30]
    const uses = [camera.use()]
    await vi.advanceTimersByTimeAsync(3)
    camera.choose('other')
    uses.push(camera.use())
    await vi.advanceTimersByTimeAsync(3)
    camera.hide(true)
    await vi.advanceTimersByTimeAsync(1)
    camera.hide(false)
    await vi.advanceTimersByTimeAsync(1)
    uses.push(camera.use())
    expect(await most(300)).toBe(1)
    for (const u of await Promise.all(uses)) u.release()
    expect(live()).toBe(0)
  })

  it('끈 채로 끝나면 늦게 켜진 것도 바로 꺼지고, 고장으로 보지 않는다', async () => {
    const used = camera.use().catch((e: Error) => e.message)
    await vi.advanceTimersByTimeAsync(3)
    camera.permit.allow(false)
    expect(await most(100)).toBe(0)
    expect(await used).toBe('CAMERA_OFF')
    expect(camera.state.part).toBe('READY')
    camera.permit.allow(true)
    const again = camera.use()
    await vi.advanceTimersByTimeAsync(100)
    expect(live()).toBe(1)
    ;(await again).release()
    expect(live()).toBe(0)
  })
})
