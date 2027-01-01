import {useEffect, useLayoutEffect, useRef, useState, type ReactNode} from 'react'
import type {Item, OptionGroup, Options} from '../api/schema'
import type {Menu, Option, Photo} from '../state/menu'
import {easy, type Draft, type State} from '../state/state'
import {josa, won} from '../state/words'
import {Top, Util} from '../ui/Frame'
import {Art, Btn, Food, Qty} from '../ui/parts'
import {T} from '../ui/Text'
import {Ear} from '../ui/Ear'
import {useView} from '../ui/view'

function useDraft() {
  const {s, menu} = useView(), d = s.draft!, item = menu.item(d.itemId)!
  const missing = menu.missing(s.sold, item, d.options)
  /** 아직 안 고른 것은 설명과 값에 넣지 않는다 */
  const shown: Options = Object.fromEntries(Object.entries(d.options).filter(([id]) => !missing.some(g => g.groupId === id)))
  return {s, menu, d, item, groups: menu.groups(item, d.options), missing, shown}
}
const isOn = (s: State, d: Draft, g: OptionGroup, o: Option) =>
  !s.sold.has(`option:${g.groupId}:${o.optionId}`) && (d.options[g.groupId] ?? (g.min === 0 && g.defaultOptionId ? [g.defaultOptionId] : [])).includes(o.optionId)

/** 포장이면 종이컵, 먹고 가면 머그잔. 아직 안 정했으면 둘 다 적는다 */
function cup(s: State, text: string | null): string {
  const f = s.cart.fulfillment
  return f && text ? text.replace('머그잔 또는 종이컵', f === 'TAKEOUT' ? '종이컵에 담아 드려요' : '머그잔에 담아 드려요') : text ?? ''
}

/**
 * 선택지에 붙이는 사진. 따로 정한 사진이 없으면 그것을 골랐을 때의 상품 사진이고, 모두 같으면 글자만 보인다.
 * ‘기본’은 크기가 달라 보이는 것에만 붙인다.
 */
function pictures(menu: Menu, item: Item, options: Options, g: OptionGroup, level: number): ((o: Option) => ReactNode) | null {
  if (g.options.some(o => o.photoId)) return o => {
    const p = o.photoId && menu.photo(o.photoId)
    return p ? <img className="food" src={p.url400} alt="" draggable={false} /> : null
  }
  const at = item.groupIds.indexOf(g.groupId), before = Object.fromEntries(Object.entries(options).filter(([id]) => item.groupIds.indexOf(id) < at))
  const layered = g.options.some(o => menu.photos(item, {...before, [g.groupId]: [o.optionId]}).length > 1), base = layered ? options : before
  const looks = g.options.map(o => menu.photos(item, {...base, [g.groupId]: [o.optionId]}))
  const differ = (key: (p: Photo[]) => unknown) => new Set(looks.map(key)).size > 1
  if (!differ(p => p.map(x => x.photoId).join())) return null
  if (level < 2 && !differ(p => p.length) && !differ(p => p[0]?.cupHeightMm)) return null
  const beside = looks.flatMap(p => (p.length === 1 ? p : []))
  return o => <Food item={item} options={{...base, [g.groupId]: [o.optionId]}} beside={beside} />
}

function Choices({g}: {g: OptionGroup}) {
  const {s, menu, d, item} = useDraft(), picture = pictures(menu, item, d.options, g, s.level), big = easy(s), n = g.options.length
  return <>
    <h3 data-g={g.groupId}><T>{g.easyName}</T> {g.min ? <em className="rq">필수</em> : g.max > 1 ? <em><T>여러 개 가능</T></em> : <em>선택</em>}</h3>
    <div className={`og ${g.min ? 'rq' : ''} n${n} ${s.look?.groupId === g.groupId ? 'look' : ''}`} style={{'--n': n > 4 ? 3 : n} as object}>{g.options.map(o => {
      const sold = s.sold.has(`option:${g.groupId}:${o.optionId}`), on = isOn(s, d, g, o), note = sold ? '다 팔렸어요' : cup(s, big ? menu.note(o) : o.note)
      return <Btn key={o.optionId} a="opt" v={`${g.groupId}:${o.optionId}`} className={`opt ${picture ? '' : 'tx'} ${on ? 'on' : ''}`} disabled={sold} aria-pressed={on}>
        {picture && <div className="art">{picture(o)}</div>}<span><T>{big ? o.easyName : o.name}</T></span>
        {note && <small><T>{note}</T></small>}{o.priceDeltaWon > 0 && <span className="p">{'+' + won(o.priceDeltaWon)}</span>}
      </Btn>
    })}</div>
  </>
}

