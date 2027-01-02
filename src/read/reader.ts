import type {BridgeEvents} from '../bridge/messages'
import {kindOrder, kindsPerPage} from '../screens/Kinds'
import {priceText} from '../screens/Grid'
import type {Kiosk} from '../state/kiosk'
import {amount, cutWords, holding, isCut, type State} from '../state/state'
import {howMany, toward, won} from '../state/words'

export interface Voice {
  ready(): Promise<boolean>
  say(text: string): Promise<boolean>
  hush(): void
}
interface Entry {
  a: string
  v?: string
  say: string
  /** 여러 쪽으로 나뉜 것은 읽는 곳으로 화면이 따라 넘어간다 */
  show?: Partial<State>
}
type Key = BridgeEvents['keypad.pressed']['key']

const HELLO = '소리로 안내할게요. 위아래 단추로 옮기고 가운데 단추로 고르세요.'
const flat = (t: string | null | undefined) => (t ?? '').replace(/\s*\n\s*/g, ' ').replace(/[›←→↓“”]/g, '').replace(/\s+/g, ' ').trim()
const dot = (t: string | null | undefined) => {
  const f = flat(t)
  return f && !/[.?!]$/.test(f) ? f + '.' : f
}
const join = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(' ')

/**
 * 화면을 보거나 누르지 않고 키패드로 주문한다. 이어폰을 꽂았을 때만 말한다.
 * 화면 제목 → 지금 항목 → 몇 개 중 몇 번째 순서로 읽고, 읽는 곳에 테두리를 친다.
 */
export class Reader {
  private at = 0
  private seen = ''
  private said: string[] = []
  private hello = false
  private force = false
  /** 앞 화면으로 돌아갔을 때 이어서 읽을 자리 */
  private keep: Record<string, number> = {}
  private full = ''
  private timer: ReturnType<typeof setTimeout> | undefined
  private readonly k: Kiosk
  private readonly voice: Voice
  constructor(k: Kiosk, voice: Voice) {
    this.k = k
    this.voice = voice
  }
  private get root(): Element | null {
    return document.getElementById('k')
  }
  private get box(): Element | null {
    return this.root?.querySelector('.dlg') ?? this.root?.querySelector('.main') ?? null
  }
  on(): void {
    this.seen = ''
    this.said = []
    this.hello = true
    this.tell()
  }
  off(): void {
    clearTimeout(this.timer)
    this.said = []
    this.voice.hush()
    this.mark(null)
  }
  say(text: string): void {
    if (!this.k.s.read) return
    this.said.push(dot(text))
    this.tell()
  }

  // ── 무엇을 어떤 순서로 읽을지 ──

