import type {Part} from './program'

/** 안드로이드 껍데기가 우리 페이지에만 넣어 주는 창구. 브라우저에는 없다. */
interface NativePort extends EventTarget {
  postMessage(text: string): void
}

export type FromNative =
  | {type: 'nfc.state'; nfc: Part; detail: string | null}
  | {type: 'nfc.touched'}
  | {type: 'nfc.pushed'; text: string}
  | {type: 'speech.state'; ready: boolean}
  | {type: 'speech.done'; id: number; whole: boolean}
  | {type: 'stt.state'; step: 'NONE' | 'ABSENT' | 'LOADING' | 'READY' | 'ERROR'; percent: number | null; detail: string | null}
  /** 받아 적은 글자 조각의 번호. 못 했으면 null */
  | {type: 'stt.tokens'; id: number; tokens: number[] | null}
  /** tries 마다 처음 적은 글과의 로그 확률 차이. least 아래이면 null */
  | {type: 'stt.scores'; id: number; scores: Array<number | null> | null}

export type ToNative =
  | {type: 'nfc.hello'}
  | {type: 'nfc.set'; url: string | null; push: boolean}
  | {type: 'speech.hello'}
  | {type: 'speech.say'; id: number; text: string}
  | {type: 'speech.hush'}
  | {type: 'stt.hello'}
  /** 받아쓰기 모델을 받고 켠다 */
  | {type: 'stt.get'}
  | {type: 'stt.hints'; phrases: number[][]; boost: number}
  /** features 는 소리의 모양(frames × 128, float32)을 base64 로 적은 것. prompt 는 앞에 깔아 줄 조각의 번호. glance 는 다음 것이 오면 적다 말아도 된다 */
  | {type: 'stt.write'; id: number; frames: number; features: string; prompt: number[]; glance: boolean}
  /** 방금 적은 소리를 이렇게 적었다면 얼마나 그럴듯한지 */
  | {type: 'stt.score'; id: number; tries: Array<{tokens: number[]; least: number}>}

export const native = (globalThis as {OrderNowDevice?: NativePort}).OrderNowDevice ?? null

export const tellNative = (message: ToNative) => native?.postMessage(JSON.stringify(message))

export const fromNative = (listener: (message: FromNative) => void) =>
  native?.addEventListener('message', event => listener(JSON.parse((event as MessageEvent<string>).data) as FromNative))
