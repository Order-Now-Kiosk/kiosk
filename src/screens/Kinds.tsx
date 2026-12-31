import type {Category, Item} from '../api/schema'
import {won} from '../state/words'
import {Top, Util} from '../ui/Frame'
import {Art, Btn} from '../ui/parts'
import {T} from '../ui/Text'
import {useView} from '../ui/view'
import {CartBar} from './Cart'
import {Notice} from './Notice'

const PER = 3
const PER_LOW = 2
export const kindsPerPage = (low: boolean) => (low ? PER_LOW : PER)
/** ‘추천’은 맨 뒤에 둔다 */
export const kindOrder = (n: number) => [...Array(n).keys()].slice(1).concat(0)

export function Kinds() {
  const {s, menu} = useView(), all = menu.categories
  const cats = kindOrder(all.length).map(i => ({c: all[i]!, i})), first = kindOrder(all.length).at(-1)
  const old = (c: Category, i: number) => (i !== first && menu.oldName(c) ? <small><T>{c.name}</T></small> : null)
  const pic = (c: {items: Item[]}) => <Art item={c.items[0]!} />
  const ask = <div className="q"><T>무엇을 드실래요?</T></div>
  if (s.level === 3) return <>
    <Top a="home" label="처음으로" />{ask}<Notice />
    <div className="tiles">{cats.map(({c, i}) => <Btn key={c.categoryId} a="cat" v={String(i)}>{pic(c)}<span><T>{c.easyName}</T>{old(c, i)}</span></Btn>)}</div>
    <CartBar /><Util />
  </>
  const per = kindsPerPage(s.low), pages = Math.ceil(cats.length / per), p = Math.min(s.kindPage, pages - 1), more = cats.slice(p * per + per, p * per + per + 2)
  const filled = s.cart.lines.length > 0
  return <>
    <Top a={filled ? 'more' : 'home'} label={filled ? '이전' : '처음으로'} />{ask}<Notice />
    <div className="big">{cats.slice(p * per, p * per + per).map(({c, i}) =>
      <Btn key={c.categoryId} a="cat" v={String(i)} className="r">{pic(c)}<span><b><T>{c.easyName}</T></b>{old(c, i)}</span><span className="ar">›</span></Btn>)}</div>
    {filled && <div className="sofar"><span><T>{`담은 메뉴 ${s.cart.itemCount}개 · ${won(s.cart.totalWon)}`}</T></span><Btn a="review" className="cta">주문 확인하기</Btn></div>}
    <div className="pager ks">
      <Btn a="kp" v="-1" disabled={!p}>앞 음식</Btn><div><T>{`${p + 1} / ${pages}`}</T></div>
      <Btn a="kp" v="1" disabled={p >= pages - 1}>{more.length ? `${more.map(({c}) => c.easyName).join(' · ')} 보기` : '다른 음식'}</Btn>
    </div>
    <Util />
  </>
}