/** 고를 것이 아래에 더 있으면 알려 준다. 끝까지 내리면 사라진다 */
function Choosing({className = '', children}: {className?: string; children: ReactNode}) {
  const {s} = useView(), box = useRef<HTMLDivElement>(null), [rest, setRest] = useState(0), [over, setOver] = useState(false)
  const see = () => {
    const o = box.current!, left = o.scrollHeight - o.clientHeight - o.scrollTop
    setRest(left)
    setOver(o.scrollHeight - o.clientHeight >= 40)
  }
  useLayoutEffect(see)
  const look = s.look
  useEffect(() => {
    if (look) box.current!.querySelector(`[data-g="${look.groupId}"]`)?.scrollIntoView({block: 'center'})
  }, [look])
  return <>
    <div ref={box} className={`opts ${className}`} onScroll={see}>{children}</div>
    {over && <Btn a="below" className="below" style={{visibility: rest < 40 ? 'hidden' : undefined}}>아래에 더 있어요 ↓</Btn>}
  </>
}

/** 기본·편안하게는 메뉴 위에 뜨는 창, 크게는 한 화면 */
export function OptionSheet() {
  const {s, menu, d, item, groups, missing, shown} = useDraft(), price = menu.unitPrice(item, shown) * d.quantity
  const from = missing.some(g => g.options.some(o => o.priceDeltaWon)) ? '부터' : '', unit = easy(s) ? item.unit || '개' : ''
  const old = menu.oldName(item), text = s.level > 2 ? [old && `메뉴판 이름: ${old}`, item.serving].filter(Boolean).join(' · ') : menu.describe(item, shown, easy(s))
  const go = missing[0]
    ? <Btn a="add" className="cta need">{`${josa(missing[0].easyName, '을', '를')} 골라 주세요`}</Btn>
    : <Btn a="add" next className="cta">{`${won(price)} ${d.lineId ? '바꾸기' : '담기'}`}</Btn>
  const qty = !item.hideQuantity && <Qty id="draft" n={d.quantity} max={item.maxQuantity} unit={unit} />
  const head = <div className="oh"><Art item={item} options={shown} big /><div>
    <h2><T>{s.level > 2 ? item.easyName : item.name}</T></h2><p>{text && <T>{text}</T>}</p><span className="price">{won(price) + from}</span>
  </div></div>
  if (s.level === 3) {
    const extra = groups.filter(g => !g.min), changed = menu.extras(item, d.options)
    return <>
      <Top a="back" />{head}
      <Choosing>
        {groups.filter(g => !!g.min !== s.extras).map(g => <Choices key={g.groupId} g={g} />)}
        {extra.length > 0 && <Btn a="moreopt" className="ghost more">{s.extras ? '이전 선택으로' : changed.length ? `바꾼 것: ${changed.join(', ')}` : extra.map(g => menu.hintOf(g)).join(', ')}</Btn>}
      </Choosing>
      <div className={`of ${qty ? '' : 'one'}`}>{qty}{go}</div><Util />
    </>
  }
  return <div className="sheetfull">{head}<Choosing>{groups.map(g => <Choices key={g.groupId} g={g} />)}</Choosing><div className={`of ${qty ? '' : 'one'}`}>{qty}<Btn a="back" className="ghost">취소</Btn>{go}</div><Ear /></div>
}

