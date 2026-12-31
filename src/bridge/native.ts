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

export type ToNative =
  | {type: 'nfc.hello'}
  | {type: 'nfc.set'; url: string | null; push: boolean}
  | {type: 'speech.hello'}
  | {type: 'speech.say'; id: number; text: string}
  | {type: 'speech.hush'}

export const native = (globalThis as {OrderNowDevice?: NativePort}).OrderNowDevice ?? null

export const tellNative = (message: ToNative) => native?.postMessage(JSON.stringify(message))

export const fromNative = (listener: (message: FromNative) => void) =>
  native?.addEventListener('message', event => listener(JSON.parse((event as MessageEvent<string>).data) as FromNative))
