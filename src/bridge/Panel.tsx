import {useEffect, useState, useSyncExternalStore} from 'react'
import type {FormEvent, ReactNode} from 'react'
import {camera} from '../devices/camera'
import {writer} from '../devices/writer'
import type {Size, Writing} from '../devices/writer'
import type {Key, Part, Print, Program, State} from './program'
import {SCENES} from './program'
import type {MockScene} from './messages'
import ticketLogo from './ticket-logo.png'

const SCENE_NAMES: Record<MockScene, string> = {
  APPROVE: '승인',
  DECLINE: '거절',
  NO_RESULT_THEN_APPROVED: '답 없음 → 조회하니 승인',
  NO_RESULT_THEN_NOT_FOUND: '답 없음 → 조회하니 거래 없음',
  CARD_LEFT_IN: '카드를 안 뺌',
  PAPER_OUT: '종이 없음',
  NFC_ONLY: 'NFC만 있는 기기',
  QR_ONLY: 'QR코드 읽는 창만 있는 기기',
  QR_SCAN: '받을 수 없는 QR코드를 차례로',
  NFC_ERROR: 'NFC 고장 났다가 돌아옴',
  HEADSET_UNPLUGGED: '이어폰을 꽂았다가 빠짐',
  DISCONNECT_AFTER_APPROVE: '승인 직후 연결 끊김',
  VOICE_SCRIPT: '적어 둔 말을 차례로 들음',
  VOICE_TOO_SLOW: '받아쓰기가 느린 기기',
}
const PAYMENT: MockScene[] = ['APPROVE', 'DECLINE', 'NO_RESULT_THEN_APPROVED', 'NO_RESULT_THEN_NOT_FOUND', 'CARD_LEFT_IN', 'DISCONNECT_AFTER_APPROVE']
const PARTS: Record<Part, string> = {READY: '됨', ERROR: '고장', NONE: '없음'}
const KEYS: Array<[Key, string, string]> = [['BACK', '◀', '앞 화면'], ['UP', '▲', '이전'], ['OK', '●', '고르기'], ['DOWN', '▼', '다음'], ['AGAIN', '▶', '다시 듣기'], ['STAFF', '직원', '직원 부르기']]
const LIGHTS: Record<State['led']['target'], string> = {NFC: '휴대폰 대는 곳', QR: 'QR코드 대는 곳', CARD: '카드 넣는 곳', PAPER: '종이 나오는 곳', NONE: '꺼짐'}
const PAPERS: Array<[State['printer'], string]> = [['READY', '있음'], ['PAPER_LOW', '모자람'], ['PAPER_OUT', '없음']]

const CSS = `
.mockp{position:fixed;z-index:2147483000;right:0;top:0;bottom:0;width:288px;box-sizing:border-box;padding:12px;overflow:auto;background:#1d2127;color:#e8eaed;font:13px/1.45 system-ui,sans-serif;word-break:keep-all;user-select:none}
.mockp *{box-sizing:border-box;font:inherit;color:inherit}
.mockp header{display:flex;justify-content:space-between;align-items:center;font-weight:700;margin-bottom:8px}
.mockp section{border-top:1px solid #3a414b;padding:9px 0}
.mockp h4{margin:0 0 6px;font-size:12px;font-weight:600;color:#a9b1bc}
.mockp button,.mockp select,.mockp input[type=text]{min-height:32px;border:1px solid #4a525e;border-radius:6px;background:#2a3038;padding:4px 9px}
.mockp button{cursor:pointer;text-align:center}.mockp button:disabled{opacity:.4;cursor:default}.mockp button[aria-pressed=true]{background:#e8eaed;color:#1d2127}
.mockp-row{display:flex;gap:6px;flex-wrap:wrap}.mockp-row>*{flex:1 1 auto}.mockp select{width:100%}.mockp input[type=text]{flex:1 1 0;min-width:0}
.mockp label{display:flex;white-space:nowrap;gap:6px;align-items:center;margin-top:6px}.mockp p{margin:4px 0 0}
.mockp-paper{background:#fff;color:#111;padding:10px;margin-top:6px;white-space:pre-wrap;font:12px/1.5 ui-monospace,monospace;max-height:320px;overflow:auto}.mockp-paper div+div{margin-top:18px}.mockp-paper img{display:block;width:192px;margin:18px auto 0}
.mockp-ask{position:fixed;z-index:2147483000;left:50%;top:12px;transform:translateX(-50%);width:min(420px,calc(100vw - 24px));box-sizing:border-box;padding:14px 16px;border-radius:12px;background:#1d2127;color:#e8eaed;box-shadow:0 6px 28px #0006;font:15px/1.5 system-ui,sans-serif;word-break:keep-all}
.mockp-ask b{display:block;font-size:16px}.mockp-ask p{margin:2px 0 0;color:#c3c9d2}.mockp-ask div{display:flex;gap:8px;margin-top:10px}
.mockp-ask button{flex:1;min-height:44px;border:1px solid #4a525e;border-radius:8px;background:#2a3038;color:inherit;font:inherit;text-align:center;cursor:pointer}.mockp-ask button.go{background:#e8eaed;color:#1d2127;font-weight:600}
.mockp progress,.mockp-ask progress{width:100%;margin-top:8px;color-scheme:dark;accent-color:#8a97ff}
.mockp-tab{position:fixed;z-index:2147483000;right:0;bottom:0;writing-mode:vertical-rl;padding:10px 4px;border:0;border-radius:8px 0 0 0;background:#1d2127;color:#e8eaed;font:12px/1 system-ui,sans-serif;opacity:.75;cursor:pointer}`

