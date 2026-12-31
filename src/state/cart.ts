import {ApiError, newKey} from '../api'
import type {Cart, CartLine, CartStep, Selection} from '../api/schema'
import type {Kiosk} from './kiosk'
import {easy, holding, nameOf, slow, type Draft, type Undo} from './state'
import {count, howMany, josa, won} from './words'

export type Source = 'TOUCH' | 'KEYPAD' | 'VOICE'
type Step = CartStep | {op: 'UNDO'; undoOf: string} | {op: 'MANY'; commands: CartStep[]}
interface Changed {
  cart: Cart
  before: Cart
  actionId: string
}
const UNDO_MS = 7000
const EXPIRED = new Set(['SESSION_EXPIRED', 'NOT_FOUND'])

/** 담은 메뉴를 바꾸는 일. 값과 합계는 서버가 정하고, 바꾸는 것은 누른 차례대로 하나씩 보낸다 */
export class CartDesk {
  private line: Promise<unknown> = Promise.resolve()
  /** 보냈거나 차례를 기다리는 것이 몇 개인지 */
  waiting = 0
  private readonly k: Kiosk
  constructor(k: Kiosk) {
    this.k = k
  }

  /** 앞의 것이 끝난 뒤, 그때의 담은 메뉴를 보고 보낸다. 못 바꿨으면 null */
  send(make: (cart: Cart) => Step | null, actionId = newKey('act')): Promise<Changed | null> {
    const {k} = this, {visit, source} = k
    this.waiting++
    return this.alone(async () => {
      await k.handoffs.giveUp()
      const session = await k.open()
      if (!session || visit !== k.visit) return null
      // 카드를 기다리는 중이면 먼저 거둔다. 이미 읽었으면 바꾸지 않는다
      if (k.s.order && !(await k.payments.close('CART_CHANGED'))) return null
      const before = k.s.cart, step = make(before)
      if (!step || visit !== k.visit) return null
      try {
        const cart = await k.api.changeCart(before.cartId, {...step, actionId, expectedRevision: before.revision, source})
        if (visit !== k.visit) return null
        k.set({cart, order: null, undo: null, changed: k.s.changed.filter(d => cart.lines.some(l => l.lineId === d.lineId))})
        return {cart, before, actionId}
      } catch (e) {
        if (visit === k.visit) await this.failed(e, step)
        return null
      }
    }).catch(e => (console.error('담은 메뉴', e), null)).finally(() => this.waiting--)
  }
  /** 앞의 것이 끝난 뒤에 하고, 하는 동안 담은 메뉴를 바꾸지 못하게 한다 */
  alone<T>(job: () => Promise<T>): Promise<T> {
    const next = this.line.then(job)
    this.line = next.catch(() => {})
    return next
  }
  /** 서버의 말은 20개를 두고 적은 것이다. 그보다 적게 담는 메뉴면 그 수를 말한다 */
  private full(step: Step): boolean {
    const {k} = this, ids = (step.op === 'MANY' ? step.commands : [step]).flatMap(c => (c.op === 'ADD' ? c.lines : k.s.cart.lines.filter(l => 'lineId' in c && l.lineId === c.lineId)).map(l => l.itemId))
    const item = ids.flatMap(id => k.menu.item(id) ?? []).sort((a, b) => a.maxQuantity - b.maxQuantity)[0]
    if (!item || item.maxQuantity >= 20) return false
    const title = `${josa(nameOf(k.s, item), '은', '는')} ${item.maxQuantity}${item.unit || '개'}까지 담을 수 있어요`
    k.flash({title})
    k.say(title)
    return true
  }
  private async failed(e: unknown, step: Step): Promise<void> {
    const {k} = this, code = e instanceof ApiError ? e.code : ''
    if (EXPIRED.has(code)) return k.expired()
    if (code === 'CART_CHANGED') return this.reload()
    if (code === 'SOLD_OUT') {
      k.sorry(e)
      return k.reloadStock()
    }
    if (code === 'QUANTITY_LIMIT' && this.full(step)) return
    const group = code === 'OPTION_REQUIRED' && (e as ApiError).body.errors?.map(x => x.field.split('.').at(-1)!)[0]
    if (group && k.s.draft) k.look(group)
    k.sorry(e)
    if (code === 'UNDO_CONFLICT') {
      k.set({undo: null, screen: slow(k.s) ? 'more' : 'review'})
      await this.reload()
    }
  }
  /** 담은 메뉴를 서버에서 다시 읽는다 */
  async reload(): Promise<void> {
    const {k} = this, {visit} = k, {cartId} = k.s.cart
    if (!cartId) return
    try {
      const cart = await k.api.cart(cartId)
      if (visit === k.visit && k.s.cart.cartId === cartId) k.set({cart})
    } catch (e) {
      if (e instanceof ApiError && EXPIRED.has(e.code) && visit === k.visit && !k.s.busy && !['done', 'late', 'cash', 'void'].includes(k.s.screen)) k.expired()
    }
  }

