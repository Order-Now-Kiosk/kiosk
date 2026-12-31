import type {CartLine} from '../api/schema'
import {won} from '../state/words'
import {Art, Btn, Qty} from '../ui/parts'
import {T} from '../ui/Text'
import {useView} from '../ui/view'

const Sum = () => {
  const {s: {cart}} = useView()
  return cart.itemCount ? <><T>{`담은 메뉴 ${cart.itemCount}개`}</T><b>{won(cart.totalWon)}</b></> : <T>담은 메뉴가 없어요</T>
}
/** 담은 메뉴와 ‘주문 확인하기’. ‘기본’은 줄마다 고칠 수 있고, 나머지는 개수와 금액만 보인다 */
export function CartBar() {
  const {s, menu} = useView(), {cart} = s, none = !cart.lines.length, tpl = s.layout!.tpl
  const pay = (label: string) => <Btn a="review" next className="cta" disabled={none}>{label}</Btn>
  if (s.level === 3) return <div className="bar" id="cart"><div className="see"><Sum /></div>{pay('주문 확인하기')}</div>
  if (s.level === 2) return <div className="bar" id="cart"><Btn a="review" className="see" disabled={none}><Sum /></Btn>{pay('주문 확인하기')}</div>
  const lines = cart.lines.flatMap(l => (menu.item(l.itemId) ? [{l, item: menu.item(l.itemId)!}] : [])).reverse()
  const del = (l: CartLine) => <Btn a="del" v={l.lineId} className="x" aria-label="삭제">×</Btn>
  const clear = (cls: string) => <Btn a="clear" className={cls} disabled={none}>전체 취소</Btn>
  if (tpl === 'side') return <div className="strip" id="cart">
    <div className="top"><span><T>{`담은 메뉴 ${cart.itemCount}개`}</T></span><b>{won(cart.totalWon)}</b></div>
    <div className="items">{none ? <p><T>메뉴를 누르면 여기에 담겨요</T></p> : lines.map(({l, item}) =>
      <div className="it" key={l.lineId}><Art item={item} options={l.options} /><b><T>{item.name + menu.setName(item, l.options)}</T></b><Qty id={l.lineId} n={l.quantity} max={item.maxQuantity} />{del(l)}</div>)}</div>
    <div className="btns">{clear('no')}{pay('주문 확인하기')}</div>
  </div>
  return <div className="cart" id="cart">
    <div className="list">
      <div className="th"><span style={{textAlign: 'left'}}><T>담은 메뉴</T></span><span>수량</span><span>가격</span><span /></div>
      {none ? <div className="empty"><T>메뉴를 누르면 여기에 담겨요</T></div> : lines.map(({l, item}) =>
        <div className="li" key={l.lineId}>
          <span><b><T>{item.name}</T></b><small><T>{menu.describe(item, l.options, false).replace(/ \d+ mL/, '')}</T></small></span>
          <Qty id={l.lineId} n={l.quantity} max={item.maxQuantity} />
          <span className="price">{l.lineAmountWon.toLocaleString('ko-KR')}</span>{del(l)}
        </div>)}
    </div>
    <div className="sum"><div><span>{`${cart.itemCount}개`}</span><b className="price">{won(cart.totalWon)}</b></div>{clear('clr')}{pay('주문 확인')}</div>
  </div>
}
