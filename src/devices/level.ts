export type Level = 1 | 2 | 3 | 4
/** 한 장에서 본 것. 얼굴이 하나일 때만 단계 네 칸의 몫(더하면 1)이 있다. */
export interface Look {faces: number; shares: readonly number[] | null}

export const ENOUGH = 6
export const MOST = 14
const SURE = 0.7

/** 여러 장의 몫을 고르게 섞어 단계를 정한다. 더 봐야 하면 'MORE', 얼굴이 둘 이상이거나 확신이 0.7보다 낮으면 null. */
export function decide(looks: readonly Look[]): Level | null | 'MORE' {
  if (looks.some(l => l.faces > 1)) return null
  const seen = looks.flatMap(l => (l.shares ? [l.shares] : []))
  if (seen.length < ENOUGH) return looks.length < MOST ? 'MORE' : null
  const mean = [0, 1, 2, 3].map(i => seen.reduce((sum, s) => sum + s[i]!, 0) / seen.length)
  const best = Math.max(...mean)
  return best >= SURE ? ((mean.indexOf(best) + 1) as Level) : null
}
