// 진짜 크롬에서 가짜 카메라로 getUserMedia 부터 qr.scanned 까지 본다. 크롬이 없는 곳에서는 건너뛴다.
import {mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {chromium} from 'playwright-core'
import type {Browser, Page} from 'playwright-core'
import {createServer} from 'vite'
import type {ViteDevServer} from 'vite'
import {afterAll, beforeAll, describe, expect, it} from 'vitest'
import type {BridgeEvent, Hello} from '../../src/bridge/types'
import type * as Devices from '../../src/devices/index'
import type {Bridge} from '../../src/bridge/types'
import {phone, saveVideo, shoot} from './shoot'

interface Probe {bridge: Bridge; events: BridgeEvent[]; hellos: Array<Hello | null>; cameraUse: typeof Devices.cameraUse; levelAdvisor: typeof Devices.levelAdvisor}
declare const device: Probe

const TEXT = 'ON1/coffee/q3Vd7mXn0aKf2TzPLr8YwA'
const FAKE = '--use-fake-device-for-media-stream'
const ALLOW = '--use-fake-ui-for-media-stream'
const chrome = await chromium.launch({channel: 'chrome'}).then(b => b.close().then(() => true), () => false)

let server: ViteDevServer
let folder: string
let browser: Browser | undefined

/** 사이트의 저장을 막아 둔 브라우저처럼, 부르기만 해도 던진다 */
const block = () => void Object.defineProperty(window, 'localStorage', {
  get() {
    throw new DOMException('막힘', 'SecurityError')
  },
})

/** 켜진 뒤 한참 있다가 잡히는 카메라. 꽂았다는 신호는 오지 않는다 */
const late = () => {
  const list = navigator.mediaDevices.enumerateDevices.bind(navigator.mediaDevices)
  navigator.mediaDevices.enumerateDevices = async () => ('fixed' in window ? list() : [])
}
/** 목록에는 있는데 켤 때마다 까닭 모를 오류가 난다 */
const broken = () => {
  const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
  navigator.mediaDevices.getUserMedia = async want => {
    if ('fixed' in window) return real(want)
    throw new DOMException('켜지 못함', 'UnknownError')
  }
}

async function open(...args: string[]): Promise<{page: Page; outside: string[]}> {
  return visit('', args)
}
async function visit(query: string, args: string[]) {
  await browser?.close()
  browser = await chromium.launch({channel: 'chrome', args})
  const page = await browser.newPage({viewport: {width: 1400, height: 900}})
  const home = `http://127.0.0.1:${server.config.server.port}`
  const outside: string[] = []
  page.on('request', r => /^(https?|wss?):/.test(r.url()) && !r.url().startsWith(home) && outside.push(r.url()))
  if (query === '?blocked') await page.addInitScript(block)
  if (query === '?late') await page.addInitScript(late)
  if (query === '?broken') await page.addInitScript(broken)
  await page.addInitScript(() => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    const streams: MediaStream[] = []
    navigator.mediaDevices.getUserMedia = async want => {
      const stream = await real(want)
      streams.push(stream)
      return stream
    }
    Object.defineProperty(window, 'streams', {value: streams})
  })
  await page.goto(`${home}/test/devices/page/index.html${query}`)
  await page.waitForFunction(() => device.hellos.at(-1))
  return {page, outside}
}
const hello = (page: Page) => page.evaluate(() => device.hellos.at(-1))
const live = (page: Page) => page.evaluate(() => (window as unknown as {streams: MediaStream[]}).streams.filter(s => s.active).length)

