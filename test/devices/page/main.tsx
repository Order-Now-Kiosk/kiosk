// 화면 없이 기기만 확인하는 쪽. 시험이 window.device 로 부른다.
import {createRoot} from 'react-dom/client'
import {createBridge} from '../../../src/bridge/index'
import {cameraUse, levelAdvisor} from '../../../src/devices/index'
import type {BridgeEvent, Hello} from '../../../src/bridge/types'

const query = new URLSearchParams(location.search)
const {bridge, Panel} = createBridge({url: query.get('url'), secret: query.get('secret'), storeId: () => 'coffee', handoffPush: true, mock: !query.has('real')})
const events: BridgeEvent[] = []
const hellos: Array<Hello | null> = []
bridge.onEvent(event => events.push(event))
bridge.onHello(hello => {
  hellos.push(hello)
  document.title = hello ? `nfc ${hello.nfc} · qr ${hello.qr}` : '끊김'
})
bridge.start()
Object.assign(window, {device: {bridge, events, hellos, cameraUse, levelAdvisor}})
createRoot(document.getElementById('root')!).render(Panel ? <Panel/> : null)
