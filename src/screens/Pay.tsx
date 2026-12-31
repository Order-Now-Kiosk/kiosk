import {amount} from '../state/state'
import {howMany, won} from '../state/words'
import {Head, Top, Util} from '../ui/Frame'
import {Btn, Icon, iconPath} from '../ui/parts'
import {T} from '../ui/Text'
import {useView} from '../ui/view'

/** 만든 방법은 카드와 현금 둘이다. 단말기가 고장이면 현금만 남는다 */
export function Pay() {
  const {s} = useView(), total = won(amount(s)), {card} = s.hardware, {cash} = s.caps
  if (s.level > 2) return <>
    <Top a="review" /><div className="q"><T>{card ? '카드로 내시겠어요?' : '현금으로 내시겠어요?'}</T><small><T>{`내실 돈 ${total}`}</T></small></div>
    <div className="big two-ways">
      {card && <Btn a="card" next className="r payc">
        <div className="art payic"><svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.500"><path d={iconPath('card')} /></svg></div>
        <span><b><T>네, 카드로 낼게요</T></b><small><T>아래에 카드를 바로 꽂으셔도 돼요</T></small></span><span className="ar">›</span>
      </Btn>}
      {cash && <Btn a="cash" next={!card} className="r">
        <div className="art payic cash"><svg viewBox="0 0 24 24" fill="none" stroke="#16181d" strokeWidth="1.500"><path d={iconPath('won')} /></svg></div>
        <span><b><T>현금으로 낼게요</T></b><small><T>직원이 받으러 와요</T></small></span><span className="ar">›</span>
      </Btn>}
    </div>
    <Util />
  </>
  return <>
    <Head step={3} /><div className="h2"><T>어떻게 결제하시겠어요?</T></div>
    <div className="pays two-ways">
      {card && <Btn a="card" next className="wide"><Icon name="card" /><span><T>카드 · 삼성페이 · 애플페이</T><small><T>누르지 않고 아래에 바로 꽂거나 대셔도 돼요</T></small></span></Btn>}
      {cash && <Btn a="cash" next={!card} className="wide cash"><Icon name="won" /><span>현금<small><T>직원이 받으러 와요</T></small></span></Btn>}
    </div>
    <div style={{flex: 1}} />
    <div className="tt"><span><T>결제할 금액</T></span><b className="price">{total}</b></div>
    <div className="two" style={{paddingTop: 20}}><Btn a="review" className="ghost sm">이전</Btn></div><Util />
  </>
}

const Reader = () => <svg viewBox="0 0 400 400">
  <rect x="50" y="24" width="300" height="196" rx="26" fill="#2a2e37" /><rect x="82" y="50" width="236" height="76" rx="10" fill="#cfe3ff" />
  <path d="M182 88h36M200 72v32" stroke="#2a2e37" strokeWidth="0" /><rect x="104" y="160" width="192" height="32" rx="16" fill="#000" stroke="#6ef0a1" strokeWidth="6" />
  <g style={{clipPath: 'inset(176px 0 0 0)'}}><rect width="400" height="400" fill="none" /><g className="slot">
    <rect x="137" y="126" width="126" height="200" rx="14" fill="#4b3fe0" /><rect x="184" y="146" width="32" height="38" rx="6" fill="#f2c65c" />
    <path d="M156 288h50M156 304h32" stroke="#fff" strokeWidth="7" strokeLinecap="round" opacity=".8" />
  </g></g>
</svg>

function useBrief(): string {
  const {s, menu} = useView(), lines = s.cart.lines
  const names = lines.slice(0, 3).map(l => `${s.level > 2 ? l.easyName : l.name} ${howMany(l.quantity, menu.item(l.itemId) ?? {unit: ''})}`)
  return names.join(', ') + (lines.length > 3 ? ` 외 ${lines.length - 3}가지` : '')
}
/** 앞으로 돌아가기와 직원 부르기는 늘 있다. 카드를 읽은 뒤에는 직원 부르기만 남는다 */
export function Card() {
  const {s} = useView(), brief = useBrief(), phone = s.phone && !s.busy
  return <>
    {s.level < 3 ? <Head step={3} /> : <Top a="pay" />}
    <div className={`cardin ${phone ? 'ph' : ''}`}>
      <div>
        {phone && <p className="rcv"><b><T>휴대폰에서 고른 메뉴를 받았어요</T></b><span><T>{brief}</T></span><span><T>아직 결제 전이에요</T></span></p>}
        <h1><T>{s.busy ? '결제하고 있어요\n카드를 빼지 마세요' : '카드를 꽂아 주세요'}</T></h1><div className="amt"><T>결제할 금액</T><b>{won(amount(s))}</b></div>
      </div>
      <div className={`dev ${s.busy ? 'held' : ''}`}><Reader /></div>
      <div className="cb"><Btn a="staff" className="ghost">{s.help ? '직원을 불렀어요' : '직원 부르기'}</Btn>{!s.busy && <Btn a="pay" className="ghost">다른 방법으로 낼게요</Btn>}</div>
      <div className="down"><i>↓</i><T>카드 넣는 곳은 화면 바로 아래에 있어요</T><i>↓</i></div>
    </div>
  </>
}
