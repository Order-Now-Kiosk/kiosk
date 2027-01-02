import {useEffect, useLayoutEffect, useRef, type CSSProperties, type MouseEvent, type ReactNode} from 'react'
import {isCut, type State} from '../state/state'
import {Dialog} from './Dialog'
import {Pointer} from './Pointer'
import {TapGuard} from './tapGuard'
import {Toast} from './Toast'
import {ViewContext, type View} from './view'
import {Cash, Done, Fail, Late, Offline, Voided} from '../screens/After'
import {Idle} from '../screens/Idle'
import {Kinds} from '../screens/Kinds'
import {MenuScreen} from '../screens/Menu'
import {Asking, OptionSheet} from '../screens/Option'
import {Card, Pay} from '../screens/Pay'
import {More, Review} from '../screens/Review'

function Body({s}: {s: State}): ReactNode {
  if (isCut(s)) return <Offline />
  switch (s.screen) {
    case 'idle': return <Idle />
    case 'kinds': return <Kinds />
    case 'menu': return <MenuScreen />
    case 'option': return !s.draft || s.level < 3 ? <MenuScreen /> : s.level === 4 ? <Asking /> : <OptionSheet />
    case 'more': return <More />
    case 'review': return <Review />
    case 'pay': return <Pay />
    case 'card': return <Card />
    case 'cash': return <Cash />
    case 'fail': return <Fail />
    case 'late': return <Late />
    case 'void': return <Voided />
    case 'done': return <Done />
    case 'closed': return <Offline />
  }
}

/** 화면과 창이 바뀌었는지 보는 값. 바뀐 직후에는 누름을 받지 않는다 */
const signature = (s: State) => {
  const d = s.dialog
  return [s.screen, s.question, s.extras, isCut(s), s.busy, s.hearing === 'OFF', d?.k, d && 'title' in d ? d.title : d && 'q' in d ? JSON.stringify(d.q) : ''].join('|')
}

/** 1080×1920 화면 틀을 창 크기에 맞춰 줄인다 */
export function Frame({className, style, low, onTap, children, frame}: {className: string; style?: CSSProperties; low?: string | undefined; onTap: (a: string, v?: string) => void; children: ReactNode; frame: React.RefObject<HTMLDivElement | null>}) {
  useLayoutEffect(() => {
    const fit = () => {
      /* innerHeight 는 폰에서 1080 너비에 맞춰 축소된 값으로 나올 때가 있다 */
      const {clientWidth: w, clientHeight: h} = document.documentElement, s = Math.min(w / 1080, h / 1920)
      frame.current!.style.transform = `translate(${Math.max(0, (w - 1080 * s) / 2)}px,${Math.max(0, (h - 1920 * s) / 2)}px) scale(${s})`
    }
    fit()
    addEventListener('resize', fit)
    return () => removeEventListener('resize', fit)
  }, [frame])
  const tap = (e: MouseEvent) => {
    const el = (e.target as Element).closest<HTMLButtonElement>('[data-a]')
    if (el && !el.disabled) onTap(el.dataset['a']!, el.dataset['v'])
  }
  return <div id="k" ref={frame} className={`k ${className}`} style={style} data-low={low} onClick={tap}>{children}</div>
}

export function Stage({view, onAct}: {view: View; onAct: (a: string, v?: string) => void}) {
  const {s, menu} = view, root = useRef<HTMLDivElement>(null), guard = useRef(new TapGuard()), cut = isCut(s), {color} = s.layout!, now = signature(s), seen = useRef(now)
  useLayoutEffect(() => {
    if (seen.current !== now) guard.current.moved(performance.now(), s.level)
    seen.current = now
  }, [now, s.level])
  useEffect(() => {
    document.title = menu.catalog.name
  }, [menu])
  const tap = (a: string, v?: string) => {
    if (!guard.current.take(performance.now(), a, v, s.level)) return
    if (a === 'below') {
      const o = root.current!.querySelector('.dlg .opts') ?? root.current!.querySelector('.opts')
      return o?.scrollBy({top: o.clientHeight * 0.8, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'})
    }
    onAct(a, v)
  }
  const cls = [`l${s.level}`, s.screen === 'idle' && !cut && 'idle', s.low && s.screen !== 'idle' && 'low', s.busy && 'busy', s.contrast && 'hc', s.read && 'read', s.hearing !== 'OFF' && 'hear'].filter(Boolean).join(' ')
  return <ViewContext value={view}>
    <Frame frame={root} className={cls} low={`${menu.catalog.name}\n아래 화면에서 주문해 주세요`} style={{'--b': color, '--deep': `color-mix(in srgb,${color} 68%,#000)`} as CSSProperties} onTap={tap}>
      <div className="main" inert={!!s.dialog}>
        <Body s={s} />
        {s.screen === 'option' && s.draft && s.level < 3 && !cut && <div className="pop"><OptionSheet /></div>}
      </div>
      <Dialog />
      <Toast />
      <Pointer />
    </Frame>
  </ViewContext>
}
