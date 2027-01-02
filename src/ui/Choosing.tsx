import {useEffect, useLayoutEffect, useRef, useState, type ReactNode} from 'react'
import {Btn} from './parts'
import {useView} from './view'

/** 고를 것이 아래에 더 있으면 알려 준다. 끝까지 내리면 사라진다 */
export function Choosing({className = '', children}: {className?: string; children: ReactNode}) {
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
