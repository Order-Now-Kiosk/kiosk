import type {CartLine} from '../api/schema'
import {easy} from '../state/state'
import {josa, placeOf, won} from '../state/words'
import {Head, Top, usePlace, Util} from '../ui/Frame'
import {Art, Btn, Qty} from '../ui/parts'
import {T} from '../ui/Text'
import {useView} from '../ui/view'

function Line({l}: {l: CartLine}) {
  const {s, menu} = useView(), item = menu.item(l.itemId), big = easy(s)
  if (!item) return null
  const {main, mods} = menu.parts(item, l.options, big), gone = menu.gone(s.sold, item, l.options)[0], change = s.changed.find(c => c.lineId === l.lineId)
  return <div className="ln">
    <Art item={item} options={l.options} />
    <div>
      <b><T>{s.level > 2 ? item.easyName : item.name}</T></b>
      {main && <small><T>{main}</T></small>}{mods && <small className="md"><T>{mods}</T></small>}
      {change?.reason === 'PRICE_CHANGED' && <small className="gone"><T>{`값이 ${won(change.beforeWon)}에서 ${won(change.afterWon ?? l.lineAmountWon)}으로 바뀌었어요`}</T></small>}
      {gone
        ? <><small className="gone"><T>{`${josa(big ? gone[1].easyName : gone[1].name, '이', '가')} 다 팔렸어요`}</T></small><Btn a="refix" v={l.lineId} className="fix re">{`${gone[0].easyName.replace('세트 ', '')} 다시 고르기`}</Btn></>
        : menu.has(item) && <Btn a="fix" v={l.lineId} className="fix">{menu.fixName(item)}</Btn>}
    </div>
    <div className="rt"><Qty id={l.lineId} n={l.quantity} max={item.maxQuantity} min={0} unit={big ? item.unit || '개' : ''} /><span className="price">{won(l.lineAmountWon)}</span></div>
  </div>
}

/** 다 빼도 다른 화면으로 보내지 않는다 */
export function Empty() {
  const {s} = useView()
  return <>
    {s.level < 3 ? <Head step={2} /> : <Top a="tomenu" label="메뉴 고르기" />}
    <div className="none0"><b><T>담은 메뉴가 없어요</T></b><span><T>드실 메뉴를 골라 주세요</T></span></div>
    <div className="two"><Btn a="tomenu" next className="cta">메뉴 고르기</Btn></div><Util />
  </>
}

export function Review() {
  const {s} = useView(), {cart} = s, small = s.level < 3
  if (!cart.lines.length) return <Empty />
  return <>
    {small ? <Head step={2} /> : <Top a="tomenu" label="메뉴 더 고르기" />}
    <div className="h2"><T>{small ? '주문하신 메뉴를 확인해 주세요' : '이대로 주문할까요?'}</T><small><T>결제한 뒤에는 메뉴를 바꿀 수 없어요</T></small></div>
    <div className="rv">{cart.lines.map(l => <Line key={l.lineId} l={l} />)}</div>
    <div className="tt">
      <span><T>{[placeOf(cart.fulfillment), cart.itemCount + '개'].filter(Boolean).join(' · ')}</T></span>
      {cart.fulfillment && <Btn a="flip" className="flip">{`${cart.fulfillment === 'TAKEOUT' ? '먹고 가기로' : '포장으로'} 바꾸기`}</Btn>}
      <b className="price">{won(cart.totalWon)}</b>
    </div>
    <div className={`two ${small ? 'h' : ''}`} style={{paddingTop: 26}}>
      {small && <Btn a="tomenu" className="ghost">메뉴 더 고르기</Btn>}
      <Btn a="pay" next className="cta">{small ? '결제하기' : `${won(cart.totalWon)} 결제하기`}</Btn>
    </div>
    <Util />
  </>
}

export const linesPerPage = (low: boolean) => (low ? 2 : 3)
/** 천천히: 담을 때마다 묻는다. 세 줄씩 나눠 보여 주고, 안 보이는 메뉴가 있으면 몇 쪽인지 적는다 */
export function More() {
  const {s} = useView(), {cart} = s, per = linesPerPage(s.low), pages = Math.ceil(cart.lines.length / per) || 1, p = Math.min(s.morePage ?? pages - 1, pages - 1), place = usePlace()
  if (!cart.lines.length) return <Empty />
  return <>
    <div className="top3"><span className="st" style={{margin: 0}}><T>{place}</T></span></div>
    <div className="q"><T>더 드실 거 있으세요?</T><small><T>{`지금까지 ${cart.itemCount}개, ${won(cart.totalWon)}이에요`}</T></small></div>
    <div className="rv l4">{cart.lines.slice(p * per, p * per + per).map(l => <Line key={l.lineId} l={l} />)}</div>
    {pages > 1 && <div className="pager"><Btn a="mp" v={String(p - 1)} disabled={!p}>앞에 담은 메뉴</Btn><div><T>{`${p + 1} / ${pages}`}</T></div><Btn a="mp" v={String(p + 1)} disabled={p >= pages - 1}>다음 메뉴</Btn></div>}
    <div className="two"><Btn a="pay" next className="cta">아니요, 결제할게요</Btn><Btn a="kinds" className="ghost">네, 더 고를래요</Btn></div><Util />
  </>
}
