import {T} from '../ui/Text'
import {useView} from '../ui/view'

/** 매장 안내는 어느 단계에서나 보인다 */
export function Notice() {
  const {s} = useView(), title = s.layout!.blocks.flatMap(b => (b.type === 'notice' && b.title.trim() ? [b.title] : []))[0]
  return title ? <div className="notice big1"><T>{title}</T></div> : null
}