const won = (n: number) => `${n.toLocaleString('ko-KR')}원`
function printed(p: Print): string {
  if (p.kind === 'ticket') {
    const b = p.body
    return [
      p.again ? '[다시 뽑음]' : '', b.storeName, `번호 ${b.number}`, `${b.fulfillmentLabel}${b.counter ? ` · ${b.counter}` : ''}`,
      ...b.lines.map(l => `${l.label} × ${l.quantity}${l.detail ? `\n  ${l.detail}` : ''}`), `합계 ${won(b.totalWon)}`, b.printedAt,
    ].filter(Boolean).join('\n')
  }
  const b = p.body
  return [
    '영수증', `사업자 ${b.businessNo}`, ...b.lines.map(l => `${l.label} × ${l.quantity}  ${won(l.amountWon)}`),
    `공급가 ${won(b.supplyWon)} · 부가세 ${won(b.vatWon)}`, `합계 ${won(b.totalWon)}`,
    b.cardName ? `${b.cardName} ${b.maskedPan ?? ''}` : '', b.approvalNo ? `승인 ${b.approvalNo}` : '',
  ].filter(Boolean).join('\n')
}

const size = (mb: number) => (mb >= 1000 ? `${(mb / 1000).toFixed(1)}GB` : `${mb}MB`)
const STEPS: Record<Writing['step'], string> = {
  NONE: '이 기기에서는 안 됨', ABSENT: '아직 받지 않음', LOADING: '켜는 중', READY: '됨', TOO_SLOW: '되지만 느린 기기', ERROR: '고장',
}
const useWriting = () => useSyncExternalStore(fn => writer.watch(fn), () => writer.state)

/** 키오스크 틀(9:16) 오른쪽에 조작판이 들어갈 자리가 남는가 */
const roomy = () => (innerWidth - Math.min(innerWidth, (innerHeight * 9) / 16)) / 2 >= 292

function Section({title, children}: {title: string; children: ReactNode}) {
  return <section><h4>{title}</h4>{children}</section>
}

function Say({label, hint, onSay}: {label: string; hint: string; onSay(text: string): void}) {
  const [text, setText] = useState('')
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (text.trim()) onSay(text.trim())
  }
  return <form className="mockp-row" onSubmit={submit}><input type="text" value={text} placeholder={hint} aria-label={label} onChange={e => setText(e.target.value)}/><button>{label}</button></form>
}

