import tokens from '../../contracts/order-now.tokens.json'
import type {Level} from '../state/state'

const {sameButton, afterScreenChange, except} = tokens.motion.tapGuardMs

/** 손이 떨려 두 번 눌러도 다음 화면의 단추까지 눌리지 않게 한다. 직원 부르기는 언제나 받는다 */
export class TapGuard {
  private last = ''
  private at = -Infinity
  private closed = -Infinity
  take(now: number, a: string, v: string | undefined, level: Level): boolean {
    if (except.includes(a)) return true
    const key = `${a}|${v ?? ''}`
    if (now < this.closed || (key === this.last && now - this.at < sameButton[level - 1]!)) return false
    this.last = key
    this.at = now
    return true
  }
  /** 화면이나 창이 바뀌었다 */
  moved(now: number, level: Level): void {
    this.closed = now + afterScreenChange[level - 1]!
  }
}
