import type {CSSProperties} from 'react'
import type {State} from '../state/state'
import {earPx} from './Ear'
import {Art, Btn} from './parts'
import {T} from './Text'
import {useView} from './view'

/** 아래 단추를 가리지 않는 자리 */
function place(s: State): CSSProperties {
  if (s.level === 3 && (s.screen === 'kinds' || s.screen === 'menu')) return {top: s.low ? 630 : 28}
  if (s.low && s.screen === 'more') return {top: 330}
  const bottom = s.screen === 'card' ? 430 : s.screen === 'more' ? 570 : s.level > 2 ? 470 : s.screen !== 'menu' ? 340 : s.level === 1 ? 480 : 310
  return {bottom: bottom + earPx(s)}
}
export function Toast() {
  const {s, menu} = useView(), t = s.toast
  if (!t) return null
  const item = t.item && menu.item(t.item.itemId)
  return <div className={`toast ${item ? '' : 'only'}`} role="status" style={place(s)}>
    {item && <Art item={item} options={t.item!.options} />}
    <div><b><T>{t.title}</T></b>{t.text && <span><T>{t.text.replace(/ \d+ mL/g, '')}</T></span>}{t.sum && <span className="sum1"><T>{t.sum}</T></span>}</div>
    {(t.fix || t.undo) && <div className="bt">{t.fix && <Btn a="tfix" v={t.fix}>바꾸기</Btn>}{t.undo && <Btn a="tundo">{t.undo}</Btn>}</div>}
  </div>
}
