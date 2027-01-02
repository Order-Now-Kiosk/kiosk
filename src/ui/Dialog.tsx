import type {ReactNode} from 'react'
import {priceText} from '../screens/Grid'
import {amount, type Dialog as D, type Level} from '../state/state'
import {howMany, josa, won} from '../state/words'
import {Choosing} from './Choosing'
import {Ear} from './Ear'
import {Art, Btn, Icon} from './parts'
import {T} from './Text'
import {Left, useView} from './view'

const LEVELS: Array<[string, number, number, number]> = [['기본', 4, 3, 30], ['편안하게', 3, 2, 38], ['크게', 2, 2, 54], ['천천히', 1, 3, 70]]
/** 그 단계의 실제 배치를 줄인 그림 */
function LevelPicture({i, cols, rows}: {i: number; cols: number; rows: number}) {
  const w = (74 - 4 * (cols - 1)) / cols, h = (i > 1 ? 96 : i ? 70 : 78) / rows - 4
  return <svg viewBox="0 0 90 160">
    <rect x="2" y="2" width="86" height="156" rx="8" fill="#fff" stroke="#8a909a" strokeWidth="3" />
    {[...Array(rows * cols).keys()].map(n => <rect key={n} x={8 + (n % cols) * (w + 4)} y={34 + Math.floor(n / cols) * (h + 4)} width={w} height={h} rx="3" fill="#8a97ff" />)}
    <rect x="8" y="10" width={i > 1 ? 60 : 74} height={i > 1 ? 16 : 10} rx="3" fill="#cfd3d9" /><rect x="8" y="138" width="74" height="13" rx="3" fill="#2f45ff" />
  </svg>
}

/** 묻는 메뉴 말고 함께 들고 있는 것. 잃지 않았다고 알린다 */
const Also = ({names}: {names: string[] | undefined}) => names?.length ? <p className="also"><T>{`${names.length > 2 ? `${names[0]} 등 ${names.length}가지` : names.join(', ')}도 함께 담을게요`}</T></p> : null

