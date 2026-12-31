import {StrictMode} from 'react'
import {createRoot} from 'react-dom/client'
import {version} from '../package.json'
import {App} from './App'
import {Boot} from './state/boot'
import './styles/kiosk.css'
import './styles/app.css'

const DUMMY = 'https://order-now-kiosk.github.io/dummy-api'
const SAVED = 'ordernow.api'
const env = import.meta.env, asked = new URLSearchParams(location.search)

/** 서버 주소. 주소창(?api=)에 적으면 이 기기에 남고, 비워 적으면(?api=) 지운다 */
function address(): string {
  const typed = asked.get('api')
  if (typed) localStorage.setItem(SAVED, typed)
  else if (typed === '') localStorage.removeItem(SAVED)
  const given = (window as {ORDERNOW_API_BASE?: string}).ORDERNOW_API_BASE
  return (typed || given || localStorage.getItem(SAVED) || env.VITE_API_BASE || DUMMY).replace(/\/+$/, '')
}

const boot = new Boot({
  base: address(), version, store: asked.get('store'),
  bridgeUrl: env.VITE_BRIDGE_URL || null, bridgeSecret: env.VITE_BRIDGE_SECRET || null, mock: (asked.get('device') || env.VITE_DEVICE) === 'mock',
})
void boot.start()
createRoot(document.getElementById('app')!).render(<StrictMode><App boot={boot} /></StrictMode>)
