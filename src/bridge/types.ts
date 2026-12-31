import type {ComponentType} from 'react'
import type {BridgeCommands, BridgeErrorCode, BridgeEvents} from './messages'

export type CommandType = keyof BridgeCommands
export type Payload<T extends CommandType> = BridgeCommands[T]['payload']
export type Result<T extends CommandType> = BridgeCommands[T]['result']
export type Hello = Result<'hello'>
export type BridgeEvent = {[K in keyof BridgeEvents]: {type: K; payload: BridgeEvents[K]}}[keyof BridgeEvents]

export class BridgeError extends Error {
  readonly code: BridgeErrorCode | 'DISCONNECTED'
  readonly detail: string | null
  constructor(code: BridgeErrorCode | 'DISCONNECTED', detail: string | null = null) {
    super(detail ? `${code}: ${detail}` : code)
    this.name = 'BridgeError'
    this.code = code
    this.detail = detail
  }
}

/**
 * 화면이 기기를 만나는 유일한 창구. 화면은 상대가 진짜인지 모의인지 모른다.
 * hello 는 붙을 때마다 다시 온다. 부품이 새로 붙거나 떨어지면 hello 의 값이 바뀐 채로 다시 온다.
 */
export interface Bridge {
  start(): void
  stop(): void
  /**
   * id 는 화면이 다시 켜진 뒤에도 같은 명령인지 물어야 할 때만 정한다. 같은 id 면 기기는 다시 하지 않고 처음 답을 준다.
   * 처음 답이 오류였으면 그 오류가 온다. 새로 하려면 새 id 로 보낸다.
   */
  send<T extends CommandType>(type: T, payload: Payload<T>, id?: string): Promise<Result<T>>
  onEvent(listener: (event: BridgeEvent) => void): () => void
  /** 지금 상태로 바로 한 번 부르고, 바뀔 때마다 부른다. 끊겨 있으면 null. */
  onHello(listener: (hello: Hello | null) => void): () => void
}

export interface BridgeSetup {
  bridge: Bridge
  /** 화면 안의 모의 기기일 때만 있다. 디자인 밖(화면 틀 바깥)에 떠 있는 조작판. */
  Panel: ComponentType | null
}

export interface BridgeOptions {
  /** 화면 밖에서 도는 기기 프로그램의 주소 */
  url: string | null
  secret: string | null
  /** 단말기·종이·말을 흉내 내도 된다. 가짜 승인이 나가므로 더미 서버이거나 직접 켰을 때만 true. false 면 밖의 프로그램이 모의라고 해도 쓰지 않는다. */
  mock: boolean
  /** 지금 지점. 모의 QR코드 입력을 도와줄 때만 쓴다. */
  storeId(): string | null
  /** 서버가 기기끼리 상태를 나누지 않는 더미일 때 true. NFC 덧붙임(DUMMY.md 6절)을 켠다. */
  handoffPush: boolean
}
// src/bridge/index.ts 가 createBridge(options: BridgeOptions): BridgeSetup 을 내보낸다.

/** 얼굴로 글자 크기를 추천한다. src/devices/age.ts */
export interface LevelAdvisor {
  /** 카메라와 모델이 둘 다 되면 true. 카메라가 없으면 false 로 끝난다. */
  available(): Promise<boolean>
  /** 한 번 본다. 확신이 0.7보다 낮거나, 얼굴이 없거나 둘 이상이면 null. 나이도 사진도 돌려주지 않는다. */
  recommend(signal: AbortSignal): Promise<1 | 2 | 3 | 4 | null>
}
// src/devices/index.ts 가 levelAdvisor: LevelAdvisor 와
// cameraUse: {allowed(): boolean; allow(on: boolean): void; onChange(fn): () => void} 를 내보낸다.
// ‘카메라 안 쓰기’를 누르면 allow(false). 그러면 나이 추천도 첫 화면의 QR코드 읽기도 멈추고 카메라가 꺼진다.