/** ‘말로 주문’을 켰는데 아직 진짜로 들을 수 없을 때 그 까닭과 할 일을 알린다. 매장의 키오스크에는 나오지 않는다 */
function Ask({listening, mic, program}: {listening: boolean; mic: string | null; program: Program}) {
  const {step, percent, detail, choices, size: chosen} = useWriting()
  const [shut, setShut] = useState(false)
  const [asked, setAsked] = useState(false)
  useEffect(() => setShut(false), [listening])
  const ready = step === 'READY' || step === 'TOO_SLOW'
  const get = () => {
    setAsked(true)
    void writer.load()
  }
  const close = () => {
    setShut(true)
    setAsked(false)
  }
  if (shut || (ready && !mic ? !asked || listening : !listening && !(asked && step !== 'ABSENT'))) return null
  const [title, lines, again] = mic && ready ? ['마이크를 쓸 수 없어요', [`${mic}.`, '켠 뒤에 ‘말로 주문’을 다시 눌러 주세요.']]
    : ready ? ['이제 말로 주문할 수 있어요', ['‘말로 주문’을 누르고 말해 보세요.']]
    : step === 'LOADING' ? [percent === null ? '받아쓰기 모델을 켜고 있어요' : `받아쓰기 모델을 받고 있어요 ${percent}%`, ['다 되면 바로 들을게요.']]
    : step === 'NONE' ? ['이 기기에서는 목소리를 듣지 못해요', [`${detail ?? '메모리가 모자라요'}.`]]
    : step === 'ERROR' ? [detail ?? '받아쓰기 모델을 켜지 못했어요', ['인터넷과 남은 저장 공간을 확인해 주세요.'], '다시 받기']
    : ['진짜 목소리로 주문해 볼까요?', ['받아쓰기 모델을 한 번만 받으면 돼요.', '목소리는 이 기기 밖으로 나가지 않아요.'], `받기 (${size(choices[chosen] ?? 0)})`]
  return <div className="mockp-ask" role="status">
    <b>{title}</b>{(lines as string[]).map(x => <p key={x}>{x}</p>)}
    {step === 'LOADING' && <progress max={100} value={percent ?? undefined}/>}
    {listening && (!ready || mic) && <><p>지금은 아래 말을 눌러서 해 볼 수 있어요.</p>
      <div>{program.examples.map(t => <button key={t} onClick={() => program.pretendTalk(t)}>{`“${t}”`}</button>)}</div></>}
    <div><button onClick={close}>{again ? '나중에' : '닫기'}</button>{again && <button className="go" onClick={get}>{again}</button>}</div>
  </div>
}

function VoiceRow({mic}: {mic: string | null}) {
  const {step, percent, detail, choices, size: chosen, selfTestMs, name} = useWriting()
  const names: Record<Size, string> = {small: '작은 모델', big: '큰 모델 (더 정확)'}
  return <>
    <p>진짜 목소리: {STEPS[step]}{percent === null ? '' : ` ${percent}%`}{detail ? ` (${detail})` : ''}{selfTestMs === null ? '' : ` · 3초 말에 ${(selfTestMs / 1000).toFixed(1)}초`}</p>
    {name && <p>{name}</p>}
    {mic && <p>마이크: {mic}</p>}
    {step === 'LOADING' && <progress max={100} value={percent ?? undefined}/>}
    {step !== 'NONE' && step !== 'LOADING' && <div className="mockp-row" style={{marginTop: 6}}>
      {(Object.keys(choices) as Size[]).map(x => <button key={x} aria-pressed={x === chosen && !!name} onClick={() => void writer.load(x)}>{names[x]} {size(choices[x]!)}</button>)}
    </div>}
  </>
}

