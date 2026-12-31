import type {LevelAdvisor} from '../bridge/types'
import type {Level} from '../state/state'

/** 본 지 이만큼 지난 추천은 앞에 서 있던 다른 사람의 것일 수 있다 */
const FRESH_MS = 6000
const REST_MS = 1500

/** 첫 화면에 다가온 손님에게 맞는 단계를 미리 받아 둔다. 단계 번호만 남고 사진도 나이도 남지 않는다 */
export class StartLevel {
  private seen: {level: Level; at: number} | null = null
  private running: AbortController | null = null
  private readonly advisor: LevelAdvisor
  constructor(advisor: LevelAdvisor) {
    this.advisor = advisor
  }
  watch(on: boolean): void {
    if (!on) {
      this.running?.abort()
      this.running = this.seen = null
    } else if (!this.running) void this.look((this.running = new AbortController()).signal)
  }
  /** 방금 본 추천. 없으면 매장 설정으로 시작한다 */
  take(): Level | null {
    return this.seen && Date.now() - this.seen.at < FRESH_MS ? this.seen.level : null
  }
  private async look(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      const level = await this.advisor.recommend(signal).catch(() => null)
      if (signal.aborted) return
      this.seen = level && {level, at: Date.now()}
      await new Promise(r => setTimeout(r, REST_MS))
    }
  }
}
