import type {Capabilities, Cart, Layout, LineDiff, Options, Order, Timers, VoiceResult} from '../api/schema'
import type {Menu} from './menu'

export type Level = 1 | 2 | 3 | 4
/** contracts/states.json 의 kioskScreen. offline 은 덮는 화면이라 `offline` 값으로 따로 둔다 */
export type Screen = 'idle' | 'kinds' | 'menu' | 'option' | 'more' | 'review' | 'pay' | 'card' | 'cash' | 'fail' | 'late' | 'done' | 'void' | 'closed'
export type Fulfillment = 'DINE_IN' | 'TAKEOUT'
export type VoiceAsk = Extract<VoiceResult, {next: 'ASK'}>
export type VoiceOffer = Extract<VoiceResult, {next: 'OFFER'}>
/** “어떤 메뉴로 드릴까요?” 알림(TELL)으로 오지만, 대답할 때까지 남는 물음이다 */
export type VoiceWhich = Extract<VoiceResult, {next: 'TELL'}> & {questionId: string; items: string[]}

export interface Draft {
  itemId: string
  /** 손님이 고른 것만. 아직 안 고른 필수 묶음은 비어 있다 */
  options: Options
  quantity: number
  /** 담은 줄을 고치는 중이면 그 줄 */
  lineId: string | null
  /** 여러 개 가운데 하나만 바꾼다 */
  part: boolean
  back: Screen
}

/** 누르면 하는 일. 화면의 단추(data-a)와 키패드가 같은 이름을 쓴다 */
export interface Act {
  a: string
  v?: string
}

export type Dialog =
  | {k: 'ask'; q: VoiceAsk}
  | {k: 'alt'; q: VoiceOffer}
  | {k: 'which'; q: VoiceWhich}
  | {k: 'info'; title: string; text: string; items: string[]; add: {itemId: string; options: Options; quantity: number} | null; staff: boolean; asked: string; back: Dialog | null
    /** 이어서 하는 말을 알아듣는 데 쓰는 번호. 없으면 그냥 알림이다 */
    question: string | null
    /** “어떤 메뉴를 뺄까요?”일 때 고를 수 있는 담은 줄 */
    lines: string[]}
  | {k: 'levels'}
  | {k: 'dine'; then: 'pay' | 'card' | null}
  | {k: 'cash'}
  | {k: 'howmany'; lineId: string}
  | {k: 'msg'; title: string; text: string; no: string; onNo?: Act; yes?: string; onYes?: Act; soft?: boolean; time?: boolean; help?: boolean; tap?: boolean; about?: 'card' | 'terminal'; back?: Dialog | null}

/** 아직 답하지 않은 물음. 값을 알려 주는 창이나 직원을 부른 창이 그 위에 떠 있어도 찾는다 */
export const asking = (d: Dialog | null): Extract<Dialog, {q: unknown}> | null => !d ? null : 'q' in d ? d : 'back' in d ? asking(d.back ?? null) : null

export interface Toast {
  item?: {itemId: string; options: Options}
  title: string
  text?: string
  sum?: string
  /** ‘바꾸기’가 가리키는 줄 */
  fix?: string
  undo?: string
}

/** 방금 한 일 하나. 되돌리기는 이것만 되돌린다 */
export interface Undo {
  actionId: string
  kind: 'add' | 'edit' | 'drop'
  /** ‘한 잔’처럼 담은 수. ‘한 잔 빼기’ */
  amount: string
  itemId: string | null
  before: string
}

export interface Hardware {
  card: boolean
  printer: 'READY' | 'PAPER_LOW' | 'PAPER_OUT' | 'ERROR' | 'NONE'
  nfc: boolean
  qr: boolean
  voice: boolean
}

export interface State {
  /** start: 메뉴판을 받는 중, register: 등록 번호를 기다리는 중 */
  phase: 'start' | 'register' | 'ready'
  registerError: string
  menu: Menu | null
  layout: Layout | null
  sold: ReadonlySet<string>
  caps: Capabilities
  timers: Timers
  hardware: Hardware
  /** 카메라로 하는 일. 카메라가 없거나 매장이 껐으면 둘 다 false */
  camera: {level: boolean; qr: boolean}
  /** 손님이 카메라를 쓰게 두었다 */
  cameraOn: boolean

  screen: Screen
  level: Level
  base: Level
  low: boolean
  contrast: boolean
  /** 이어폰을 꽂아 소리로 안내하는 중 */
  read: boolean
  offline: boolean
  /** 주문을 받지 않을 때 손님에게 할 말. 받으면 null. 주문하던 손님은 끝까지 하므로 화면은 첫 화면일 때만 바뀐다 */
  closed: string | null
  /** 서버가 이 기기를 더는 받지 않는다(끊은 기기, 지원이 끝난 판) */
  blocked: boolean

  category: number
  /** 이 쪽의 첫 메뉴가 몇 번째인지. 한 쪽에 몇 개인지는 화면 크기가 정한다 */
  itemAt: number
  kindPage: number
  /** null 이면 마지막 쪽 */
  morePage: number | null
  cart: Cart
  draft: Draft | null
  /** ‘천천히’에서 몇 번째 질문인지 */
  question: number
  /** 안 골라도 되는 것을 펼쳤다 */
  extras: boolean
  undo: Undo | null
  changed: LineDiff[]
  /** 테두리를 쳐서 알릴 묶음. n 은 다시 눌렀을 때도 또 보이게 한다 */
  look: {groupId: string; n: number} | null

