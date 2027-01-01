// 글자 조각을 하나씩 받아 적고, 소리가 비슷한 다른 말이었을지를 같은 소리로 다시 견준다.
// 안드로이드 앱에서는 기기 프로그램이 같은 계산을 한다(Stt.kt).

/** 모델을 한 번 돌린다. 앞에서 셈해 둔 것(Past)을 이어 쓰고, 마지막 조각 다음에 올 것의 점수를 준다 */
export interface Decoder<Past> {
  run(past: Past | null, ids: number[]): Promise<{past: Past; scores: Float32Array}>
  free(past: Past): void
}
const END = 3
const MOST = 160
/** 같은 말이 이만큼 되풀이되면 모델이 헛도는 것이다 */
const SPIN = 6

/** 되풀이되기 시작한 자리. “댕 댕 댕 댕 댕 댕”은 한 번만 남긴다. 헛돌지 않았으면 null */
export function spun(ids: number[]): number | null {
  for (let n = 1; n <= 4; n++) {
    const from = ids.length - n * SPIN
    if (from >= 0 && ids.slice(from + n).every((id, i) => id === ids[from + i])) return from + n
  }
  return null
}

/** 그 조각이 나올 로그 확률을 묻는다 */
function odds(scores: Float32Array): (id: number) => number {
  const most = scores.reduce((a, b) => Math.max(a, b), -Infinity)
  const all = most + Math.log(scores.reduce((sum, v) => sum + Math.exp(v - most), 0))
  return id => scores[id]! - all
}

export interface Written {
  tokens: number[]
  /** 글 전체의 로그 확률. 끝까지 적지 못했으면 null */
  total: number | null
  /** n 번째 조각까지의 로그 확률 */
  sums: number[]
  /** n 번째 조각을 고를 때의 점수. 힌트를 더하기 전의 것 */
  steps: Float32Array[]
}

/** 가장 그럴듯한 조각을 차례로 적는다. likely 에 든 조각에는 boost 만큼 더한다. halt 가 참이면 거기서 그만둔다 */
export async function write<Past>(model: Decoder<Past>, prompt: number[], likely: (written: number[]) => Iterable<number>, boost: number, halt = () => false): Promise<Written> {
  const out: Written = {tokens: [], total: null, sums: [0], steps: []}
  let past: Past | null = null, ids = prompt
  while (out.tokens.length < MOST && !halt()) {
    const turn: {past: Past; scores: Float32Array} = await model.run(past, ids)
    past = turn.past
    const {scores} = turn, raised = scores.slice()
    for (const id of likely(out.tokens)) raised[id]! += boost
    let best = 0
    for (let id = 1; id < raised.length; id++) if (raised[id]! > raised[best]!) best = id
    const sum = out.sums.at(-1)! + odds(scores)(best)
    out.steps.push(scores)
    if (best === END) {
      out.total = sum
      break
    }
    out.tokens.push(best)
    out.sums.push(sum)
    ids = [best]
    const from = spun(out.tokens)
    if (from !== null) {
      out.tokens.length = from
      break
    }
  }
  if (past) model.free(past)
  return out
}

/** 다르게 적었다면 얼마나 그럴듯한지, 적은 글과의 차이. 로그 확률은 줄기만 하므로 least 아래로 내려가면 그만 본다 */
export async function score<Past>(model: Decoder<Past>, prompt: number[], written: Written, other: number[], least: number): Promise<number | null> {
  const {tokens, total, sums, steps} = written
  if (total === null) return null
  const ids = [...other, END]
  let at = 0
  while (at < other.length && ids[at] === tokens[at]) at++
  let sum = sums[at]! - total + odds(steps[at]!)(ids[at]!), past: Past | null = null
  while (sum > least && ++at < ids.length) {
    const turn: {past: Past; scores: Float32Array} = await model.run(past, past ? [ids[at - 1]!] : [...prompt, ...ids.slice(0, at)])
    past = turn.past
    sum += odds(turn.scores)(ids[at]!)
  }
  if (past) model.free(past)
  return sum > least ? sum : null
}
