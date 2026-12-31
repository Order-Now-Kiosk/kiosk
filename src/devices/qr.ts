import {camera} from './camera'

const EVERY_MS = 150

interface Detector {detect(source: CanvasImageSource): Promise<Array<{rawValue: string}>>}
interface DetectorClass {new (options: {formats: string[]}): Detector; getSupportedFormats(): Promise<string[]>}
type Read = (video: HTMLVideoElement) => Promise<string | null>

/** 브라우저에 든 해독기가 있으면 쓰고, 없으면 따로 도는 일꾼에게 맡긴다. */
async function builtIn(): Promise<Read | null> {
  const Class = (window as {BarcodeDetector?: DetectorClass}).BarcodeDetector
  try {
    if (!Class || !(await Class.getSupportedFormats()).includes('qr_code')) return null
    const detector = new Class({formats: ['qr_code']})
    return async video => (await detector.detect(video))[0]?.rawValue || null
  } catch {
    return null
  }
}

function worker(): Read {
  const helper = new Worker(new URL('./qr.worker.ts', import.meta.url), {type: 'module'})
  let turn = 0
  return async video => {
    // 전체를 작게, 가운데를 크게 번갈아 본다. 멀리 든 휴대폰과 가까이 댄 휴대폰을 모두 읽는다.
    const {videoWidth: w, videoHeight: h} = video
    const part = turn++ % 2 ? 0.5 : 1
    const picture = await createImageBitmap(video, (w * (1 - part)) / 2, (h * (1 - part)) / 2, w * part, h * part, {resizeWidth: Math.min(640, w * part)})
    return new Promise((resolve, reject) => {
      helper.onmessage = ({data}: MessageEvent<string | null>) => resolve(data)
      helper.onerror = () => reject(new Error('QR_WORKER'))
      helper.postMessage(picture, [picture])
    })
  }
}

let reader: Promise<Read> | null = null
const read: Read = async video => {
  reader ??= builtIn().then(found => found ?? worker())
  try {
    return await (await reader)(video)
  } catch {
    // 해독기가 갑자기 안 되면 일꾼으로 바꾼다.
    reader = Promise.resolve(worker())
    return null
  }
}

/** 켜 두는 동안 카메라에 보이는 QR코드의 글을 알려 준다. 카메라가 빠졌다 돌아오면 스스로 다시 본다. */
export function qrReader(found: (text: string) => void) {
  let on = false
  let busy = false

  async function run() {
    if (busy || !on || !camera.permit.allowed() || camera.state.part !== 'READY') return
    busy = true
    const going = () => on && camera.permit.allowed() && camera.state.part === 'READY'
    const {video, release} = await camera.use().catch(() => ({video: null, release() {}}))
    while (video && going() && (video.srcObject as MediaStream).active) {
      const from = performance.now()
      const text = video.videoWidth ? await read(video) : null
      if (text && going()) found(text)
      await new Promise(done => setTimeout(done, Math.max(30, EVERY_MS - (performance.now() - from))))
    }
    release()
    busy = false
    if (video && going()) void run()
  }
  camera.watch(() => void run())
  camera.permit.onChange(() => void run())

  return (next: boolean) => {
    on = next
    void run()
  }
}