  private label(e: HTMLElement): string {
    const {k} = this, {s} = k, {a = '', v} = e.dataset
    const draft = v === 'draft' && s.draft ? {itemId: s.draft.itemId, quantity: s.draft.quantity, won: k.menu.unitPrice(k.menu.item(s.draft.itemId)!, s.draft.options) * s.draft.quantity} : null
    const cart = s.cart.lines.find(x => x.lineId === v), l = draft ?? (cart && {itemId: cart.itemId, quantity: cart.quantity, won: cart.lineAmountWon}), item = l && k.menu.item(l.itemId)
    if (item && l && ['inc', 'dec', 'fix'].includes(a)) return a === 'fix' ? `${item.easyName} 바꾸기` : `${draft ? '' : item.easyName + ' '}${a === 'inc' ? '하나 더' : '하나 빼기'}. 지금 ${howMany(l.quantity, item)}, ${won(l.won)}`
    if (a === 'review') return `결제하기. 담은 메뉴 ${s.cart.itemCount}개, ${won(s.cart.totalWon)}`
    const parts = [...e.querySelectorAll('b,small,.price')].map(x => flat(x.textContent)).filter(Boolean)
    // 컵은 사진 대신 말로 크기를 견준다
    const cups = a === 'ans' && e.closest('.cups') ? [...e.parentElement!.children].filter(x => (x as HTMLElement).dataset['a'] === 'ans') : []
    if (cups.length === 2 && parts.length) parts.splice(1, 0, e === cups[0] ? '둘 중 작은 컵' : '둘 중 큰 컵')
    const said = (parts.length && e.classList.contains('r')) || e.closest('.pk3') ? parts.join(', ') : e.getAttribute('aria-label') ?? flat(e.textContent)
    return a === 'opt' && e.getAttribute('aria-pressed') === 'true' ? said + ', 골랐어요' : said
  }
  /** 화면에 있는 단추. 다음에 할 일 → 수량 → 나머지. 도구 줄은 읽지 않는다 */
  private buttons(): Entry[] {
    const all = [...(this.box?.querySelectorAll<HTMLButtonElement>('[data-a]') ?? [])]
      .filter(b => !b.disabled && b.getClientRects().length && getComputedStyle(b).visibility !== 'hidden' && b.dataset['a'] !== 'below' && !b.closest('.util,.top3,.pager,.quick,.head,.fine,.ear'))
    const rank = (b: HTMLElement) => (b.hasAttribute('data-next') ? 0 : /^(inc|dec)$/.test(b.dataset['a']!) && b.dataset['v'] === 'draft' ? 1 : b.closest('.two,.bs') ? 2 : 3)
    return all.map((b, n) => ({b, n, r: rank(b)})).sort((x, y) => x.r - y.r || x.n - y.n)
      .map(({b}) => ({a: b.dataset['a']!, say: this.label(b), ...(b.dataset['v'] === undefined ? {} : {v: b.dataset['v']})}))
  }
  /** 세 개씩 나뉜 메뉴도 끝까지 이어서 읽는다 */
  private list(): Entry[] {
    const {k} = this, {s} = k, cats = k.menu.categories
    if (isCut(s) || s.level !== 4 || s.dialog) return this.buttons()
    if (s.screen === 'kinds') return kindOrder(cats.length).map((i, n): Entry => ({a: 'cat', v: String(i), say: `${cats[i]!.easyName}, ${cats[i]!.items.length}가지`, show: {kindPage: Math.floor(n / kindsPerPage(s.low))}})).concat(this.buttons().filter(e => e.a !== 'cat'))
    if (s.screen === 'menu') return (cats[s.category]?.items ?? []).map((i, n) => {
      const sold = k.menu.soldOut(s.sold, i)
      return {a: sold ? 'so' : 'item', v: i.itemId, say: [i.easyName, k.menu.oldName(i), sold ? '오늘은 다 팔렸어요' : i.note ?? i.serving, !sold && priceText(i.priceWon, k.menu.varies(i), 4)].filter(Boolean).join(', ').replace(' · ', ', '), show: {itemAt: n}}
    })
    return this.buttons()
  }
  private title(): string {
    const {k} = this, {s} = k, d = s.dialog, money = won(amount(s)), card = s.take === 'card' ? ' 카드를 빼 주세요.' : '', no = s.order?.ticket?.number
    if (s.busy) return '결제하고 있어요. 카드를 빼지 마세요.'
    if (isCut(s)) return `지금은 여기서 주문할 수 없어요. ${cutWords(s)}${s.cart.lines.length ? ' 담은 메뉴는 그대로 있어요.' : ''}`
    if (d) switch (d.k) {
      case 'ask': return `${dot(d.q.question)} ${dot(d.q.easyName)}`
      case 'alt': return `${dot(d.q.title)} ${dot(d.q.difference)} ${dot(`${d.q.line.label} ${won(d.q.line.lineAmountWon)}`)}`
      case 'which': return `${dot(d.q.title)} ${dot(d.q.text)}`
      case 'levels': return '보기 편한 글자 크기를 고르세요.'
      case 'dine': return '어디서 드세요?'
      case 'cash': return `현금은 직원이 받아요. ${money}을 준비하고 여기서 기다려 주세요.`
      case 'howmany': return '몇 개를 바꿀까요?'
      default: return join(dot(d.title), dot(d.k === 'msg' && d.time ? `${k.clock.get().left}초 뒤에 처음 화면으로 돌아가요` : d.text))
    }
    switch (s.screen) {
      case 'closed': return '' // 위의 isCut 이 먼저 답한다
      case 'idle': return `${k.menu.catalog.name} ${k.menu.catalog.branch}이에요. 어디서 드세요?`
      case 'kinds': return '무엇을 드실래요?'
      case 'menu': return `${dot(k.menu.categories[s.category]?.easyName)} 어떤 걸로 드릴까요?`
      case 'option': {
        const item = s.draft && k.menu.item(s.draft.itemId), q = flat(this.root?.querySelector('.q')?.firstChild?.textContent)
        if (!item || !s.draft) return ''
        return /될까요/.test(q)
          ? `이렇게 드리면 될까요? ${item.easyName}, ${[k.menu.describe(item, s.draft.options).replace(/ · /g, ', '), howMany(s.draft.quantity, item), won(k.menu.unitPrice(item, s.draft.options) * s.draft.quantity)].filter(Boolean).join(', ')}.`
          : join(dot(item.easyName), dot(q))
      }
      case 'more': return s.cart.lines.length ? `더 드실 거 있으세요? 지금까지 ${s.cart.itemCount}개, ${money}이에요.` : '담은 메뉴가 없어요. 드실 메뉴를 골라 주세요.'
      case 'review': return s.cart.lines.length ? `이대로 주문할까요? 모두 ${s.cart.itemCount}개, ${money}이에요.` : '담은 메뉴가 없어요. 드실 메뉴를 골라 주세요.'
      case 'pay': return `${s.hardware.card ? '카드로' : '현금으로'} 내시겠어요? ${s.cart.fulfillment === 'TAKEOUT' ? '포장 주문이고, ' : s.cart.fulfillment ? '여기서 드시는 주문이고, ' : ''}내실 돈은 ${money}이에요.${s.hardware.card ? ' 카드를 바로 꽂으셔도 돼요.' : ''}`
      case 'card': return `${money}이에요. 카드를 꽂아 주세요. 카드 넣는 곳은 키패드 바로 아래 가운데예요.`
      case 'cash': return `직원이 현금을 받으러 와요. ${money}을 준비하시고 여기서 기다려 주세요.`
      case 'void': return `주문이 취소됐어요. 낸 돈 ${money}은 ${s.order?.refund?.status === 'SUCCEEDED' ? '돌려 드렸어요' : '직원이 돌려 드릴게요'}.`
      case 'fail': return `이 카드로는 결제가 안 됐어요. 돈은 나가지 않았고, 담은 메뉴는 그대로 있어요.${card}`
      case 'late': return s.unknown ? `결제를 확인하고 있어요. 다시 결제하지 마세요.${card || ' 확인되면 바로 알려 드릴게요.'}` : `결제는 됐어요. 매장에 주문을 넣고 있어요. 다시 결제하지 마세요.${card || ' 곧 번호를 알려 드릴게요.'}`
      case 'done':
        if (s.take === 'card') return `주문이 들어갔어요. 번호는 ${no}번이에요.${card}`
        if (s.take === 'paper') return `번호는 ${no}번이에요. 번호표를 뽑아 주세요. 카드 넣는 곳 오른쪽에 있어요.`
        return `번호는 ${no}번이에요. ${s.brought ? '음식이 나오면 직원이 가져다 드려요. 이 자리에서 기다려 주세요.' : `음식을 직원이 가져다 드릴 수 있어요. 직접 받으시려면 ${s.phone ? '휴대폰이 울릴 때' : '번호를 부를 때'} ${toward(s.order?.ticket?.counter ?? '카운터')} 오세요.`}`
    }
  }