describe.skipIf(!chrome)('카메라', () => {
  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), 'ordernow-camera-'))
    const [qr, blank] = [await phone(TEXT), {width: 1, height: 1, data: new Uint8Array([200])}]
    // 손에 든 휴대폰처럼 조금씩 움직인다. 앞의 1초는 빈 화면이다.
    saveVideo(join(folder, 'qr.y4m'), Array.from({length: 30}, (_, i) => i < 10
      ? shoot(blank, {size: 200, turn: 0, tilt: 0, blur: 1, light: 0.6, noise: 5})
      : shoot(qr, {size: 170 + i, turn: i - 20, tilt: 0.15, blur: 1.1, light: 0.7, noise: 6, at: [i * 3 - 60, 20 - i]})))
    server = await createServer({
      server: {host: '127.0.0.1', port: 5291},
      logLevel: 'error',
      // 일꾼이 쓰는 것을 미리 묶어 둔다. 도중에 묶으면 페이지가 새로 열린다.
      optimizeDeps: {include: ['onnxruntime-web/wasm', 'zxing-wasm/reader']},
    })
    await server.listen()
  }, 60_000)
  afterAll(async () => {
    await browser?.close()
    await server?.close()
    rmSync(folder, {recursive: true, force: true})
  })

  it('켜면 휴대폰의 QR코드를 한 번 읽고, 끄면 카메라도 꺼진다', async () => {
    const {page, outside} = await open(FAKE, ALLOW, `--use-file-for-fake-video-capture=${join(folder, 'qr.y4m')}`)
    expect(await hello(page)).toMatchObject({qr: 'READY', nfc: 'NONE'})
    expect(await live(page)).toBe(0)
    await page.evaluate(() => {
      const reads: Array<{text: string; at: number}> = []
      Object.assign(window, {reads})
      device.bridge.onEvent(e => e.type === 'qr.scanned' && reads.push({text: e.payload.text, at: Date.now()}))
    })
    await page.evaluate(() => device.bridge.send('qr.set', {on: true}))
    await page.waitForFunction(() => device.events.some(e => e.type === 'qr.scanned'), null, {timeout: 15_000})
    expect(await live(page)).toBe(1)
    // 동영상이 세 번 넘게 돌아도 다시 알리지 않는다. 컴퓨터가 바빠 3초 넘게 못 읽었으면 다시 알리는 것이 맞으므로 사이를 잰다.
    await page.waitForTimeout(7000)
    const reads = await page.evaluate(() => (window as unknown as {reads: Array<{text: string; at: number}>}).reads)
    expect(new Set(reads.map(r => r.text))).toEqual(new Set([TEXT]))
    for (const [i, r] of reads.entries()) if (i) expect(r.at - reads[i - 1]!.at).toBeGreaterThanOrEqual(3000)
    await page.evaluate(() => device.bridge.send('qr.set', {on: false}))
    await page.waitForFunction(() => (window as unknown as {streams: MediaStream[]}).streams.every(s => !s.active))
    expect(outside).toEqual([])
  }, 40_000)

  it('모의 기기를 쓰지 않아도 QR코드는 읽고, 카드는 받지 않고, 조작판이 없다', async () => {
    const {page} = await visit('?real', [FAKE, ALLOW, `--use-file-for-fake-video-capture=${join(folder, 'qr.y4m')}`])
    expect(await hello(page)).toMatchObject({mock: false, terminal: {status: 'NONE'}, printer: 'NONE', qr: 'READY', nfc: 'NONE'})
    expect(await page.locator('#root').innerHTML()).toBe('')
    expect(await page.evaluate(() => device.bridge.send('terminal.request', {attemptId: 'att_1', orderId: 'ord_1', amountWon: 4000, timeoutSec: 120}).catch(e => e.code))).toBe('NOT_READY')
    await page.evaluate(() => device.bridge.send('qr.set', {on: true}))
    await page.waitForFunction(() => device.events.some(e => e.type === 'qr.scanned'), null, {timeout: 15_000})
  }, 40_000)

  it.each(['늦게 잡힌 카메라', '까닭 모를 오류'])('%s도 신호 없이 스스로 다시 찾아 읽는다', async why => {
    const {page} = await visit(why === '늦게 잡힌 카메라' ? '?late' : '?broken', [FAKE, ALLOW, `--use-file-for-fake-video-capture=${join(folder, 'qr.y4m')}`])
    await page.evaluate(() => device.bridge.send('qr.set', {on: true})).catch(() => {})
    await expect.poll(async () => (await hello(page))?.qr).toBe(why === '늦게 잡힌 카메라' ? 'NONE' : 'ERROR')
    await page.evaluate(() => Object.assign(window, {fixed: true}))
    await expect.poll(async () => (await hello(page))?.qr, {timeout: 15_000}).toBe('READY')
    await page.evaluate(() => device.bridge.send('qr.set', {on: true}))
    await page.waitForFunction(() => device.events.some(e => e.type === 'qr.scanned'), null, {timeout: 15_000})
  }, 40_000)

  it('localStorage 가 막힌 브라우저에서도 QR코드를 읽고, 고른 카메라는 껐다 켤 때까지만 기억한다', async () => {
    const {page} = await visit('?blocked', [`${FAKE}=device-count=2`, ALLOW])
    expect(await page.evaluate(() => device.bridge.send('qr.set', {on: true}))).toEqual({ok: true})
    const using = () => page.evaluate(() => (window as unknown as {streams: MediaStream[]}).streams.filter(s => s.active).map(s => s.getVideoTracks()[0]!.getSettings().deviceId))
    await expect.poll(using).toHaveLength(1)
    const before = await using(), choice = page.getByLabel('쓸 카메라')
    const other = await choice.locator('option').evaluateAll((all, now) => all.map(o => (o as HTMLOptionElement).value).find(v => v && !now.includes(v))!, before)
    await choice.selectOption(other)
    await expect.poll(using).toEqual([other])
    expect(await choice.inputValue()).toBe(other)
  }, 40_000)

  it('localStorage 가 막힌 브라우저에서도 화면이 켜진다', async () => {
    await browser?.close()
    browser = await chromium.launch({channel: 'chrome'})
    const page = await browser.newPage(), home = `http://127.0.0.1:${server.config.server.port}`, errors: string[] = []
    page.on('pageerror', e => errors.push(e.message))
    await page.addInitScript(block)
    // 안내 파일이 없는 서버. 처음 켠 기기는 등록부터 한다.
    await page.route(`${home}/none/**`, route => route.fulfill({status: 404}))
    await page.goto(`${home}/?api=${home}/none`)
    await page.getByText('매장에 등록해 주세요').waitFor({timeout: 15_000})
    expect(errors).toEqual([])
  }, 40_000)

  it('카메라를 함께 쓰고, ‘카메라 안 쓰기’를 누르면 바로 꺼진다', async () => {
    const {page, outside} = await open(FAKE, ALLOW)
    await page.evaluate(() => device.bridge.send('qr.set', {on: true}))
    expect(await page.evaluate(() => device.levelAdvisor.available())).toBe(true)
    // 가짜 카메라에는 얼굴이 없다.
    expect(await page.evaluate(() => device.levelAdvisor.recommend(new AbortController().signal))).toBeNull()
    expect(await page.evaluate(() => (window as unknown as {streams: MediaStream[]}).streams.length)).toBe(1)
    await page.evaluate(() => device.cameraUse.allow(false))
    expect(await live(page)).toBe(0)
    expect(await page.evaluate(() => device.levelAdvisor.available())).toBe(false)
    expect(await hello(page)).toMatchObject({qr: 'READY'})
    await page.evaluate(() => device.cameraUse.allow(true))
    await page.waitForFunction(() => (window as unknown as {streams: MediaStream[]}).streams.some(s => s.active))
    expect(outside).toEqual([])
  }, 60_000)

  it('켜지는 도중에 껐다 켜도 스트림은 하나이고, 이어서 읽고, 놓으면 꺼진다', async () => {
    const {page} = await open(FAKE, ALLOW, `--use-file-for-fake-video-capture=${join(folder, 'qr.y4m')}`)
    await page.evaluate(async () => {
      const wait = (ms: number) => new Promise(done => setTimeout(done, ms))
      await device.levelAdvisor.available()
      const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
      const slow = [400, 0]
      navigator.mediaDevices.getUserMedia = async want => {
        await wait(slow.shift() ?? 0)
        return real(want)
      }
      void device.bridge.send('qr.set', {on: true})
      await wait(50)
      device.cameraUse.allow(false)
      device.cameraUse.allow(true)
      await device.levelAdvisor.recommend(AbortSignal.timeout(1500))
    })
    expect(await live(page)).toBe(1)
    await page.waitForFunction(() => device.events.some(e => e.type === 'qr.scanned'), null, {timeout: 15_000})
    await page.evaluate(() => device.bridge.send('qr.set', {on: false}))
    await page.waitForTimeout(1000)
    expect(await live(page)).toBe(0)
  }, 40_000)

  it('권한을 거절하면 고장으로 알린다', async () => {
    const {page} = await open(FAKE, '--deny-permission-prompts')
    await page.evaluate(() => device.bridge.send('qr.set', {on: true}).catch(() => null))
    await page.waitForFunction(() => device.hellos.at(-1)?.qr === 'ERROR')
    expect(await page.evaluate(() => device.levelAdvisor.available())).toBe(false)
  }, 30_000)

  it('카메라가 없으면 QR코드도 글자 크기 추천도 없다', async () => {
    const {page} = await open(`${FAKE}=device-count=0`, ALLOW)
    expect(await hello(page)).toMatchObject({qr: 'NONE'})
    expect(await page.evaluate(() => device.levelAdvisor.available())).toBe(false)
    expect(await page.evaluate(() => device.levelAdvisor.recommend(new AbortController().signal))).toBeNull()
    expect(await page.evaluate(() => device.bridge.send('qr.set', {on: true}).catch(e => e.code))).toBe('UNSUPPORTED')
  }, 30_000)

  it('쓰는 중에 뽑히면 없어지고, 다시 꽂으면 이어서 읽는다', async () => {
    const {page} = await open(FAKE, ALLOW, `--use-file-for-fake-video-capture=${join(folder, 'qr.y4m')}`)
    await page.evaluate(() => device.bridge.send('qr.set', {on: true}))
    await page.waitForFunction(() => device.events.some(e => e.type === 'qr.scanned'), null, {timeout: 15_000})
    await page.evaluate(() => {
      const real = navigator.mediaDevices.enumerateDevices.bind(navigator.mediaDevices)
      Object.assign(window, {plug: () => void (navigator.mediaDevices.enumerateDevices = real)})
      navigator.mediaDevices.enumerateDevices = async () => []
      navigator.mediaDevices.dispatchEvent(new Event('devicechange'))
    })
    await page.waitForFunction(() => device.hellos.at(-1)?.qr === 'NONE')
    expect(await live(page)).toBe(0)
    await page.waitForTimeout(3200)
    await page.evaluate(() => {
      ;(window as unknown as {plug(): void}).plug()
      navigator.mediaDevices.dispatchEvent(new Event('devicechange'))
    })
    await page.waitForFunction(() => device.hellos.at(-1)?.qr === 'READY')
    await page.waitForFunction(() => device.events.filter(e => e.type === 'qr.scanned').length === 2, null, {timeout: 15_000})
  }, 60_000)
})
