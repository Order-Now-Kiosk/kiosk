import {chromium, type Browser, type BrowserContext, type Page, type WebSocketRoute} from 'playwright-core'
import {expect, inject, onTestFailed} from 'vitest'
import tokens from '../../contracts/order-now.tokens.json'
import catalogs from './catalogs'

export type StoreId = 'coffee' | 'burger' | 'korean'
export type Level = 1 | 2 | 3 | 4
const GUARD = tokens.motion.tapGuardMs.afterScreenChange
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
export const won = (n: number) => `${n.toLocaleString('ko-KR')}원`

let browser: Browser | undefined
export const launch = async () => void (browser = await chromium.launch({channel: 'chrome', args: ['--disable-audio-output', '--autoplay-policy=no-user-gesture-required']}))
export const quit = async () => void (await browser?.close())

interface Answer {
  status: number
  body: never
}

/** 화면을 손님처럼 누르고, 모의 기기는 옆의 조작판으로 움직인다 */
export class Kiosk {
  readonly page: Page
  readonly context: BrowserContext
  readonly storeId: StoreId
  /** 페이지가 남긴 오류. 시험이 끝날 때 비어 있어야 한다 */
  readonly errors: string[] = []
  private readonly sockets = new Set<WebSocketRoute>()
  private isCut = false
  private constructor(context: BrowserContext, page: Page, storeId: StoreId) {
    this.context = context
    this.page = page
    this.storeId = storeId
    page.on('pageerror', e => this.errors.push(e.stack ?? e.message))
    page.on('console', m => m.type() === 'error' && !/Failed to load resource|WebSocket connection/.test(m.text()) && this.errors.push(m.text()))
  }
  static async open(storeId: StoreId = 'coffee', {clock = false, still = false, mic, waking = false, parts = {}}: {clock?: boolean; still?: boolean; /** 마이크로 들려줄 소리 파일 */ mic?: string; /** 받아쓰기 모델이 아직 켜지는 중 */ waking?: boolean; parts?: Partial<Record<'NFC' | 'QR코드', string>>} = {}): Promise<Kiosk> {
    const context = await browser!.newContext({viewport: {width: 1700, height: 1920}, reducedMotion: still ? 'reduce' : 'no-preference'})
    context.setDefaultTimeout(15_000)
    if (clock) await context.clock.install()
    // 헤드리스 크롬에는 우리말 목소리가 없다. 무엇을 읽게 했는지만 적어 둔다
    await context.addInitScript(() => {
      const aloud: string[] = []
      class Utterance {
        onend?: () => void
        readonly text: string
        constructor(text: string) {
          this.text = text
        }
      }
      const speak = (u: Utterance) => void (aloud.push(u.text), setTimeout(() => u.onend?.(), 20))
      Object.assign(window, {aloud, SpeechSynthesisUtterance: Utterance})
      Object.defineProperty(window, 'speechSynthesis', {value: {getVoices: () => [{lang: 'ko-KR', localService: true}], speak, cancel() {}, speaking: false, addEventListener() {}}})
    })
    if (waking) await context.route('**/ko.tiny', () => {})
    if (mic) await context.route('**/__mic.wav', route => route.fulfill({path: mic, contentType: 'audio/wav'}))
    // 이 컴퓨터의 진짜 마이크는 열지 않는다. 허락을 기다리는 동안 크롬의 소리가 모두 멈춰 뒤의 시험까지 틀린다
    await context.addInitScript(given => {
      const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
      navigator.mediaDevices.getUserMedia = async want => {
        if (!want?.audio) return real(want)
        if (!given) return new Promise(() => {})
        const sound = new AudioContext(), out = sound.createMediaStreamDestination()
        const said = new AudioBufferSourceNode(sound, {buffer: await sound.decodeAudioData(await (await fetch('/__mic.wav')).arrayBuffer())})
        said.connect(out)
        said.start(sound.currentTime + 1)
        Object.assign(window, {said}) // 붙들어 두지 않으면 소리가 나기 전에 치워진다
        return out.stream
      }
    }, !!mic)
    const k = new Kiosk(context, await context.newPage(), storeId)
    onTestFailed(async () => {
      await k.page.screenshot({path: `/tmp/ordernow-e2e-${Date.now()}.png`}).catch(() => {})
      console.log(await k.text().catch(() => ''), k.errors)
    })
    await context.routeWebSocket(/\/v1\/stores\/.*\/events/, ws => {
      if (k.isCut) return void ws.close()
      ws.connectToServer()
      k.sockets.add(ws)
    })
    await k.load()
    for (const [part, state] of Object.entries(parts)) await k.part(part, state)
    return k
  }
  async load(): Promise<void> {
    await this.page.goto(`${inject('app')}?store=${this.storeId}&api=${encodeURIComponent(inject('api'))}`)
    await this.page.locator('#k .main .util, #k.idle').first().waitFor({timeout: 30_000})
  }
  async close(): Promise<void> {
    await this.context.close()
    expect(this.errors).toEqual([])
  }