  dialog: Dialog | null
  toast: Toast | null
  /** 다음에 누를 단추를 가리키는 말 */
  point: string | null
  /** 방금 담아서 담은 곳으로 날아가는 메뉴 */
  flown: {itemId: string; options: Options} | null
  /** 되묻는 창에 적는, 방금 알아들은 말 */
  heard: string
  /** 말하는 동안 바로바로 받아 적는 글 */
  live: string
  hearing: 'LISTENING' | 'HEARING' | 'WRITING' | 'OFF'

  order: Order | null
  /** 카드를 읽고 답을 기다린다 */
  busy: boolean
  /** 승인됐는지 아직 모른다 */
  unknown: boolean
  /** 확인이 5분을 넘어 직원을 불렀다 */
  waitedLong: boolean
  take: 'card' | 'paper' | null
  /** 앞 손님의 카드가 꽂혀 있다. 뺄 때까지 카드로 결제하지 않는다 */
  leftCard: boolean
  nag: boolean
  noPaper: boolean
  cash: boolean
  phone: boolean
  brought: boolean
  help: 'new' | 'coming' | null
}

export const NO_CART: Cart = {cartId: '', storeId: '', revision: 0, fulfillment: null, lines: [], itemCount: 0, totalWon: 0, lastChange: null, lockedByHandoffId: null}

export const START: State = {
  phase: 'start', registerError: '', menu: null, layout: null, sold: new Set(),
  caps: {voice: false, handoff: false, handoffWays: [], camera: false, newLayout: true, preorder: false, appPayment: false, cash: true},
  timers: {idleSec: 120, idleWarnSec: 20, cardWaitSec: 60, cardHelpSec: 20, resultWaitSec: 30, doneSec: 15, doneUntakenSec: 20, doneReadAloudSec: 45, cardLeftRemindSec: 4, cardLeftStaffSec: 15, handoffSec: 60},
  hardware: {card: false, printer: 'NONE', nfc: false, qr: false, voice: false},
  camera: {level: false, qr: false}, cameraOn: true,
  screen: 'idle', level: 1, base: 1, low: false, contrast: false, read: false, offline: false, closed: null, blocked: false,
  category: 0, itemAt: 0, kindPage: 0, morePage: null, cart: NO_CART, draft: null, question: 0, extras: false, undo: null, changed: [], look: null,
  dialog: null, toast: null, point: null, flown: null, heard: '', live: '', hearing: 'OFF',
  order: null, busy: false, unknown: false, waitedLong: false, take: null, leftCard: false, nag: false, noPaper: false, cash: false, phone: false, brought: false, help: null,
}

/** 다음 손님을 위해 지우는 것. 직원을 부른 것은 직원 화면에만 남는다 */
export const cleared = (s: State): Partial<State> => ({
  screen: s.closed ? 'closed' : 'idle', level: s.read ? 4 : s.base, low: false, contrast: false, cameraOn: true,
  category: 0, itemAt: 0, kindPage: 0, morePage: null, cart: NO_CART, draft: null, question: 0, extras: false, undo: null, changed: [], look: null,
  dialog: null, toast: null, point: null, flown: null, heard: '', live: '', hearing: 'OFF',
  order: null, busy: false, unknown: false, waitedLong: false, take: null, nag: false, noPaper: false, cash: false, phone: false, brought: false, help: null,
})

export const ASK_STAFF = '계산대에서 도와드릴게요.'
export const easy = (s: State) => s.level > 1
/** 메뉴는 ‘크게’부터, 선택지는 ‘편안하게’부터 쉬운 이름으로 부른다 */
export const nameOf = (s: State, i: {name: string; easyName: string}) => (s.level > 2 ? i.easyName : i.name)
export const slow = (s: State) => s.level === 4
export const firstScreen = (s: State): Screen => (s.level > 2 ? 'kinds' : 'menu')
/** 주문하는 손님이 없는 화면 */
export const atHome = (s: State) => s.screen === 'idle' || s.screen === 'closed'
/** 카드를 받는 화면. 여기가 아니면 어떤 까닭으로도 카드 결제를 열지 않는다 */
export const takesCard = (s: State) => (s.screen === 'pay' || s.screen === 'card') && s.dialog?.k !== 'cash' && !s.offline
/** 여기서 주문할 수 없다고 하는 화면인지. 서버와 끊겨도 이미 결제한 화면은 가리지 않는다 */
export const isCut = (s: State) => (s.offline || s.blocked || s.screen === 'closed') && !s.busy && !['done', 'late', 'void'].includes(s.screen)
/** 낼 돈. 주문을 만든 뒤에는 주문에 굳힌 금액이다 */
export const amount = (s: State) => s.order?.totalWon ?? s.cart.totalWon
/** 끊겨 있으면 그 사이에 열었는지 모르므로 여는 때를 말하지 않는다 */
export const cutWords = (s: State) => (s.screen === 'closed' && !s.offline && !s.blocked && s.closed) || ASK_STAFF
export const canPhone = (s: State) => s.caps.handoff && (s.hardware.nfc || s.hardware.qr)
export const canTalk = (s: State) => s.caps.voice && s.hardware.voice
/** 다른 일을 받지 않는 까닭. 승인 중이거나 챙길 것이 남았으면 주문을 바꾸지 못한다 */
export function holding(s: State): string {
  if (s.busy) return '결제하고 있어요. 카드를 그대로 두세요.'
  if (s.screen === 'late') return s.unknown ? '결제를 확인하고 있어요. 다시 결제하지 마세요.' : '결제는 됐어요. 매장에 주문을 넣고 있으니 잠시만 기다려 주세요.'
  if (s.screen === 'cash') return '직원이 현금을 받으러 가고 있어요. 바꾸실 게 있으면 직원에게 말씀해 주세요.'
  if ((s.screen === 'done' || s.screen === 'fail') && s.take) return s.take === 'card' ? '카드를 먼저 빼 주세요.' : '번호표를 먼저 뽑아 주세요.'
  return ''
}
