import {useEffect, useLayoutEffect, useRef, useState} from 'react'
import {motion} from '../../contracts/order-now.tokens.json'
import type {Screen} from '../state/state'
import {Food} from './parts'
import {T} from './Text'
import {useView} from './view'

const frame = () => document.getElementById('k')!
interface Box {
  x: number
  y: number
  w: number
  h: number
}
/** 줄이기 전(1080×1920) 자리 */
function box(root: HTMLElement, el: Element): Box {
  const a = root.getBoundingClientRect(), r = el.getBoundingClientRect(), s = a.width / 1080
  return {x: (r.left - a.left) / s, y: (r.top - a.top) / s, w: r.width / s, h: r.height / s}
}

/** 다음에 누를 단추에 테두리를 치고 말로 가리킨다 */
function Point({text}: {text: string}) {
  const me = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const k = frame(), p = me.current!, dialog = k.querySelector('.dlg')
    const el = dialog ? dialog.querySelector('[data-next]') : k.querySelector('.pop [data-next]') ?? k.querySelector('[data-next]:not(:disabled)')
    p.hidden = !el
    if (!el) return
    el.classList.add('ring')
    const b = box(k, el), center = b.x + b.w / 2, x = Math.max(24, Math.min(1056 - p.offsetWidth, center - p.offsetWidth / 2))
    p.style.left = `${x}px`
    p.style.top = `${b.y - p.offsetHeight - 34}px`
    p.style.setProperty('--dx', `${center - x - p.offsetWidth / 2}px`)
    return () => el.classList.remove('ring')
  })
  return <div ref={me} className="point">{`${text} ↓`}</div>
}

const TIP: Partial<Record<Screen, [string, string]>> = {
  idle: ['.dine', '여기서 드시면 왼쪽,\n가져가시면 오른쪽을 누르세요'],
  more: ['.two', '다 고르셨으면 위쪽,\n더 고르시려면 아래쪽을 누르세요'],
  pay: ['.big', '카드로 내시면 위쪽,\n현금으로 내시면 아래쪽을 누르세요'],
}
/** 질문과 금액을 가리지 않는 자리: 고르는 단추 위 → 그 아래 → 화면 위쪽 */
function Tip({target, text}: {target: string; text: string}) {
  const {s} = useView(), me = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const k = frame(), d = me.current!, el = k.querySelector(target)
    if (!el) return
    const h = d.offsetHeight, q = k.querySelector('.q'), util = k.querySelector('.util') && (k.querySelector('.ear') ?? k.querySelector('.util'))
    let y = box(k, s.screen === 'idle' ? k.querySelector('.ask')! : el).y - h - 28
    if (q) {
      const a = box(k, q), end = Math.max(...[...el.children].map(c => box(k, c)).map(b => b.y + b.h))
      if (y < a.y + a.h) y = end + h + 40 < (util ? box(k, util).y : 1920) ? end + 24 : s.low ? 600 - h - 28 : Math.max(24, a.y - h - 20)
    }
    d.style.top = `${y}px`
  })
  return <div ref={me} className="tip" role="status"><T>{text}</T></div>
}

/** 담은 메뉴가 담은 곳으로 날아간다 */
function Fly() {
  const {s: {flown, draft}, menu} = useView(), me = useRef<HTMLDivElement>(null), from = useRef<Box | null>(null)
  useLayoutEffect(() => {
    const k = frame(), art = k.querySelector('.oh .art')
    if (art) from.current = box(k, art)
  })
  useLayoutEffect(() => {
    const k = frame(), to = k.querySelector('#cart,.sofar,.rv')
    if (!flown || !to || !me.current || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const a = from.current ?? {x: 410, y: 700}, b = box(k, to)
    from.current = null
    const run = me.current.animate([
      {visibility: 'visible', transform: `translate(${a.x}px,${a.y}px) scale(1)`, opacity: 1},
      {visibility: 'visible', transform: `translate(${(a.x + b.x) / 2 + 60}px,${a.y - 140}px) scale(1.12)`, opacity: 1, offset: 0.35},
      {visibility: 'visible', transform: `translate(${b.x + 40}px,${b.y - 40}px) scale(.25)`, opacity: 0.5},
    ], {duration: motion.addToCartMs, easing: 'cubic-bezier(.5,0,.3,1)'})
    return () => run.cancel()
  }, [flown])
  useEffect(() => {
    if (!draft) from.current = null
  }, [draft])
  const item = flown && menu.item(flown.itemId)
  return item ? <div ref={me} className="fly" style={{visibility: 'hidden'}}><Food item={item} options={flown.options} /></div> : null
}

/** ‘천천히’에서 한동안 멈춰 있으면 다음에 할 일을 알려 준다 */
export function Pointer() {
  const {s} = useView(), [stuck, setStuck] = useState<unknown>(null), waits = s.level === 4 && !s.dialog && !s.read && !s.busy
  useEffect(() => {
    if (!waits) return
    const t = setTimeout(() => setStuck(s), motion.nudgeAfterMs)
    return () => clearTimeout(t)
  }, [s, waits])
  const tip = waits && stuck === s ? TIP[s.screen] ?? null : null
  return <>
    {tip && <Tip target={tip[0]} text={tip[1]} />}
    {!tip && (s.point || (waits && stuck === s)) && <Point text={s.point ?? '여기를 누르세요'} />}
    <Fly />
  </>
}
