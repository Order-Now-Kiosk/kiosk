import {amount, cutWords} from '../state/state'
import {toward, won} from '../state/words'
import {Util} from '../ui/Frame'
import {Btn} from '../ui/parts'
import {T} from '../ui/Text'
import {useView} from '../ui/view'

const Pull = () => <p className="todo down1"><span><T>카드를 빼 주세요</T></span><i>↓</i></p>
const Finish = ({hidden}: {hidden?: boolean}) => <div className="two"><Btn a="reset" className="cta" style={{background: 'var(--ink)', visibility: hidden ? 'hidden' : undefined}}>마치기</Btn></div>

/** 번호는 계속 보여주고, 손으로 할 일은 한 번에 하나만 말한다. 카드 → 번호표 → 기다릴 곳 */
export function Done() {
  const {s, menu} = useView(), {take} = s, {number = 0, counter = null} = s.order?.ticket ?? {}, pickup = toward(counter ?? '카운터')
  const act = take && <p className={`todo ${take === 'card' ? 'down1' : take} ${s.nag ? 'nag' : ''}`}>
    <span><T>{take === 'paper' ? '오른쪽 아래에서\n번호표를 뽑아 주세요' : s.nag ? '카드가 아직 꽂혀 있어요' : '이제 카드를 빼 주세요'}</T></span><i>{take === 'paper' ? '↘' : '↓'}</i>
  </p>
  const ticket = <div className={`no ${take === 'card' ? 'sm' : ''}`}><small><T>주문 번호</T></small><b>{number}</b></div>
  const place = <p><T>{s.brought ? '음식이 나오면\n직원이 가져다 드려요.' : `${s.phone ? '준비되면 휴대폰이 울려요.' : `매장 번호판에 ${number}번이 뜨면`}\n${pickup} 오세요.`}</T></p>
  const keep = s.noPaper ? '번호를 기억하거나 사진을 찍어 주세요.' : s.phone || s.cash ? `번호는 ${s.phone ? '휴대폰' : '번호표'}에도 있어요.` : '번호표와 카드를 챙겨 주세요.'
  return <>
    <div className="done">
      <h1>{take === 'card' ? (s.cash ? null : <T>결제됐어요</T>) : <T>{s.order?.fulfillment === 'TAKEOUT' ? '포장 주문이 들어갔어요' : '주문이 들어갔어요'}</T>}</h1>
      {take === 'card' ? <>{act}{ticket}</> : <>{ticket}{act || place}</>}
      {!take && <p style={{fontSize: 44, color: 'var(--sub)'}}><T>{keep}</T>{!s.read && <><br /><T>화면은 그대로 두고 가셔도 돼요.</T></>}</p>}
    </div>
    {s.read && !take ? <div className="two rd">
      {s.brought ? <Btn a="num" next className="cta">번호 다시 듣기</Btn> : <><Btn a="bring" next className="cta">직원에게 가져다 달라고 하기</Btn><Btn a="num" className="ghost">번호 다시 듣기</Btn></>}
      <Btn a="reset" className="ghost">마치기</Btn>
    </div> : <Finish hidden={!!take} />}
    <Util end />
  </>
}

/** 돈이 나갔는지부터 말하고, 지금 할 일을 하나만 남긴다 */
export function Fail() {
  const {s} = useView()
  return <>
    <div className="done sad"><h1><T>{'이 카드로는\n결제가 안 됐어요'}</T></h1><p className="safe"><T>{`돈은 나가지 않았어요.\n담은 메뉴 ${s.cart.itemCount}개는 그대로 있어요.`}</T></p>{s.take === 'card' && <Pull />}</div>
    {s.take !== 'card' && <div className="two">{s.hardware.card && <Btn a="card" next className="cta">다른 카드로 다시 하기</Btn>}<Btn a="pay" next={!s.hardware.card} className="ghost">다른 방법으로 낼게요</Btn></div>}
    <Util end />
  </>
}

/** 매장이 아직 못 받았거나(결제는 됐다), 승인됐는지 아직 모를 때(unknown). 결제 단추는 하나도 없다 */
export function Late() {
  const {s} = useView(), wait = s.waitedLong ? '직원이 확인해 드릴게요.' : '곧 번호를 알려 드릴게요.'
  return <>
    <div className="done sad">
      <h1><T>{s.unknown ? '결제를\n확인하고 있어요' : '결제는 됐어요'}</T></h1><div className="load" aria-hidden="true"><i /><i /><i /></div>
      <p className="safe"><T>{s.unknown ? (s.waitedLong ? '직원이 확인해 드릴게요.\n다시 결제하지 마세요.' : '다시 결제하지 마세요.\n조금만 기다려 주세요.') : '매장에 주문을 넣고 있어요.\n다시 결제하지 마세요.'}</T></p>
      {s.take === 'card' ? <Pull /> : (!s.unknown || !s.waitedLong) && <p><T>{s.unknown ? '확인되면 바로 알려 드릴게요.' : wait}</T></p>}
    </div><Util end />
  </>
}

/** 기계가 현금을 받지 않으므로 직원이 온다 */
export function Cash() {
  const {s} = useView()
  return <>
    <div className="done sad"><h1><T>{'직원이 현금을\n받으러 와요'}</T></h1><p className="safe"><T>{`${won(amount(s))}을 준비하시고\n여기서 기다려 주세요.`}</T></p><p><T>{`${s.help === 'coming' ? '직원이 오고 있어요.' : '직원에게 알렸어요.'}\n담은 메뉴는 그대로 있어요.`}</T></p></div>
    <div className="two"><Btn a="cashno" className="ghost">{s.hardware.card ? '카드로 낼게요' : '다른 방법으로 낼게요'}</Btn></div><Util end />
  </>
}

export function Offline() {
  const {s} = useView(), n = s.cart.itemCount
  return <><div className="done sad"><h1><T>{'지금은 여기서\n주문할 수 없어요'}</T></h1><p className="safe"><T>{cutWords(s)}</T></p>{n > 0 && <p><T>{`담은 메뉴 ${n}개는 그대로 있어요.\n연결되면 이어서 하실 수 있어요.`}</T></p>}</div><Util end /></>
}

export function Voided() {
  const {s} = useView()
  return <><div className="done sad"><h1><T>주문이 취소됐어요</T></h1><p className="safe"><T>{`낸 돈 ${won(amount(s))}은\n${s.order?.refund?.status === 'SUCCEEDED' ? '돌려 드렸어요.' : '직원이 돌려 드릴게요.'}`}</T></p><p><T>{'다시 주문하시려면\n처음 화면에서 골라 주세요.'}</T></p></div><Finish /><Util end /></>
}
