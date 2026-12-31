export const FACE_SIZE = 320

export interface Box {x: number; y: number; w: number; h: number; score: number}
type Outputs = Record<string, {data: unknown}>

const overlap = (a: Box, b: Box) => {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  const both = w > 0 && h > 0 ? w * h : 0
  return both / (a.w * a.h + b.w * b.h - both)
}

/** 얼굴 찾기 모델(YuNet)의 답을 네모로 바꾼다. 칸(8·16·32)마다 점수와 가운데, 크기가 들어 있다. */
export function findFaces(out: Outputs, least = 0.7): Box[] {
  const found: Box[] = []
  for (const step of [8, 16, 32]) {
    const [cls, obj, box] = ['cls', 'obj', 'bbox'].map(name => out[`${name}_${step}`]!.data as Float32Array) as [Float32Array, Float32Array, Float32Array]
    const columns = FACE_SIZE / step
    for (let i = 0; i < cls.length; i++) {
      const score = Math.sqrt(Math.min(1, Math.max(0, cls[i]!)) * Math.min(1, Math.max(0, obj[i]!)))
      if (score < least) continue
      const w = Math.exp(box[i * 4 + 2]!) * step
      const h = Math.exp(box[i * 4 + 3]!) * step
      const x = ((i % columns) + box[i * 4]!) * step - w / 2
      const y = (Math.floor(i / columns) + box[i * 4 + 1]!) * step - h / 2
      found.push({x, y, w, h, score})
    }
  }
  found.sort((a, b) => b.score - a.score)
  return found.filter((box, i) => !found.slice(0, i).some(better => overlap(better, box) > 0.3))
}