  /** 인터넷을 끊는다. 크롬은 열려 있던 소켓까지 끊지는 않아서 따로 닫는다 */
  async cut(): Promise<void> {
    this.isCut = true
    await this.context.setOffline(true)
    for (const ws of this.sockets) await ws.close({code: 1001})
    this.sockets.clear()
  }
  async mend(): Promise<void> {
    this.isCut = false
    await this.context.setOffline(false)
  }

  /** 시간을 빨리 돌린다. 서버의 답이 끼어들 수 있게 조금씩 간다 */
  async pass(sec: number): Promise<void> {
    for (let n = 0; n < sec; n += 2) {
      await this.page.clock.runFor(Math.min(2, sec - n) * 1000)
      await wait(40)
    }
  }

  // ── 화면 ──

  get k() {
    return this.page.locator('#k')
  }
  async text(): Promise<string> {
    return (await this.k.innerText()).replace(/\s+/g, ' ')
  }
  async sees(...texts: Array<string | RegExp>): Promise<void> {
    for (const t of texts) await expect.poll(() => this.text(), {timeout: 15_000, interval: 100}).toMatch(t instanceof RegExp ? t : new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  }
  /** ‘기본’ 화면 아래에 적힌 담은 개수와 합계. 메뉴에 적힌 값과 헷갈리지 않는다 */
  async holds(count: number, sum: number): Promise<void> {
    await this.sees(new RegExp(`(^| )${count}개 ${won(sum)}`))
  }
  async not(...texts: string[]): Promise<void> {
    const now = await this.text()
    for (const t of texts) expect(now).not.toContain(t)
  }
  button(a: string, v?: string | number) {
    // 창이 떠 있으면 뒤의 화면은 눌리지 않는다
    const me = `[data-a="${a}"]${v === undefined ? '' : `[data-v="${v}"]`}`
    return this.page.locator(`#k:not(:has(.dlg)) ${me}, #k .dlg ${me}`).first()
  }
  async has(a: string, v?: string | number): Promise<boolean> {
    return (await this.button(a, v).count()) > 0
  }
  async level(): Promise<Level> {
    return Number(/\bl(\d)\b/.exec((await this.k.getAttribute('class')) ?? '')![1]) as Level
  }
  /** 화면이 바뀐 직후에는 누름을 받지 않으므로 그만큼 기다렸다 누른다 */
  async tap(a: string, v?: string | number): Promise<void> {
    await this.button(a, v).waitFor({timeout: 15_000})
    await wait(GUARD[(await this.level()) - 1]! + 50)
    // 도움 막대가 아래로 밀려나면 직원을 부를 수 없다
    expect(await this.k.locator('.util').evaluateAll(es => es.every(e => e.getBoundingClientRect().bottom <= 1921)), `${a} 를 누르기 전 화면이 넘침`).toBe(true)
    await this.button(a, v).click({timeout: 15_000})
  }
  /** 손이 떨려 두 번 연달아 눌린 것 */
  async twice(a: string, v?: string | number): Promise<void> {
    await this.button(a, v).waitFor()
    await wait(GUARD[(await this.level()) - 1]! + 50)
    const {x, y, width, height} = (await this.button(a, v).boundingBox())!, at = [x + width / 2, y + height / 2] as const
    await this.page.mouse.click(...at)
    await wait(120)
    await this.page.mouse.click(...at)
  }
  /** 단추가 화면 안에 온전히 보이는지 */
  async inside(a: string, v?: string | number): Promise<boolean> {
    const b = await this.button(a, v).boundingBox()
    return !!b && b.y >= -1 && b.y + b.height <= 1921 && b.x >= 309 && b.x + b.width <= 1391
  }
  /** 막혀 있는 단추도 누른다. 아무 일도 없어야 할 때 쓴다 */
  async force(a: string, v?: string | number): Promise<void> {
    await this.button(a, v).dispatchEvent('click')
  }

  // ── 손님이 하는 일 ──

  async start(level: Level, fulfillment: 'DINE_IN' | 'TAKEOUT' = 'TAKEOUT'): Promise<void> {
    if (level < 3) await this.tap('start', fulfillment)
    else {
      await this.tap('startbig')
      await this.tap('dine', fulfillment)
    }
    if ((await this.level()) !== level) {
      await this.tap('levels')
      await this.tap('level', level)
    }
    await this.sees(level > 2 ? '무엇을 드실래요?' : '결제')
  }
  /** 그 메뉴가 있는 음식 종류로 가서 누른다 */
  async pick(itemId: string): Promise<void> {
    const at = catalogs[this.storeId].categories.findIndex(c => c.itemIds.includes(itemId))
    if ((await this.level()) > 2) while (!(await this.has('cat', at))) await this.tap('kp', 1)
    await this.tap('cat', at)
    await this.find(itemId)
    await this.tap('item', itemId)
  }
  /** 메뉴 하나를 필수 선택까지 골라 담는다. 돌려주는 것은 그 값 */
  async add(itemId: string, choices: Record<string, string> = {}): Promise<number> {
    const catalog = catalogs[this.storeId], item = catalog.items.find(i => i.itemId === itemId)!, level = await this.level()
    await this.pick(itemId)
    const chosen: Record<string, string> = {}
    for (const groupId of item.groupIds) {
      const g = catalog.groups.find(x => x.groupId === groupId)!
      if (g.visibleWhen?.some(v => !v.optionIds.includes(chosen[v.groupId]!))) continue
      if (!g.min && !choices[groupId]) continue
      chosen[groupId] = choices[groupId] ?? g.options[0]!.optionId
      if (level === 4 && g.min) await this.tap('ans', `${groupId}:${chosen[groupId]}`)
      else if (level < 4) {
        const b = this.button('opt', `${groupId}:${chosen[groupId]}`)
        await b.waitFor()
        if ((await b.getAttribute('aria-pressed')) !== 'true') await this.tap('opt', `${groupId}:${chosen[groupId]}`)
      }
    }
    if (item.groupIds.length || level === 4) {
      await this.tap('add')
      // 담았다는 답이 와서 화면이 바뀐 뒤에 다음 것을 누른다
      await this.button('add').waitFor({state: 'detached', timeout: 15_000})
    }
    return item.priceWon + Object.entries(chosen).reduce((n, [g, o]) => n + catalog.groups.find(x => x.groupId === g)!.options.find(x => x.optionId === o)!.priceDeltaWon, 0)
  }
  private async find(itemId: string): Promise<void> {
    for (let n = 0; n < 12 && !(await this.has('item', itemId)); n++) {
      const next = this.k.locator('.pager [data-a="page"]').last()
      await next.waitFor({timeout: 5000})
      if (await next.isDisabled()) break
      await wait(GUARD[(await this.level()) - 1]! + 50)
      await next.click()
    }
  }
  /** 주문 확인을 지나 결제 방법 화면까지 */
  async toPay(): Promise<void> {
    if ((await this.level()) < 4) await this.tap('review')
    await this.tap('pay')
    await this.sees(/내시겠어요|결제하시겠어요/)
  }

  // ── 모의 기기 ──

  private get panel() {
    return this.page.locator('.mockp')
  }
  async press(name: string): Promise<void> {
    await this.panel.getByRole('button', {name, exact: true}).click()
  }
  insert = () => this.press('카드 넣기')
  remove = () => this.press('카드 빼기')
  paper = () => this.press('번호표 가져가기')
  async next(scene: string): Promise<void> {
    await this.panel.getByLabel('다음 결제').selectOption(scene)
  }
  async part(title: string, state: string): Promise<void> {
    await this.panel.locator('label', {hasText: new RegExp(`^${title}`)}).locator('select').selectOption(state)
  }
  private async tell(label: string, text: string): Promise<void> {
    await this.panel.getByRole('textbox', {name: label}).fill(text)
    await this.press(label)
  }
  scan = (text: string) => this.tell('읽기', text)
  hear = (text: string) => this.tell('말하기', text)
  async printed(): Promise<string> {
    return (await this.panel.locator('.mockp-paper').innerText()).replace(/\s+/g, ' ')
  }
  async lights(): Promise<string> {
    return this.panel.innerText()
  }

  /** 이어폰으로 들린 말 */
  async heardAloud(): Promise<string[]> {
    return this.page.evaluate(() => (window as unknown as {aloud: string[]}).aloud)
  }

  // ── 서버 ──

  /** 키오스크가 붙은 바로 그 서버에 묻는다. 휴대폰 앱이나 직원이 하는 일을 대신할 때 쓴다 */
  async ask(method: string, path: string, body: unknown = null, headers: Record<string, string> = {}): Promise<Answer> {
    return this.page.evaluate(async ({method, path, body, headers, api}) => {
      const all = {'x-client': 'android/1.0.0', 'idempotency-key': crypto.randomUUID(), ...headers}, frame = document.querySelector('iframe')
      if (!frame) {
        const res = await fetch(api + path, {method, headers: {...all, ...(body === null ? {} : {'content-type': 'application/json'})}, body: body === null ? null : JSON.stringify(body)}), text = await res.text()
        return {status: res.status, body: text ? JSON.parse(text) : null}
      }
      return new Promise<{status: number; body: unknown}>(done => {
        const id = crypto.randomUUID(), hear = (e: MessageEvent) => {
          if (e.data?.id !== id) return
          removeEventListener('message', hear)
          done({status: e.data.status, body: e.data.body})
        }
        addEventListener('message', hear)
        frame.contentWindow!.postMessage({ordernow: 1, id, kind: 'request', method, path, headers: all, body}, '*')
      })
    }, {method, path, body, headers, api: inject('api')}) as Promise<Answer>
  }
  /** 더미만 받는 부탁. 매장에서 사람이 할 일이나 일부러 내는 오류 */
  async dummy(method: string, path: string, body: unknown = null): Promise<void> {
    const r = await this.ask(method, `/__dummy/${path}`, body)
    expect(r.status).toBeLessThan(300)
  }
}
