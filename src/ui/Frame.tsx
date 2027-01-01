import {canTalk} from '../state/state'
import {placeOf} from '../state/words'
import {Ear} from './Ear'
import {Btn, Icon, type IconName} from './parts'
import {T} from './Text'
import {Left, useView} from './view'

function Tool({a, icon, label, on}: {a: string; icon: IconName; label: string; on?: boolean}) {
  return <Btn a={a} className={[icon === 'mic' ? 'mic' : '', on ? 'on' : ''].join(' ').trim() || undefined}><Icon name={icon} /><T>{label}</T></Btn>
}
/** 도움 막대: 어느 매장에서나 같은 자리. 결제가 끝난 화면(end)에는 화면 낮추기와 직원 부르기만 둔다 */
export function Util({end}: {end?: boolean}) {
  const {s} = useView()
  const call = <Tool a="staff" icon="bell" label={s.help ? (s.help === 'coming' ? '직원이 가요' : '직원 불렀어요') : '직원 부르기'} on={!!s.help} />
  const low = <Tool a="low" icon="low" label={s.low ? '원래대로' : '화면 낮추기'} on={s.low} />
  if (end) return <div className="util">{low}{call}</div>
  return <>
    <Ear />
    <div className="util">
      <Tool a="home" icon="home" label="처음으로" />
      <Tool a="levels" icon="text" label="글자 크기" />
      {canTalk(s) && <Tool a={s.hearing === 'OFF' ? 'mic' : 'micoff'} icon="mic" label="말로 주문" on={s.hearing !== 'OFF'} />}
      {low}
      {s.level < 3 && <Tool a="hc" icon="eye" label="검은 바탕" on={s.contrast} />}
      {call}
    </div>
  </>
}

const STEPS = ['매장 · 포장', '메뉴 고르기', '주문 확인', '결제']
export function Head({step}: {step: number}) {
  const {menu} = useView(), {name, branch} = menu.catalog
  return <>
    <div className="head">
      <Btn a="home" className="home">처음으로</Btn>
      <div className="logo"><T>{name}</T><small><T>{branch}</T></small></div>
      <div className="left"><T>{'남은 시간 '}</T><b id="left"><Left /></b>초</div>
    </div>
    <div className="steps">{STEPS.map((t, i) => [i ? <em key={'e' + i} /> : null, <span key={t} className={i === step ? 'now' : ''}><i>{i < step ? '✓' : i + 1}</i><T>{t}</T></span>])}</div>
  </>
}

export function usePlace(): string {
  const {s, menu} = useView()
  return [menu.catalog.name, placeOf(s.cart.fulfillment)].filter(Boolean).join(' · ')
}
export function Top({a, label = '이전'}: {a: string; label?: string}) {
  return <div className="top3"><Btn a={a} className="ghost back">{`← ${label}`}</Btn><span className="st"><T>{usePlace()}</T></span></div>
}