  // ── 담기와 고치기 ──

  /** 담은 뒤에 보일 화면 */
  private settled(): void {
    const {k} = this, {s} = k
    const stay = ['menu', 'kinds', 'more', 'review'].includes(s.screen) ? s.screen : ['pay', 'card'].includes(s.screen) ? 'review' : s.level === 3 && s.screen === 'idle' ? 'kinds' : 'menu'
    k.set({draft: null, dialog: null, extras: false, question: 0, morePage: null, look: null, screen: slow(s) ? 'more' : stay})
  }
  private sum(): string {
    const {s} = this.k
    return easy(s) && s.cart.lines.length ? `지금까지 ${s.cart.itemCount}개 · ${won(s.cart.totalWon)}` : ''
  }
  async add(selections: Selection[], {actionId, spoken = false}: {actionId?: string; spoken?: boolean} = {}): Promise<boolean> {
    const {k} = this, {menu} = k, done = await this.send(() => ({op: 'ADD', lines: selections}), actionId)
    if (!done) return false
    const one = selections[0]!, item = menu.item(one.itemId)
    this.settled()
    if (!item) return true
    k.set({flown: {itemId: one.itemId, options: one.options}})
    const many = selections.length > 1, n = selections.reduce((a, l) => a + l.quantity, 0)
    const price = won(selections.reduce((a, l) => a + menu.unitPrice(menu.item(l.itemId) ?? item, l.options) * l.quantity, 0))
    const name = (id: string) => nameOf(k.s, menu.item(id) ?? item)
    const undo: Undo = {actionId: done.actionId, kind: 'add', amount: many ? '방금 담은 것' : howMany(n, item), itemId: many ? null : item.itemId, before: ''}
    k.set({undo})
    const names = [...new Set(selections.map(l => l.itemId))].map(name).join(', ')
    const title = many ? `${count(selections.length, '가지')} 담았어요` : `${menu.sizeOf(item, one.options)}${howMany(n, item)} 담았어요`
    if (!slow(k.s) || spoken) k.flash({
      item: {itemId: one.itemId, options: one.options}, title,
      text: many ? `${names} · ${price}` : [name(one.itemId), menu.describe(item, one.options, easy(k.s)), price].filter(Boolean).join(' · '),
      sum: this.sum(), ...(!many && menu.has(item) && done.cart.lastChange?.lineId ? {fix: done.cart.lastChange.lineId} : {}), undo: `${undo.amount} 빼기`,
    }, UNDO_MS)
    k.say(many ? `${names} 담았어요. ${price}이에요.` : `${item.easyName}, ${title}. ${price}이에요.`)
    return true
  }
  async edit(d: Draft & {lineId: string}): Promise<void> {
    const {k} = this, {menu} = k, item = menu.item(d.itemId)!, was = k.s.cart.lines.find(l => l.lineId === d.lineId)
    const done = await this.send(cart => {
      const l = cart.lines.find(x => x.lineId === d.lineId)
      if (!l) return null
      const set: CartStep = {op: 'SET_OPTIONS', lineId: d.lineId, options: d.options, ...(d.part && d.quantity < l.quantity ? {applyQuantity: d.quantity} : {})}
      return d.part || d.quantity === l.quantity ? set : {op: 'MANY', commands: [{op: 'SET_QUANTITY', lineId: d.lineId, quantity: d.quantity}, set]}
    })
    if (!done || !was) return
    k.set({draft: null, dialog: null, extras: false, question: 0, look: null, screen: d.back, undo: {actionId: done.actionId, kind: 'edit', amount: '', itemId: d.itemId, before: menu.describe(item, was.options, easy(k.s))}})
    const text = menu.describe(item, d.options, easy(k.s)), price = won(menu.unitPrice(item, d.options) * d.quantity), title = d.part ? '하나만 바꿨어요' : '바꿨어요'
    k.flash({item: {itemId: d.itemId, options: d.options}, title, text: `${text} · ${price}`, undo: '되돌리기'}, UNDO_MS)
    k.say(`${title}. ${item.easyName}, ${text}. ${price}이에요.`)
  }
  /** 말로 고친 것. 무엇이 바뀌었는지는 서버가 준 말을 쓴다 */
  async change(commands: CartStep[], label: string, actionId: string): Promise<boolean> {
    const {k} = this, done = await this.send(() => ({op: 'MANY', commands}), actionId)
    if (!done) return false
    const gone = done.cart.lines.length < done.before.lines.length
    k.set({dialog: null, draft: null, morePage: null, undo: {actionId, kind: gone ? 'drop' : 'edit', amount: '', itemId: null, before: ''}})
    this.reopen()
    k.flash({title: label, text: this.total(), undo: gone ? '다시 담기' : '되돌리기'}, UNDO_MS)
    return true
  }
  private total(): string {
    const {cart} = this.k.s
    return cart.lines.length ? `모두 ${cart.itemCount}개 · ${won(cart.totalWon)}` : ''
  }
  /** 결제 화면에서 메뉴가 바뀌면 주문 확인부터 다시 한다 */
  reopen(): void {
    const {k} = this
    if (['pay', 'card'].includes(k.s.screen)) k.set({screen: slow(k.s) ? 'more' : 'review'})
  }

