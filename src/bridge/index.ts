import {BridgeClient} from './client'
import {openLocal} from './local'
import {createPanel} from './Panel'
import type {BridgeOptions, BridgeSetup} from './types'
import {openWs} from './ws'

/** 주소가 있으면 밖의 기기 프로그램에 붙고, 없으면 화면 안의 것을 쓴다. 어느 쪽이든 mock 이 아니면 흉내 내는 부품을 쓰지 않는다. */
export function createBridge(options: BridgeOptions): BridgeSetup {
  if (options.url) return {bridge: new BridgeClient(openWs(options.url), options.secret, options.mock), Panel: null}
  const {open, program} = openLocal(options)
  return {bridge: new BridgeClient(open, options.secret), Panel: options.mock ? createPanel(program, options.storeId) : null}
}
