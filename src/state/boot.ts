import {ApiError, codeOf, createApi, openDb, type Connected, type Db} from '../api'
import type {StoreId} from '../api/schema'
import {createBridge} from '../bridge'
import type {BridgeSetup} from '../bridge/types'
import {cameraUse, levelAdvisor, speaker} from '../devices'
import {Kiosk} from './kiosk'
import {Store} from './store'

export interface Settings {
  base: string
  version: string
  /** 주소에 적은 지점. 없으면 이 기기가 마지막에 쓴 지점 */
  store: string | null
  bridgeUrl: string | null
  bridgeSecret: string | null
  /** 더미가 아닌 서버에서도 모의 단말기를 쓰겠다고 직접 켰다 */
  mock: boolean
}
export interface Booting {
  step: 'connect' | 'register' | 'run'
  /** 몇 번 해 봐도 켜지지 않는다 */
  stuck: boolean
  /** 등록 번호를 받지 않은 까닭 */
  refused: string
  asking: boolean
  kiosk: Kiosk | null
  Panel: BridgeSetup['Panel']
}
const AGAIN_MS = [1000, 2000, 5000, 10_000]
/** 이만큼 이어지지 않으면 시작 그림을 거두고 주문할 수 없다고 말한다 */
const LATE_MS = 10_000
const FIRST_STORE = 'coffee'
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))

/** 서버와 기기 프로그램에 붙고, 이 기기를 등록한 뒤 키오스크를 켠다 */
export class Boot {
  readonly store = new Store<Booting>({step: 'connect', stuck: false, refused: '', asking: false, kiosk: null, Panel: null})
  private typed: ((code: string) => void) | null = null
  private readonly settings: Settings
  constructor(settings: Settings) {
    this.settings = settings
  }
  async start(): Promise<void> {
    const {base, version, bridgeUrl, bridgeSecret, mock} = this.settings
    // 적을 곳이 없으면 결제 결과를 지킬 수 없다. 서버에 닿지 않을 때처럼 주문을 받지 않는다
    const db = await this.insist(() => openDb()), server = await this.insist(() => createApi(base, db, version)), {identity} = server.api
    const {bridge, Panel} = createBridge({url: bridgeUrl, secret: bridgeSecret, storeId: () => identity.current?.storeId ?? null, handoffPush: server.apart, mock: mock || server.dummy})
    bridge.start()
    this.store.set({Panel})
    for (;;) await this.run(server, db, bridge)
  }
  /** 될 때까지 한다. 서버가 거절한 것은 되풀이하지 않는다 */
  private async insist<T>(job: () => Promise<T>): Promise<T> {
    const late = setTimeout(() => this.store.set({stuck: true}), LATE_MS)
    for (let n = 0; ; n++) {
      try {
        const done = await job()
        clearTimeout(late)
        this.store.set({stuck: false})
        return done
      } catch (e) {
        if (['DEVICE_REVOKED', 'CODE_REJECTED'].includes(codeOf(e))) {
          clearTimeout(late)
          throw e
        }
        console.warn('켜는 중', e)
        // 지원이 끝난 판이면 새 판을 받아야 한다
        if (codeOf(e) === 'UPGRADE_REQUIRED') await wait(60_000).then(() => location.reload())
        await wait(AGAIN_MS[Math.min(n, AGAIN_MS.length - 1)]!)
      }
    }
  }
  /** 등록부터 끊길 때까지. 서버가 이 기기를 모른다고 하면 돌아온다 */
  private async run(server: Connected, db: Db, bridge: BridgeSetup['bridge']): Promise<void> {
    const {api} = server
    if (!(await api.identity.load(this.settings.store as StoreId | null))) await this.register(server)
    await new Promise<void>(revoked => {
      const again = () => {
        kiosk.stop()
        this.store.set({step: 'connect', kiosk: null})
        void api.identity.forget().then(revoked)
      }
      const kiosk = new Kiosk({api, db, bridge, voice: speaker, advisor: levelAdvisor, cameraUse, qrByCamera: !this.settings.bridgeUrl, revoked: again, reload: () => location.reload()})
      this.insist(() => kiosk.begin()).then(() => this.store.set({step: 'run', kiosk}), again)
    })
  }
  private async register({api, codes}: Connected): Promise<void> {
    const code = codes?.[this.settings.store ?? FIRST_STORE], join = (c: string) => api.identity.register(c, api.version)
    if (code && (await this.insist(() => join(code)).catch(() => null))) return
    this.store.set({step: 'register', refused: ''})
    while (!(await new Promise<string>(typed => (this.typed = typed)).then(join).catch(e => this.refuse(e))));
    this.store.set({step: 'connect', asking: false})
  }
  private refuse(e: unknown): null {
    this.store.set({asking: false, refused: e instanceof ApiError ? e.screen : '연결이 잠깐 끊겼어요. 다시 해 주세요.'})
    return null
  }
  /** 등록 화면에서 적은 번호 */
  enter = (code: string): void => {
    this.store.set({asking: true, refused: ''})
    this.typed?.(code)
  }
}
