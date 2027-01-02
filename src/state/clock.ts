import type {Kiosk} from './kiosk'
import {atHome, isCut, type State} from './state'
import {Store} from './store'

const TAP_SEC = 60
const VOID_SEC = 45
/** 알아듣지 못한 말소리로 늘려 주는 가장 긴 시간. 둘레가 시끄러워도 앞 손님의 메뉴가 끝없이 남지 않는다 */
const TALK_MS = 240_000

/** 화면마다 얼마 동안 아무도 누르지 않으면 넘어가는지 */
export function limitOf(s: State): number {
  const t = s.timers
  if (s.screen === 'card') return t.cardWaitSec
  if (s.screen === 'done') return s.read ? t.doneReadAloudSec : s.take || s.noPaper || s.phone ? t.doneUntakenSec : t.doneSec
  if (s.screen === 'void') return VOID_SEC
  return t.idleSec
}
/** 돈이나 직원을 기다리는 동안, 카드가 꽂혀 있는 동안에는 세지 않는다 */
export const paused = (s: State): boolean => s.phase !== 'ready' || isCut(s) || s.busy || s.screen === 'late' || s.screen === 'cash' || s.take === 'card' || !!s.help

/** 남은 시간. 1초마다 센다 */
export class Countdown extends Store<{left: number}> {
  private timer: ReturnType<typeof setInterval> | undefined
  private shown = 0
  private at = 0
  private last = 0
  private readonly k: Kiosk
  constructor(k: Kiosk) {
    super({left: 120})
    this.k = k
  }
  start(): void {
    this.at = Date.now()
    this.timer = setInterval(() => {
      // 화면이 잠들었다 깨도 지난 만큼 센다
      const n = Math.floor((Date.now() - this.at) / 1000)
      this.at += n * 1000
      for (let i = 0; i < n; i++) this.tick()
    }, 1000)
  }
  stop(): void {
    clearInterval(this.timer)
  }
  restart(): void {
    this.shown = 0
    this.set({left: limitOf(this.k.s)})
  }
  /** 누르기, 말하기, 키패드. 카드를 기다리는 시간은 눌러도 늘지 않는다 */
  touched(): void {
    this.last = Date.now()
    if (this.k.s.screen !== 'card') this.restart()
  }
  /** 무슨 말인지는 몰라도 말소리가 들린다. 일행과 의논하는 중일 수 있으니 담은 메뉴를 지우지 않고 기다린다 */
  heard(): void {
    const {k} = this, {s} = k
    if (atHome(s) || paused(s) || ['card', 'done', 'void'].includes(s.screen) || Date.now() - this.last > TALK_MS) return
    if (s.dialog?.k === 'msg' && s.dialog.time) k.set({dialog: s.dialog.back ?? null})
    this.restart()
  }
  private tick(): void {
    const {k} = this, {s} = k
    if (atHome(s)) {
      const left = s.dialog ? !(s.dialog.k === 'msg' && s.dialog.about) && !k.talk.on : s.screen === 'closed' && s.low && !s.help
      this.shown = left ? this.shown + 1 : 0
      if (this.shown >= TAP_SEC) k.reset('HOME')
      return
    }
    if (paused(s)) return
    const left = this.get().left - 1
    this.set({left})
    if (s.screen === 'card') {
      if (left === s.timers.cardWaitSec - s.timers.cardHelpSec && !s.dialog) k.set({dialog: {k: 'msg', title: '카드가 안 들어가나요?', text: '카드를 끝까지 밀어 넣어 보세요. 안 되면 직원이 도와드려요.', no: '다시 해 볼게요', yes: '직원 부르기', onYes: {a: 'staff'}}})
      if (left === 0) void k.cardTimeout()
      return
    }
    if (left === s.timers.idleWarnSec && s.screen !== 'done' && s.screen !== 'void') {
      k.set({dialog: {k: 'msg', title: '아직 고르고 계세요?', text: '', no: '시간 더 쓰기', time: true, back: s.dialog}})
      k.say(`아직 고르고 계세요? ${left}초 뒤에 처음 화면으로 돌아가요.`)
    }
    if (left <= 0) k.reset(s.screen === 'done' || s.screen === 'void' ? 'DONE' : 'IDLE')
  }
}
