import type {CSSProperties} from 'react'
import type {Layout} from '../api/schema'
import {Head, Top, Util} from '../ui/Frame'
import {Art, Btn, Food} from '../ui/parts'
import {T} from '../ui/Text'
import {useView} from '../ui/view'
import {CartBar} from './Cart'
import {Grid, priceText} from './Grid'

type LayoutBlock = Layout['blocks'][number]
/** 매장이 놓은 광고, 안내, 추천 줄. 문구를 비운 것과, 화면을 낮췄을 때의 광고는 내보내지 않는다 */
function Block({b}: {b: LayoutBlock}) {
  const {s, menu} = useView()
  if (b.type === 'menu') return <Grid />
  if (b.type === 'notice') return b.title.trim() ? <div className="notice pk"><T>{b.title}</T></div> : null
  if (s.low) return null
  if (b.type === 'banner') {
    const item = menu.item(b.itemId)
    if (!`${b.title}${b.desc}`.trim() || !item) return null
    return <Btn a="ad" v={b.id} className={`banner ${b.size === 's' || s.level === 2 ? 's' : ''} pk`} style={{'--bb': b.bg} as CSSProperties}>
      <b><T>{b.title}</T></b><span><T>{b.desc}</T></span><div className="pic"><Food item={item} big /></div>
    </Btn>
  }
  if (s.level > 1) return null
  const items = b.itemIds?.length ? b.itemIds.flatMap(id => menu.item(id) ?? []) : (menu.categories[0]?.items ?? []).slice(0, 3)
  return <div className="pick pk"><h3><T>{b.title}</T></h3><div>{items.map(i =>
    <Btn key={i.itemId} a="item" v={i.itemId} className="card"><Art item={i} /><span><b><T>{i.name}</T></b><br /><span className="price">{priceText(i.priceWon, menu.varies(i), 1)}</span></span></Btn>)}</div></div>
}

export function MenuScreen() {
  const {s, menu} = useView(), cats = menu.categories
  if (s.level === 3) return <><Top a="kinds" label="음식 종류" /><div className="q"><T>{cats[s.category]?.easyName ?? ''}</T></div><div className="blocks"><Grid /></div><CartBar /><Util /></>
  if (s.level === 4) return <><Top a="kinds" /><div className="q"><T>어떤 걸로 드릴까요?</T></div><Grid /><Util /></>
  const {tpl, blocks} = s.layout!
  const tabs = cats.map((c, i) => <Btn key={c.categoryId} a="cat" v={String(i)} className={i === s.category ? 'on' : ''}>{tpl !== 'top' && <Art item={c.items[0]!} />}<T>{c.name}</T></Btn>)
  const body = <div className="blocks" id="blocks">{blocks.map(b => <Block key={b.id} b={b} />)}</div>
  return <>
    <Head step={1} />
    {tpl === 'side' ? <div className="side"><div className="rail">{tabs}</div>{body}</div> : <><div className={tpl === 'list' ? 'ptabs' : 'tabs'}>{tabs}</div>{body}</>}
    <CartBar /><Util />
  </>
}
