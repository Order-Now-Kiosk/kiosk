import type {HelpRequest} from '../api/schema'
import type {Kiosk} from './kiosk'

const ASKED = 100

/** 직원 부르기. 한 번 부르면 직원이 끝낼 때까지 같은 요청이다 */
export class Staff {
  private helpId: string | null = null
  /** 알림으로 들은 상태. 부르기의 답보다 먼저 올 수 있다 */
  private readonly heard = new Map<string, HelpRequest['status']>()
  /** 몇 번 취소했는지. 답이 오기 전에 취소했으면 답을 받은 뒤에 직원에게 알린다 */
  private cancels = 0
  private readonly k: Kiosk
  constructor(k: Kiosk) {
    this.k = k
  }
  /** 손님이 물어본 말이 있으면 함께 보낸다. 직원에게만 보인다 */
  async call({kind, asked}: {kind: 'HELP' | 'BRING' | 'CARD_LEFT'; asked?: string}): Promise<boolean> {
    const {k, cancels} = this, {s, visit} = k
    try {
      const r = await k.api.callStaff({
        kind, step: s.screen.toUpperCase(), itemCount: s.cart.itemCount,
        ...(k.session ? {sessionId: k.session.sessionId} : {}), ...(s.order ? {orderId: s.order.orderId} : {}), ...(asked ? {askedText: asked.slice(0, ASKED)} : {}),
      })
      if (visit !== k.visit || kind !== 'HELP') return true
      if (cancels !== this.cancels) return this.withdraw(r.helpId), true
      this.helpId = r.helpId
      this.turn(this.heard.get(r.helpId) ?? r.status)
      return true
    } catch (e) {
      console.error('직원 부르기', e)
      return false
    }
  }
  /** 손님이 도와 달라고 불렀고 아직 끝나지 않았다. 현금을 받으러 오는 것은 치지 않는다 */
  get called(): boolean {
    return this.helpId !== null
  }
  /** 지난 주문의 결제를 봐 달라고 한다. 지금 손님의 화면은 그대로 둔다 */
  async report(orderId: string): Promise<void> {
    await this.k.api.callStaff({kind: 'HELP', step: 'LATE', orderId}).catch(e => console.error('직원 부르기', e))
  }
  async cancel(): Promise<void> {
    const {k} = this, id = this.helpId
    this.cancels++
    this.helpId = null
    k.set({help: null})
    if (id) await this.withdraw(id)
  }
  private async withdraw(id: string): Promise<void> {
    await this.k.api.cancelHelp(id).catch(e => console.warn('부르기 취소', e))
  }
  forget(): void {
    this.helpId = null
    this.heard.clear()
  }
  /** null 은 이 기기가 부른 것이 하나도 남지 않았다는 뜻이다 */
  changed(r: HelpRequest | null): void {
    const {k} = this, {s} = k
    if (!r) return this.helpId ? this.turn('DONE') : undefined
    if (r.customerLeft) return
    if (r.kind === 'BRING') {
      if (r.status === 'COMING' && s.brought) k.flash({title: '직원이 확인했어요', text: '음식이 나오면 가져다 드릴게요'})
      return
    }
    if (r.kind === 'CASH') {
      if (s.screen === 'cash' && r.status === 'COMING' && s.help !== 'coming') {
        k.set({help: 'coming'})
        k.say('직원이 가고 있어요.')
      }
      return
    }
    if (r.kind !== 'HELP') return
    this.heard.set(r.helpId, r.status)
    if (r.helpId === this.helpId) this.turn(r.status)
  }
  private turn(status: HelpRequest['status']): void {
    const {k} = this, {s} = k, now = status === 'DONE' ? null : status === 'COMING' ? 'coming' : 'new'
    if (now === 'new') return k.set({help: s.help ?? now})
    if (!now) this.helpId = null
    if (now === s.help) return
    // 결제를 확인하던 손님을 직원이 도왔다. 화면만 비우고 확인은 뒤에서 이어 간다
    if (!now && s.screen === 'late') return k.reset('DONE')
    const d = s.dialog, open = d?.k === 'msg' && d.help ? d : null
    const [title, text] = now === 'coming' ? ['직원이 가고 있어요', '잠시만 기다려 주세요'] : ['도움이 끝났어요', s.screen === 'done' ? '번호를 꼭 챙겨 주세요' : s.screen === 'closed' ? '' : '이어서 주문하시면 돼요']
    k.set({help: now, ...(open ? {dialog: now ? {...open, title, text: text + '.'} : open.back ?? null} : {})})
    if (!open || !now) k.flash({title, text})
    k.clock.restart()
    k.say(text ? `${title}. ${text}.` : `${title}.`)
  }
}
