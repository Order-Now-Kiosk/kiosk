import {createContext, useContext, useSyncExternalStore} from 'react'
import type {Menu} from '../state/menu'
import type {State} from '../state/state'
import type {Store} from '../state/store'

export interface View {
  s: State
  menu: Menu
  /** 남은 시간. 1초마다 바뀌므로 화면 전체와 따로 둔다 */
  clock: Store<{left: number}>
}
export const ViewContext = createContext<View | null>(null)
export function useView(): View {
  const view = useContext(ViewContext)
  if (!view) throw new Error('ViewContext 밖에서 그렸습니다')
  return view
}
export function Left() {
  const {clock} = useView()
  return <>{useSyncExternalStore(clock.subscribe, clock.get).left}</>
}