function Body({d}: {d: D}): ReactNode {
  const {s, menu} = useView(), heard = s.heard && <div className="heard"><T>{s.heard}</T></div>
  switch (d.k) {
    case 'ask': return <>
      {heard}<h2><T>{d.q.question.replace(/, /, ',\n')}</T></h2><p><T>{d.q.easyName}</T></p>
      <Also names={d.q.also} />
      <div className={`bs ${d.q.options.length === 2 ? 'h' : ''}`}>{d.q.options.map(o => <Btn key={o.optionId} a="askans" v={o.optionId} className="ghost" disabled={o.soldOut}>
        <T>{o.easyName}</T>{o.soldOut ? <small className="under"><T>다 팔렸어요</T></small> : o.priceDeltaWon > 0 && <small className="under">{'+' + won(o.priceDeltaWon)}</small>}
      </Btn>)}</div>
      <Btn a="askno" className="skip">이 메뉴는 안 담을래요</Btn>
    </>
    case 'alt': {
      const {selection, label, detail, lineAmountWon} = d.q.line, item = menu.item(selection.itemId)
      return <>
        {heard}<h2><T>{d.q.title.replace('. ', '.\n')}</T></h2>
        <div className="off">{item && <Art item={item} options={selection.options} />}<div><b><T>{label}</T></b><span><T>{d.q.difference}</T></span><span><T>{detail}</T></span><span className="price">{won(lineAmountWon)}</span></div></div>
        <div className="bs h"><Btn a="altno" className="ghost">아니요</Btn><Btn a="altyes" next className="cta">네, 담아 주세요</Btn></div>
      </>
    }
    case 'which': {
      const items = d.q.items.flatMap(id => menu.item(id) ?? [])
      return <>
        {heard}<h2><T>{d.q.title}</T></h2><p><T>{d.q.text}</T></p>
        <Also names={d.q.also} />
        <Choosing><div className={`ex pk3 ${items.length === 2 || items.length === 4 ? 'pair' : ''}`}>{items.map(i => {
          const sold = menu.soldOut(s.sold, i)
          return <Btn key={i.itemId} a="askans" v={i.itemId} className={sold ? 'so' : undefined} disabled={sold}>
            <Art item={i} /><b><T>{i.easyName}</T></b>{sold ? <small><T>다 팔렸어요</T></small> : <span className="price"><T>{priceText(i.priceWon, menu.varies(i), 4)}</T></span>}
          </Btn>
        })}</div></Choosing>
        <Btn a="askno" className="skip">안 담을래요</Btn>
      </>
    }
    case 'info': {
      const items = d.items.flatMap(id => menu.item(id) ?? []), add = d.add && !d.staff && !d.back ? menu.item(d.add.itemId) : undefined, lines = d.lines.flatMap(id => s.cart.lines.find(l => l.lineId === id) ?? []), pick = !lines.length && items.length > 1
      return <>
        {heard}<h2><T>{d.title}</T></h2>{d.text && <p><T>{d.text}</T></p>}
        {pick && <div className={`ex pk3 ${items.length === 2 ? 'pair' : ''}`}>{items.slice(0, 6).map(i => {
          const shown = <><Art item={i} /><b><T>{i.easyName}</T></b><span className="price">{priceText(i.priceWon, menu.varies(i), 4)}</span></>
          // 묻던 것이 아래에 있으면 보기만 한다. 눌러서 담으면 고르던 메뉴가 없어진다
          return d.back ? <div key={i.itemId}>{shown}</div> : <Btn key={i.itemId} a="infopick" v={i.itemId}>{shown}</Btn>
        })}</div>}
        {lines.length > 0 && <div className={`ex pk3 ${lines.length === 2 ? 'pair' : ''}`}>{lines.slice(-6).map(l => {
          const of = menu.item(l.itemId), how = of && menu.describe(of, l.options)
          return of && <Btn key={l.lineId} a="askans" v={l.lineId}><Art item={of} options={l.options} /><b><T>{of.easyName}</T></b>{how && <small><T>{how}</T></small>}<span className="price">{howMany(l.quantity, of)}</span></Btn>
        })}</div>}
        {!pick && add && <div className="off"><Art item={add} options={d.add!.options} /><div><b><T>{add.easyName}</T></b><span className="price">{priceText(add.priceWon, menu.varies(add), 4)}</span></div></div>}
        <div className={`bs ${d.staff || (add && !pick) ? 'h' : ''}`}><Btn a="close" className="ghost">{d.staff ? '괜찮아요' : lines.length ? '그대로 둘게요' : '알겠어요'}</Btn>
          {d.staff ? <Btn a="staff" className="cta">직원 부르기</Btn> : add && !pick && <Btn a="infoadd" className="cta">이걸로 담을게요</Btn>}</div>
      </>
    }
    case 'levels': return <>
      <h2><T>보기 편한 글자 크기를 고르세요</T></h2><p><T>담은 메뉴는 그대로 있어요.</T></p>
      <div className="lv">{LEVELS.map(([name, cols, rows, size], i) => <Btn key={name} a="level" v={String(i + 1)} className={s.level === ((i + 1) as Level) ? 'on' : ''}><LevelPicture i={i} cols={cols} rows={rows} /><u style={{fontSize: size}}>가</u>{name}</Btn>)}</div>
      <Btn a="hc" className="ghost hcb" aria-pressed={s.contrast}><i /><T>{s.contrast ? '원래 색으로 보기' : '검은 바탕에 흰 글씨로 보기'}</T></Btn>
      <div className="bs"><Btn a="close" className="ghost">닫기</Btn></div>
    </>
    case 'dine': return <>
      <h2><T>어디서 드세요?</T></h2>
      <div className="dine"><Btn a="dine" v="DINE_IN" next><Icon name="seat" /><T>먹고 가기</T></Btn><Btn a="dine" v="TAKEOUT"><Icon name="bag" />포장하기</Btn></div>
    </>
    case 'cash': return <>
      <h2><T>현금은 직원이 받아요</T></h2><p><T>{`${won(amount(s))}을 준비하고 여기서 기다려 주세요. 담은 메뉴는 그대로 있어요.`}</T></p>
      <div className={`bs ${s.hardware.card ? 'h' : ''}`}>{s.hardware.card && <Btn a="tocard" className="ghost">카드로 낼게요</Btn>}<Btn a="cashcall" next className="cta">직원 부르기</Btn></div>
      <Btn a="close" className="skip">다른 방법 고르기</Btn>
    </>
    case 'howmany': {
      const l = s.cart.lines.find(x => x.lineId === d.lineId), item = l && menu.item(l.itemId)
      if (!l || !item) return null
      const n = howMany(l.quantity, item)
      return <>
        <h2><T>몇 개를 바꿀까요?</T></h2><p><T>{`${l.easyName} ${josa(n, '이', '가')} 있어요.`}</T></p>
        <div className="bs h"><Btn a="fixone" v={d.lineId} className="ghost">하나만</Btn><Btn a="fixall" v={d.lineId} className="ghost">{`${n} 모두`}</Btn></div><Btn a="close" className="skip">그대로 둘게요</Btn>
      </>
    }
    case 'msg': return <>
      <h2><T>{d.title}</T></h2>
      <p>{d.time ? <><span id="left2"><Left /></span><T>초 뒤에 처음 화면으로 돌아가요. 담은 메뉴는 지워져요.</T></> : <T>{d.text}</T>}</p>
      <div className={`bs ${d.yes ? 'h' : ''}`}><Btn a={d.onNo?.a ?? 'close'} v={d.onNo?.v} className={d.soft || d.time ? 'cta' : 'ghost'}>{d.no}</Btn>{d.yes && <Btn a={d.onYes?.a ?? 'close'} v={d.onYes?.v} className={d.soft ? 'ghost' : 'cta'}>{d.yes}</Btn>}</div>
      {d.help && <Btn a="uncall" className="skip">잘못 불렀어요. 취소할게요</Btn>}
    </>
  }
}
export function Dialog() {
  const {s} = useView()
  return s.dialog && <div className="dlg"><div role="dialog" aria-modal="true"><Body d={s.dialog} /><Ear /></div></div>
}