  // ── 읽기 ──

  private mark(e: Entry | null): void {
    this.root?.querySelectorAll('.kf').forEach(x => x.classList.remove('kf'))
    if (!e) return
    const el = [...(this.box?.querySelectorAll<HTMLElement>(`[data-a="${e.a}"]`) ?? [])].find(x => x.dataset['v'] === e.v)
    el?.classList.add('kf')
    el?.scrollIntoView({block: 'nearest'})
  }
  /** 카드를 읽는 동안에는 단추를 읽지 않는다. “카드를 빼지 마세요” 다음에 “직원 부르기”가 들리면 시키는 말 같다 */
  private where(list: Entry[]): string {
    const e = list[this.at]
    return e && !this.k.s.busy ? dot(e.say) + (list.length > 1 ? ` ${list.length}개 중 ${this.at + 1}번째.` : '') : ''
  }
  private speak(text: string): void {
    void this.voice.say(flat(text).replace(/mL/g, '밀리리터'))
  }
  private show(e: Entry | undefined): void {
    const {k} = this, now = k.s as unknown as Record<string, unknown>
    if (e?.show && Object.entries(e.show).some(([key, v]) => now[key] !== v)) k.set(e.show)
  }
  private place(): string {
    const {s} = this.k, d = s.dialog
    return [s.screen, isCut(s) && cutWords(s), d?.k, d && 'title' in d ? d.title : d && 'q' in d ? d.q.questionId : '', s.screen === 'option' && `${s.question}${s.extras}`, s.screen === 'menu' && s.category, s.take, s.busy].join('|')
  }
  /** 화면이 바뀌면 제목과 첫 단추를, 그대로면 바뀐 말만 읽는다. 제목과 겹치는 말은 한 번만 한다 */
  tell(): void {
    if (!this.k.s.read) return
    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      const {s} = this.k
      if (!s.read || s.phase !== 'ready') return
      const list = this.list(), place = this.place(), turned = place !== this.seen, own = (['card', 'cash', 'done', 'fail', 'late', 'void'].includes(s.screen) && !s.dialog) || s.busy || isCut(s)
      if (turned) {
        this.seen = place
        this.at = Math.min(this.keep[place] ?? 0, Math.max(0, list.length - 1))
        this.keep = {}
      } else this.at = Math.min(this.at, Math.max(0, list.length - 1))
      const e = list[this.at], said = this.said.join(' '), title = this.title(), where = this.where(list)
      this.said = []
      this.show(e)
      this.mark(e ?? null)
      this.full = join(title, where)
      if (turned) this.speak(join(this.hello && HELLO, own ? '' : said, s.dialog && said ? '' : title, where))
      else if (said || this.force) this.speak(join(said, where))
      this.hello = this.force = false
    }, 40)
  }
  key(key: Key): void {
    const {k} = this, {s} = k
    if (key === 'STAFF') return k.act('staff', undefined, 'KEYPAD')
    if (!s.read) return
    k.clock.touched()
    const list = this.list()
    if (key === 'AGAIN') return this.speak(this.full || this.title())
    if (isCut(s)) return this.speak(this.title())
    if (holding(s) && !s.dialog) return this.speak(holding(s))
    if (key === 'BACK') return this.back()
    if (!list.length) return this.speak(this.title())
    this.at = Math.min(this.at, list.length - 1)
    if (key === 'OK') {
      this.force = true
      const e = list[this.at]!
      return k.act(e.a, e.v, 'KEYPAD')
    }
    this.at = (this.at + (key === 'DOWN' ? 1 : -1) + list.length) % list.length
    this.show(list[this.at])
    requestAnimationFrame(() => this.mark(list[this.at] ?? null))
    this.full = join(this.title(), this.where(list))
    this.speak(this.where(list))
  }
  private back(): void {
    const {k} = this, {s} = k, d = s.dialog
    this.keep = {}
    if (d) return k.act(d.k === 'ask' || d.k === 'which' ? 'askno' : d.k === 'alt' ? 'altno' : 'close', undefined, 'KEYPAD')
    if (s.screen === 'more') return k.act('kinds', undefined, 'KEYPAD')
    const b = this.root?.querySelector<HTMLElement>('.top3 .back')
    if (!b) return this.speak(this.title())
    // 앞 화면으로 돌아가면 방금 고르던 메뉴에서 이어서 읽는다
    if (s.screen === 'option' && !s.question && !s.extras && s.draft) {
      const n = (k.menu.categories[s.category]?.items ?? []).findIndex(i => i.itemId === s.draft!.itemId)
      if (n >= 0) this.keep[['menu', false, undefined, '', false, s.category, s.take, s.busy].join('|')] = n
    }
    k.act(b.dataset['a']!, b.dataset['v'], 'KEYPAD')
  }
}