  step(lineId: string, by: 1 | -1): void {
    const {k} = this
    k.set({toast: null, point: null})
    void this.send(cart => {
      const l = cart.lines.find(x => x.lineId === lineId), max = l && (k.menu.item(l.itemId)?.maxQuantity ?? 20), quantity = l ? l.quantity + by : 0
      // 빠르게 여러 번 눌렀을 때 마지막 하나까지 저절로 빠지지 않게 한다
      return l && quantity >= 1 && quantity <= max! ? {op: 'SET_QUANTITY', lineId, quantity} : null
    })
  }
  /** 묻지 않고 빼되, 무엇을 뺐는지 말하고 되돌릴 수 있게 한다 */
  async drop(lineId: string): Promise<void> {
    const {k} = this, l = k.s.cart.lines.find(x => x.lineId === lineId)
    if (!l) return
    const done = await this.send(cart => (cart.lines.some(x => x.lineId === lineId) ? {op: 'REMOVE', lineId} : null))
    if (done) this.dropped(`${josa(nameOf(k.s, l), '을', '를')} 뺐어요`, done.actionId)
  }
  async clear(): Promise<void> {
    if (!this.k.s.cart.lines.length) return
    const done = await this.send(cart => (cart.lines.length ? {op: 'CLEAR'} : null))
    if (done) this.dropped('담은 메뉴를 모두 뺐어요', done.actionId)
  }
  private dropped(title: string, actionId: string): void {
    const {k} = this
    k.set({dialog: null, morePage: null, undo: {actionId, kind: 'drop', amount: '', itemId: null, before: ''}})
    this.reopen()
    k.flash({title, text: this.total(), undo: '다시 담기'}, UNDO_MS)
    k.say(`${title}. 잘못 누르셨으면 다시 담기를 누르세요.`)
  }
  async undo(undoOf = this.k.s.undo?.actionId, actionId?: string): Promise<boolean> {
    const {k} = this, u = k.s.undo
    if (!undoOf) return false
    k.set({undo: null, toast: null})
    const done = await this.send(() => ({op: 'UNDO', undoOf}), actionId)
    if (!done) return false
    const mine = u?.actionId === undoOf ? u : null, item = mine?.itemId ? k.menu.item(mine.itemId) : undefined, {cart} = k.s
    const rest = item ? cart.lines.reduce((n, l) => n + (l.itemId === item.itemId ? l.quantity : 0), 0) : 0
    const title = mine?.kind === 'add' ? `${mine.amount}${mine.itemId ? '' : '을'} 뺐어요` : mine?.kind === 'drop' ? '다시 담았어요' : '원래대로 되돌렸어요'
    const text = mine?.kind === 'add' && rest && item ? `${item.easyName} ${howMany(rest, item)} 남았어요` : mine?.kind === 'edit' && mine.before ? mine.before : this.total()
    k.set({morePage: null, dialog: null})
    this.reopen()
    if (slow(k.s) && !cart.lines.length && k.s.screen !== 'more') k.set({screen: 'kinds'})
    k.flash({title, text}, 4000)
    k.say(`${title}. ${text}`)
    return true
  }

