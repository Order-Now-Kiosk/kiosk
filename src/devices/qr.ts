import {camera} from './camera'

const EVERY_MS = 120

// 브라우저에 든 BarcodeDetector 는 쓰지 않는다. 안드로이드에서는 된다고 답해 놓고 아무것도 못 읽는 기기가 있다.
let worker: Worker | null = null
async function read(video: HTMLVideoElement): Promise<string | null> {
  const helper = (worker ??= new Worker(new URL('./qr.worker.ts', import.meta.url), {type: 'module'}))
  const picture = await createImageBitmap(video)
  return new Promise((resolve, reject) => {
    helper.onmessage = ({data}: MessageEvent<string | null>) => resolve(data)
    helper.onerror = () => {
      worker = null
      reject(new Error('QR_WORKER'))
    }
    helper.postMessage(picture, [picture])
  })
}

/** 켜 두는 동안 카메라에 보이는 QR코드의 글을 알려 준다. 카메라가 빠졌다 돌아오면 스스로 다시 본다. */
export function qrReader(found: (text: string) => void) {
  let on = false
  let busy = false
  const going = () => on && camera.permit.allowed() && camera.state.part === 'READY'

  async function run() {
    if (busy || !going()) return
    busy = true
    const used = await camera.use().catch(() => null)
    while (used && going() && (used.video.srcObject as MediaStream).active) {
      const from = performance.now()
      const text = await read(used.video).catch(() => null)
      if (text && going()) found(text)
      await new Promise(done => setTimeout(done, Math.max(30, EVERY_MS - (performance.now() - from))))
    }
    used?.release()
    busy = false
    if (used) void run()
  }
  camera.watch(() => void run())
  camera.permit.onChange(() => void run())

  return (next: boolean) => {
    on = next
    void run()
  }
}
