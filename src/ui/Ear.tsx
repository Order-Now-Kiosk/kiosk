import {useLayoutEffect, useRef} from 'react'
import tokens from '../../contracts/order-now.tokens.json'
import type {State} from '../state/state'
import {howMany} from '../state/words'
import {Btn} from './parts'
import {T} from './Text'
import {useView} from './view'

/** 듣는 줄이 차지하는 높이. 듣지 않으면 0 */
export const earPx = (s: State) => (s.hearing === 'OFF' ? 0 : tokens.voiceLine.heightPx[s.level - 1]!)

/** 말로 주문을 켠 동안 도움 막대 위에 생기는 한 줄. 말하는 대로 글이 나온다. 다 안 들어가면 방금 말한 뒤쪽을 보인다 */
export function Ear() {
  const {s, menu} = useView(), line = useRef<HTMLParagraphElement>(null), item = menu.categories[0]?.items[0]
  useLayoutEffect(() => {
    const p = line.current
    if (!p) return
    p.classList.remove('cut')
    const all = [...p.children].map(e => e.getBoundingClientRect()), scale = p.getBoundingClientRect().width / p.clientWidth
    p.classList.toggle('cut', all.at(-1)!.right - all[0]!.left > p.clientWidth * scale + 1)
  }, [s.live, s.level, s.hearing, item])
  if (s.hearing === 'OFF') return null
  return <div className="ear">
    <span className="wave" aria-hidden="true"><i /><i /><i /><i /><i /></span>
    <p ref={line} role="status">{s.live ? <b><T>{s.live}</T></b> : <><b><T>듣고 있어요</T></b>{item && <small><T>{`“${item.name} ${item.unit === '개' ? '하나' : howMany(1, item)}”`}</T></small>}</>}</p>
    <Btn a="micoff" className="stop">그만 듣기</Btn>
  </div>
}
