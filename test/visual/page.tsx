import {createRoot} from 'react-dom/client'
import type {Cart, Catalog, Layout, Options, VoiceResult} from '../../src/api/schema'
import {Menu} from '../../src/state/menu'
import {START, type Dialog, type Level, type Screen, type State} from '../../src/state/state'
import {Store} from '../../src/state/store'
import {Stage} from '../../src/ui/Stage'
import '../../src/styles/kiosk.css'
import '../../src/styles/app.css'

/** 시안의 상태(window.Kiosk.S)에서 견줄 때 쓰는 것만. tools/compare.mjs 가 꺼내 보낸다 */
export interface MockState {
  store: string
  level: Level
  screen: Screen
  cat: number
  page: number
  per: number
  kp: number
  mp: number | null
  qi: number
  more: boolean
  low: boolean
  hc: boolean
  read: boolean
  cam: boolean
  nfc: boolean
  busy: boolean
  off: boolean
  dine: string
  no: number
  take: 'card' | 'paper' | 'end' | null
  nag: boolean
  cash: boolean
  phone: boolean
  brought: boolean
  help: 'new' | 'coming' | null
  heard: string
  mic: boolean
  said: string
  sold: string[]
  cart: Array<[string, Record<string, string | string[]>, number]>
  draft: {item: string; sel: Record<string, string | string[]>; chosen: string[] | null; qty: number; edit: number; part: boolean} | null
  dlg: {k: string; title: string; text: string; no: string; yes: string; soft: boolean; time: boolean; help: boolean; staff: boolean; note: string; item: string; sel: Record<string, string | string[]>; qty: number; group: string; known: string[]; lines: number[]; line: number} | null
  toast: {item: string; sel: Record<string, string | string[]>; b: string; s: string; sum: string; fix: boolean; un: string} | null
}

const seeds = import.meta.glob<Catalog & {layout: Layout}>('../../contracts/seed/*.json', {eager: true, import: 'default'})
const root = createRoot(document.getElementById('app')!), clock = new Store({left: 120})

const toOptions = (sel: MockState['cart'][number][1]): Options => Object.fromEntries(Object.entries(sel).map(([g, v]) => [g, [v].flat()]))

function show(m: MockState): void {
  const seed = structuredClone(seeds[`../../contracts/seed/${m.store}.json`]!)
  for (const p of seed.photos) [p.url400, p.url1200] = [`/${p.url400}`, `/${p.url1200}`]
  const menu = new Menu(seed), all = (id: string) => menu.item(id)!
  const lines = m.cart.map(([id, sel, quantity], n) => {
    const item = all(id), options = menu.clean(item, toOptions(sel)), unitPriceWon = menu.unitPrice(item, options)
    return {lineId: String(n + 1), itemId: id, name: item.name, easyName: item.easyName, options, optionLabels: [], easyOptionLabels: [], quantity, unitPriceWon, lineAmountWon: unitPriceWon * quantity}
  })
  const fulfillment = m.dine ? (m.dine === '포장' ? 'TAKEOUT' : 'DINE_IN') : null, itemCount = lines.reduce((n, l) => n + l.quantity, 0), totalWon = lines.reduce((n, l) => n + l.lineAmountWon, 0)
  const cart = {cartId: 'c', storeId: m.store, revision: 1, fulfillment, lines, itemCount, totalWon, lastChange: null, lockedByHandoffId: null} as unknown as Cart
  const chosen = (d: NonNullable<MockState['draft']>): Options => {
    const item = all(d.item), o = toOptions(d.sel), need = menu.groups(item, o).filter(g => g.min).map(g => g.groupId)
    return Object.fromEntries(Object.entries(o).filter(([g]) => !d.chosen || !need.includes(g) || d.chosen.includes(g)))
  }
  const s: State = {
    ...START, phase: 'ready', menu, layout: seed.layout, sold: new Set(m.sold), caps: {...START.caps, voice: true, handoff: true, handoffWays: ['NFC', 'QR'], camera: true},
    hardware: {card: true, printer: 'READY', nfc: m.nfc, qr: !m.nfc, voice: true}, camera: {level: true, qr: false}, cameraOn: m.cam,
    screen: m.screen, level: m.level, base: m.level, low: m.low, contrast: m.hc, read: m.read, offline: m.off,
    category: m.cat, itemAt: m.page * (m.per || 1), kindPage: m.kp, morePage: m.mp, cart, question: m.qi, extras: m.more,
    draft: m.draft && {itemId: m.draft.item, options: chosen(m.draft), quantity: m.draft.qty, lineId: m.draft.edit ? String(m.draft.edit) : null, part: m.draft.part, back: 'menu'},
    dialog: m.dlg && toDialog(m.dlg), hearing: m.mic ? 'LISTENING' : 'OFF', live: m.said, heard: m.heard,
    toast: m.toast && {...(m.toast.item ? {item: {itemId: m.toast.item, options: toOptions(m.toast.sel)}} : {}), title: m.toast.b, text: m.toast.s, sum: m.toast.sum, ...(m.toast.fix ? {fix: '1'} : {}), ...(m.toast.un ? {undo: m.toast.un} : {})},
    order: ['done', 'void'].includes(m.screen) ? ({totalWon, fulfillment, ticket: {number: m.no, counter: '2번 창구'}, refund: {status: 'SUCCEEDED'}} as State['order']) : null,
    busy: m.busy, take: m.take === 'end' ? null : m.take, nag: m.nag, cash: m.cash, phone: m.phone, brought: m.brought, help: m.help,
  }
  clock.set({left: 120})
  root.render(<Stage key={Math.random()} view={{s, menu, clock}} onAct={() => {}} />)

  function toDialog(d: NonNullable<MockState['dlg']>): Dialog {
    const item = d.item ? all(d.item) : undefined, options = toOptions(d.sel)
    switch (d.k) {
      case 'ask': {
        const g = menu.groups(item!, options).find(x => x.groupId === d.group)!
        const known = menu.groups(item!, options).flatMap(x => x.options.filter(o => d.known.includes(o.optionId) && options[x.groupId]?.includes(o.optionId)).map(o => o.easyName))
        return {k: 'ask', q: {question: g.question ?? '', easyName: [item!.easyName, ...known].join(' · '), options: g.options.map(o => ({...o, soldOut: false}))} as unknown as Extract<VoiceResult, {next: 'ASK'}>}
      }
      case 'alt': return {k: 'alt', q: {title: d.title, difference: d.note, line: {selection: {itemId: d.item, options, quantity: d.qty}, label: item!.easyName, detail: menu.describe(item!, options), lineAmountWon: menu.unitPrice(item!, options) * d.qty}} as unknown as Extract<VoiceResult, {next: 'OFFER'}>}
      case 'info': return {k: 'info', title: d.title, text: d.text, items: [], add: item ? {itemId: d.item, options, quantity: d.qty} : null, staff: d.staff, asked: '', back: null, question: null, lines: d.lines.map(String)}
      case 'howmany': return {k: 'howmany', lineId: String(d.line)}
      case 'dine': return {k: 'dine', then: null}
      case 'msg': return {k: 'msg', title: d.title, text: d.text, no: d.no || '닫기', ...(d.yes ? {yes: d.yes} : {}), soft: d.soft, time: d.time, help: d.help}
      default: return {k: d.k as 'levels' | 'cash'}
    }
  }
}
declare global {
  interface Window {
    show(m: MockState): void
  }
}
window.show = show
