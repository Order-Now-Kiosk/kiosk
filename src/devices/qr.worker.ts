import jsQR from 'jsqr'

const canvas = new OffscreenCanvas(1, 1)
const pen = canvas.getContext('2d', {willReadFrequently: true})!

self.onmessage = ({data}: MessageEvent<ImageBitmap>) => {
  canvas.width = data.width
  canvas.height = data.height
  pen.drawImage(data, 0, 0)
  data.close()
  const {width, height} = canvas
  const found = jsQR(pen.getImageData(0, 0, width, height).data, width, height, {inversionAttempts: 'attemptBoth'})
  pen.clearRect(0, 0, width, height)
  self.postMessage(found?.data || null)
}
