import type {Transport} from '../transport'
import {iframeBridge} from './bridge'

/** 더미 서버만 내놓는 안내 파일. 실제 서버에는 없다 */
export interface Guide {
  api: 'ordernow'
  dummy: boolean
  transport: 'http' | 'browser'
  bridge?: string
  crossDevice?: boolean
  demo?: {registrationCodes?: Record<string, string>}
}
export const isGuide = (x: unknown): x is Guide => (x as Guide | null)?.api === 'ordernow'
export const throughFrame = (base: string, guide: Guide): Transport => iframeBridge(base, guide.bridge ?? 'bridge.html')