  // ── 품절 ──

  /** 담은 것 가운데 다 팔린 것을 처리한다. 메뉴면 줄을 빼고, 꼭 고를 것이면 다시 묻고, 안 골라도 되는 것이면 그것만 뺀다 */
  async sweep(): Promise<void> {
    const {k} = this, {s} = k
    if (holding(s) || s.screen === 'done' || s.screen === 'void') return
    const {menu} = k, {sold} = s, d = s.draft && menu.item(s.draft.itemId)
    if (d && menu.soldOut(sold, d)) {
      k.set({draft: null, dialog: null, screen: slow(s) ? 'kinds' : 'menu'})
      k.flash({title: `${josa(nameOf(s, d), '이', '가')} 방금 다 팔렸어요`, text: '다른 메뉴를 골라 주세요'})
    } else if (d && s.draft) k.set({draft: {...s.draft, options: menu.without(d, s.draft.options, sold).options}})

    const gone = s.cart.lines.filter(l => !menu.item(l.itemId) || menu.soldOut(sold, l))
    const trimmed = s.cart.lines.flatMap(l => {
      const item = menu.item(l.itemId), r = item && !gone.includes(l) && menu.without(item, l.options, sold)
      return r && r.lost.length ? [{l, ...r}] : []
    })
    const commands: CartStep[] = [...gone.map((l): CartStep => ({op: 'REMOVE', lineId: l.lineId})), ...trimmed.map(({l, options}): CartStep => ({op: 'SET_OPTIONS', lineId: l.lineId, options}))]
    if (commands.length && (await this.send(() => ({op: 'MANY', commands})))) {
      this.reopen()
      if (gone.length) {
        const l = gone[0]!, [what, why] = menu.item(l.itemId) ? [josa(l.easyName, '이', '가'), '방금 다 팔렸어요'] : [josa(l.easyName, '은', '는'), '이제 팔지 않아요']
        k.set({dialog: {k: 'msg', title: `${what}\n${why}`, text: '담은 메뉴에서 뺐어요. 다른 메뉴를 골라 주세요.', no: '알겠어요'}, toast: null})
        k.say(`${what} ${why}. 담은 메뉴에서 뺐어요.`)
      } else {
        const what = josa([...new Set(trimmed.flatMap(t => t.lost.map(o => (easy(s) ? o.easyName : o.name))))].join(', '), '이', '가')
        k.flash({title: `${what} 방금 다 팔렸어요`, text: '그것만 빼고 메뉴는 그대로 두었어요'}, UNDO_MS)
        k.say(`${what} 방금 다 팔렸어요. 그것만 뺐어요.`)
      }
      if (gone.length) return
    }
    if (k.s.screen !== 'option') await this.again()
  }
  /** 다시 골라야 하는 줄이 있으면 묻고 true */
  async again(): Promise<boolean> {
    const {k} = this, find = () => k.s.cart.lines.flatMap(l => {
      const item = k.menu.item(l.itemId), hit = item && k.menu.gone(k.s.sold, item, l.options)[0]
      return hit ? [{l, item, hit}] : []
    })[0]
    if (!find()) return false
    if (k.s.order && !(await k.payments.close('CART_CHANGED'))) return true
    const found = find()
    if (!found) return false
    this.askAgain(found.l, found.hit[0].easyName.replace('세트 ', ''), easy(k.s) ? found.hit[1].easyName : found.hit[1].name)
    return true
  }
  private askAgain(l: CartLine, group: string, option: string): void {
    const {k} = this, what = josa(option, '이', '가'), text = `${nameOf(k.s, l)}의 ${josa(group, '을', '를')} 다시 골라 주세요. 나머지는 그대로 있어요.`
    k.set({
      order: null, undo: null, toast: null, screen: slow(k.s) ? 'more' : 'review',
      dialog: {k: 'msg', title: `${what}\n방금 다 팔렸어요`, text, no: '이 메뉴 빼기', onNo: {a: 'del', v: l.lineId}, yes: '다시 고르기', onYes: {a: 'refix', v: l.lineId}},
    })
    k.say(`${what} 방금 다 팔렸어요. ${text}`)
  }
}
