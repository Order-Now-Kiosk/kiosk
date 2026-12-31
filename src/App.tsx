import {Component, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode} from 'react'
import type {Boot, Booting} from './state/boot'
import type {Kiosk} from './state/kiosk'
import {Btn} from './ui/parts'
import {Frame, Stage} from './ui/Stage'
import {T} from './ui/Text'

const DIGITS = 8
const RELOAD_MS = 10_000

function Plain({onTap = () => {}, children}: {onTap?: (a: string, v?: string) => void; children: ReactNode}) {
  const root = useRef<HTMLDivElement>(null)
  return <Frame frame={root} className="l3" onTap={onTap}><div className="main">{children}</div></Frame>
}

/** 메뉴판을 받기 전. 서버에 닿지 않으면 주문할 수 없다고 바로 말한다 */
function Starting({stuck}: {stuck: boolean}) {
  return <Plain><div className="done sad">
    <h1><T>{stuck ? '지금은 여기서\n주문할 수 없어요' : '준비하고 있어요'}</T></h1>
    {stuck ? <p className="safe"><T>계산대에서 도와드릴게요.</T></p> : <div className="load" aria-hidden="true"><i /><i /><i /></div>}
  </div></Plain>
}

/** 점주가 만든 8자리 번호로 이 기기를 매장에 등록한다 */
function Register({boot, refused, asking}: {boot: Boot; refused: string; asking: boolean}) {
  const [code, setCode] = useState('')
  const tap = (a: string, v = '') => {
    if (asking) return
    if (a === 'digit') setCode(c => (c + v).slice(0, DIGITS))
    if (a === 'erase') setCode(c => c.slice(0, -1))
    if (a === 'enter' && code.length === DIGITS) boot.enter(code)
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => (/^\d$/.test(e.key) ? tap('digit', e.key) : e.key === 'Backspace' ? tap('erase') : e.key === 'Enter' && tap('enter'))
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })
  return <Plain onTap={tap}>
    <div className="join">
      <h1><T>{'이 키오스크를\n매장에 등록해 주세요'}</T></h1>
      <p><T>{refused || '점주 화면에서 만든 8자리 번호를 눌러 주세요.'}</T></p>
      <div className="code" aria-label={`누른 번호 ${code}`}>{Array.from({length: DIGITS}, (_, i) => <i key={i}>{code[i]}</i>)}</div>
      <div className="pad">
        {'123456789'.split('').map(n => <Btn key={n} a="digit" v={n} className="ghost">{n}</Btn>)}
        <Btn a="erase" className="ghost" aria-label="하나 지우기">지우기</Btn><Btn a="digit" v="0" className="ghost">0</Btn>
        <Btn a="enter" className="cta" disabled={asking || code.length < DIGITS}>{asking ? '확인 중' : '등록'}</Btn>
      </div>
    </div>
  </Plain>
}

/** 화면을 그리다 넘어져도 빈 화면으로 멈춰 있지 않는다. 다시 열면 끝맺지 못한 결제부터 이어 간다 */
class Fallen extends Component<{children: ReactNode}, {fallen: boolean}> {
  override state = {fallen: false}
  static getDerivedStateFromError = () => ({fallen: true})
  override componentDidCatch(): void {
    setTimeout(() => location.reload(), RELOAD_MS)
  }
  override render(): ReactNode {
    return this.state.fallen ? <Starting stuck /> : this.props.children
  }
}

function Running({kiosk}: {kiosk: Kiosk}) {
  const s = useSyncExternalStore(kiosk.store.subscribe, kiosk.store.get), view = useMemo(() => ({s, menu: s.menu!, clock: kiosk.clock}), [s, kiosk])
  // 소리 안내는 그려진 화면을 보고 읽는다
  useEffect(() => kiosk.reader.tell(), [s, kiosk])
  return <Stage view={view} onAct={kiosk.act} />
}

export function App({boot}: {boot: Boot}) {
  const b: Booting = useSyncExternalStore(boot.store.subscribe, boot.store.get), {Panel} = b
  return <>
    {b.step === 'register' ? <Register boot={boot} refused={b.refused} asking={b.asking} /> : b.kiosk ? <Fallen><Running kiosk={b.kiosk} /></Fallen> : <Starting stuck={b.stuck} />}
    {Panel && <Panel />}
  </>
}
