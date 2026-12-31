import type {Part} from './program'

/** 안드로이드 껍데기가 우리 페이지에만 넣어 주는 창구. 브라우저에는 없다. */
interface NativePort {
  postMessage(text: string): void
  onmessage: ((event: {data: string}) => void) | null
}

type FromNative =
  | {type: 'nfc.state'; nfc: Part; detail: string | null}
  | {type: 'nfc.touched'}
  | {type: 'nfc.pushed'; text: string}

type ToNative =
  | {type: 'hello'}
  | {type: 'nfc.set'; url: string | null; push: boolean}

export const native = (window as {OrderNowDevice?: NativePort}).OrderNowDevice ?? null

export const tellNative = (message: ToNative) => native?.postMessage(JSON.stringify(message))

export function fromNative(listener: (message: FromNative) => void) {
  if (native) native.onmessage = event => listener(JSON.parse(event.data) as FromNative)
}