/** 모의 기기를 손으로 움직이는 판. 제품 화면이 아니며 실제 기기 프로그램에 붙으면 나오지 않는다. */
export function createPanel(program: Program, storeId: () => string | null) {
  const watch = (fn: () => void) => program.watch(fn)
  const read = () => program.state

  function PartRow({name, title}: {name: 'NFC' | 'QR'; title: string}) {
    const {real, pretend} = useSyncExternalStore(watch, read)
    return <label>{title}<select value={pretend[name] ?? ''} onChange={e => program.pretend(name, (e.target.value || null) as Part | null)}>
      <option value="">실제: {PARTS[real[name]]}</option>
      {(Object.keys(PARTS) as Part[]).map(p => <option key={p} value={p}>{PARTS[p]} (척)</option>)}
    </select></label>
  }

  function CameraRow() {
    const [state, setState] = useState(camera.state)
    const [list, setList] = useState<MediaDeviceInfo[]>([])
    const [allowed, setAllowed] = useState(camera.permit.allowed())
    useEffect(() => camera.watch(next => {
      setState(next)
      void camera.list().then(setList)
    }), [])
    useEffect(() => camera.permit.onChange(() => setAllowed(camera.permit.allowed())), [])
    return <>
      <p>카메라: {PARTS[state.part]}{state.detail ? ` (${state.detail})` : ''}{state.ask ? ' · 권한을 아직 묻지 않음' : ''}{allowed ? '' : ' · 손님이 끔'}</p>
      <label><input type="checkbox" checked={camera.hiding} onChange={e => camera.hide(e.target.checked)}/>카메라 없는 척</label>
      {state.part === 'ERROR' && <button onClick={() => void camera.again()}>카메라 다시 찾기</button>}
      {list.length > 1 && <label>쓸 카메라<select value={camera.chosen ?? ''} onChange={e => camera.choose(e.target.value || null)}>
        <option value="">손님 쪽 (저절로)</option>
        {list.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `카메라 ${i + 1}`}</option>)}
      </select></label>}
    </>
  }

  return function Panel() {
    const s = useSyncExternalStore(watch, read)
    const [open, setOpen] = useState(roomy)
    const [note, setNote] = useState('')
    const ask = <Ask listening={s.voice !== 'OFF'} mic={s.mic} program={program}/>
    if (!open) return <><style>{CSS}</style><button className="mockp-tab" onClick={() => setOpen(true)}>모의 기기</button>{ask}</>
    const scan = (text: string) => setNote(program.scan(text) ? '' : '지금은 읽는 창이 꺼져 있어요.')
    return <>{ask}<aside className="mockp" aria-label="모의 기기">
      <style>{CSS}</style>
      <header>모의 기기<button onClick={() => setOpen(false)}>접기</button></header>

      <Section title={s.payment ? `카드 단말기 · ${won(s.payment.amountWon)} ${s.payment.reading ? '결제하는 중' : '카드를 기다리는 중'}` : '카드 단말기 · 쉬는 중'}>
        <div className="mockp-row">
          <button disabled={s.card === 'IN'} onClick={() => program.insertCard()}>카드 넣기</button>
          <button disabled={s.card === 'IN' || !s.payment} onClick={() => program.insertCard(true)}>카드 대기</button>
          <button disabled={s.card === 'OUT'} onClick={() => program.removeCard()}>카드 빼기</button>
        </div>
        <label>다음 결제<select value={PAYMENT.includes(s.scene) ? s.scene : 'APPROVE'} onChange={e => program.setScene(e.target.value as MockScene, true)}>
          {PAYMENT.map(x => <option key={x} value={x}>{SCENE_NAMES[x]}</option>)}
        </select></label>
        <label><input type="checkbox" checked={s.auto} onChange={e => program.setAuto(e.target.checked)}/>카드와 종이를 저절로</label>
      </Section>

      <Section title={`불빛 · ${LIGHTS[s.led.target]}${s.led.mode === 'PULSE' ? ' (깜빡임)' : s.led.mode === 'SOLID' ? ' (켜짐)' : ''}`}>
        {s.sound && <p>소리: {LIGHTS[s.sound.target]}에서 {s.sound.repeatMs / 1000}초마다</p>}
        <p>QR코드 읽는 창: {s.qrOn ? '켜짐' : '꺼짐'} · NFC 태그: {s.nfcUrl ? '주소 있음' : '비어 있음'}</p>
      </Section>

      <Section title="종이">
        <div className="mockp-row">{PAPERS.map(([v, name]) => <button key={v} aria-pressed={s.printer === v} onClick={() => program.setPaper(v)}>{name}</button>)}</div>
        {s.paper.length > 0 && <><div className="mockp-paper">{s.paper.map((p, i) => <div key={i}>{printed(p)}</div>)}<img src={ticketLogo} alt="" /></div><button onClick={() => program.takePaper()}>번호표 가져가기</button></>}
      </Section>

      <Section title="이어폰과 키패드">
        <button aria-pressed={s.headset} onClick={() => program.setHeadset(!s.headset)}>{s.headset ? '이어폰 빼기' : '이어폰 꽂기'}</button>
        <div className="mockp-row" style={{marginTop: 6}}>{KEYS.map(([key, mark, name]) => <button key={key} aria-label={name} title={name} onClick={() => program.press(key)}>{mark}</button>)}</div>
      </Section>

      <Section title="휴대폰 주문">
        <Say label="읽기" hint={`ON1/${storeId() ?? '매장'}/22자`} onSay={scan}/>
        <div className="mockp-row" style={{marginTop: 6}}><button disabled={program.part('NFC') !== 'READY'} onClick={() => program.touchPhone()}>휴대폰이 닿음 (NFC)</button></div>
        {note && <p>{note}</p>}
      </Section>

      <Section title={`말로 주문 · ${s.voice === 'OFF' ? '듣지 않음' : '듣는 중'}`}>
        <Say label="말하기" hint="아이스 아메리카노 하나 줘" onSay={text => program.hear(text, 420)}/>
        <VoiceRow mic={s.mic}/>
      </Section>

      <Section title="부품">
        <PartRow name="NFC" title="NFC"/>
        <PartRow name="QR" title="QR코드"/>
        <CameraRow/>
      </Section>

      <Section title="장면">
        <select aria-label="장면" value={s.scene} onChange={e => program.setScene(e.target.value as MockScene)}>
          {SCENES.map(x => <option key={x} value={x}>{SCENE_NAMES[x]}</option>)}
        </select>
      </Section>
    </aside></>
  }
}
