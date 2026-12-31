import {prepareZXingModule, readBarcodes} from 'zxing-wasm/reader'
import wasm from 'zxing-wasm/reader/zxing_reader.wasm?url'

// 따로 적지 않으면 바깥 서버에서 받아 온다. 함께 실은 것을 쓴다.
prepareZXingModule({overrides: {locateFile: () => wasm}, fireImmediately: true})

const canvas = new OffscreenCanvas(1, 1)
const pen = canvas.getContext('2d', {willReadFrequently: true})!

self.onmessage = async ({data}: MessageEvent<ImageBitmap>) => {
  const {width, height} = data
  if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, {width, height})
  pen.drawImage(data, 0, 0)
  data.close()
  const found = await readBarcodes(pen.getImageData(0, 0, width, height), {formats: ['QRCode'], maxNumberOfSymbols: 1}).catch(() => [])
  pen.clearRect(0, 0, width, height)
  self.postMessage(found[0]?.text || null)
}