/** 천천히: 질문 하나에 화면 하나 */
export function Asking() {
  const {s, menu, d, item, groups} = useDraft(), need = groups.filter(g => g.min), extra = groups.filter(g => !g.min), g = need[s.question]
  if (s.extras && extra.length) return <>
    <Top a="back" /><div className="q"><T>더 바꿀 것이 있으세요?</T><small><T>{item.easyName}</T></small></div>
    <Choosing className="x4">{extra.map(x => <Choices key={x.groupId} g={x} />)}</Choosing>
    <div className="two"><Btn a="moreopt" next className="cta">다 골랐어요</Btn></div><Util />
  </>
  if (g) {
    const picture = pictures(menu, item, d.options, g, s.level), priced = g.options.some(o => o.priceDeltaWon), added = priced && g.options.some(o => !o.priceDeltaWon && !o.note && !o.photoId)
    const cups = !!picture && g.options.every(o => o.note?.includes('mL'))
    return <>
      <Top a="back" /><div className="q"><T>{lineBreak(g.question ?? `${josa(g.easyName, '을', '를')} 골라 주세요`)}</T><small><T>{item.easyName}</T></small></div>
      <div className={`big ans ${cups ? 'cups' : ''} n${g.options.length}`}>{g.options.map(o => {
        const sold = s.sold.has(`option:${g.groupId}:${o.optionId}`), note = sold ? '오늘은 다 팔렸어요' : cup(s, menu.note(o))
        const price = sold || !priced ? '' : added ? (o.priceDeltaWon ? '+' + won(o.priceDeltaWon) : '') : won(menu.unitPrice(item, {...d.options, [g.groupId]: [o.optionId]}))
        return <Btn key={o.optionId} a="ans" v={`${g.groupId}:${o.optionId}`} className={`r ${picture ? '' : 'noart'} ${sold ? 'so' : ''}`} disabled={sold}>
          {picture && <div className="art">{picture(o)}</div>}<span><b><T>{o.easyName}</T></b>{note && <small><T>{note}</T></small>}{price && <span className="price">{price}</span>}</span><span className="ar">›</span>
        </Btn>
      })}</div><Util />
    </>
  }
  const changed = menu.parts(item, Object.fromEntries(extra.map(x => [x.groupId, d.options[x.groupId] ?? []]))).mods
  return <>
    <Top a="back" /><div className="q"><T>이렇게 드리면 될까요?</T></div>
    <div className="big" style={{justifyContent: 'center', alignItems: 'center', textAlign: 'center', gap: 18}}>
      <div style={{marginBottom: 14, height: s.low ? 190 : extra.length ? 380 : 450, width: 520}}><Food item={item} options={d.options} big /></div>
      <b style={{fontSize: 76, letterSpacing: '-.04em', lineHeight: 1.15}}><T>{item.easyName}</T></b>
      <span style={{fontSize: 48, fontWeight: 600, color: '#4b515c'}}><T>{menu.describe(item, d.options)}</T></span>
      <div className="l3" style={{background: 'none'}}><div className="of" style={{border: 0, display: 'flex', gap: 50, padding: 14, background: 'none'}}>
        {!item.hideQuantity && <Qty id="draft" n={d.quantity} max={item.maxQuantity} unit={item.unit || '개'} />}<b style={{fontSize: 72}}>{won(menu.unitPrice(item, d.options) * d.quantity)}</b>
      </div></div>
      {extra.length > 0 && <Btn a="moreopt" className="ghost ch4">{changed ? `바꾼 것: ${changed}` : extra.map(x => menu.hintOf(x)).join(', ')}</Btn>}
    </div>
    <div className="two"><Btn a="add" next className="cta">네, 담아 주세요</Btn><Btn a="restart" className="ghost sm">다시 고를래요</Btn></div><Util />
  </>
}
/** 두 가지를 견주어 묻는 말은 쉼표에서 줄을 바꾼다 */
const lineBreak = (q: string) => q.replace(/, /, ',\n')
