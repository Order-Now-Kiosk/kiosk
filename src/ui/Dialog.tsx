import type {ReactNode} from 'react'
import {priceText} from '../screens/Grid'
import {amount, type Dialog as D, type Level} from '../state/state'
import {josa, howMany, won} from '../state/words'
import type {Menu} from '../state/menu'
import {Art, Btn, Icon} from './parts'
import {T} from './Text'
import {Left, useView} from './view'

/** 그 매장에서 바로 되는 말만 예로 든다 */
export function examples(menu: Menu): string[] {
  const [a, b, c] = menu.categories[0]?.items ?? []
  if (!a) return []
  const need = menu.groups(a, {}).filter(g => g.min && !g.visibleWhen), temp = need.find(g => g.groupId === 'temp')
  const after = need.filter(g => g !== temp).map(g => (g.options[1] ?? g.options[0])!.easyName + ' ').join('')
  return [
    `${temp ? temp.options[0]!.name + ' ' : ''}${a.name} ${after}하나 줘`,
    ...(b ? [`${b.name} ${howMany(2, b)} 주세요`] : []), ...(c ? [`${c.name} 얼마예요?`] : []), '방금 거 취소해 줘',
  ]
}

const LEVELS: Array<[string, number, number, number]> = [['기본', 4, 3, 30], ['편안하게', 3, 2, 38], ['크게', 2, 2, 54], ['천천히', 1, 3, 70]]
/** 그 단계의 실제 배치를 줄인 그림 */
function LevelPicture({i, cols, rows}: {i: number; cols: number; rows: number}) {
  const w = (74 - 4 * (cols - 1)) / cols, h = (i > 1 ? 96 : i ? 70 : 78) / rows - 4
  return <svg viewBox="0 0 90 160">
    <rect x="2" y="2" width="86" height="156" rx="8" fill="#fff" stroke="#8a909a" strokeWidth="3" />
    {[...Array(rows * cols).keys()].map(n => <rect key={n} x={8 + (n % cols) * (w + 4)} y={34 + Math.floor(n / cols) * (h + 4)} width={w} height={h} rx="3" fill="#8f87ee" />)}
    <rect x="8" y="10" width={i > 1 ? 60 : 74} height={i > 1 ? 16 : 10} rx="3" fill="#cfd3d9" /><rect x="8" y="138" width="74" height="13" rx="3" fill="#4b3fe0" />
  </svg>
}

function Body({d}: {d: D}): ReactNode {
  const {s, menu} = useView(), heard = s.heard && <div className="heard"><T>{s.heard}</T></div>
  switch (d.k) {
    case 'mic': return <>
      <div className="listen"><span className="wave"><i /><i /><i /><i /><i /></span><T>{s.hearing === 'WRITING' ? '알아듣고 있어요' : '듣고 있어요'}</T></div>
      <p><T>드시고 싶은 걸 말씀해 주세요. 이렇게 말하면 돼요.</T></p>
      <div className="ex">{examples(menu).map(t => <Btn key={t} a="say" v={t}>{`“${t}”`}</Btn>)}</div>
      <div className="bs"><Btn a="close" className="ghost">그만 듣기</Btn></div>
    </>
    case 'ask': return <>
      {heard}<h2><T>{d.q.question.replace(/, /, ',\n')}</T></h2><p><T>{d.q.easyName}</T></p>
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
    case 'info': {
      const items = d.items.flatMap(id => menu.item(id) ?? []), add = d.add && !d.staff && !d.back ? menu.item(d.add.itemId) : undefined, pick = items.length > 1
      return <>
        {heard}<h2><T>{d.title}</T></h2>{d.text && <p><T>{d.text}</T></p>}
        {pick && <div className="ex pk3">{items.slice(0, 6).map(i => <Btn key={i.itemId} a="infopick" v={i.itemId}><Art item={i} /><b><T>{i.easyName}</T></b><span className="price">{priceText(i.priceWon, menu.varies(i), 4)}</span></Btn>)}</div>}
        {!pick && add && <div className="off"><Art item={add} options={d.add!.options} /><div><b><T>{add.easyName}</T></b><span className="price">{priceText(add.priceWon, menu.varies(add), 4)}</span></div></div>}
        <div className={`bs ${d.staff || (add && !pick) ? 'h' : ''}`}><Btn a="close" className="ghost">{d.staff ? '괜찮아요' : '알겠어요'}</Btn>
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
  return s.dialog && <div className="dlg"><div role="dialog" aria-modal="true"><Body d={s.dialog} /></div></div>
}
