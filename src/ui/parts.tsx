import type {ComponentProps, CSSProperties, ReactNode} from 'react'
import {cupScale} from '../../contracts/photo.mjs'
import type {Item, Options} from '../api/schema'
import type {Photo} from '../state/menu'
import {T} from './Text'
import {useView} from './view'

const PATHS = {
  home: 'M4 11 12 4l8 7M6 10v10h12V10',
  text: 'M3 19 8 6l5 13M5 14h6M14 19l3.500-9 3.500 9M15 16h5',
  low: 'M5 3h14v18H5zM12 7v8M8.500 12l3.500 3.500 3.500-3.500',
  mic: 'M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5.500 11a6.500 6.500 0 0 0 13 0M12 17.500V21',
  eye: 'M12 3a9 9 0 1 0 0 18zM12 3a9 9 0 0 1 0 18',
  bell: 'M5 17h14M7 17v-5a5 5 0 0 1 10 0v5M12 7V4M10 20h4',
  seat: 'M4 10h16M6 10v10M18 10v10M8 6h8M12 6v4',
  bag: 'M5 8h14l-1 13H6zM9 8V6a3 3 0 0 1 6 0v2',
  phone: 'M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM11 18h2',
  card: 'M3 6h18v12H3zM3 10h18M6.500 14.500h4',
  won: 'M4 6l4 12 4-10 4 10 4-12M3 11h18',
}
export type IconName = keyof typeof PATHS
export const iconPath = (name: IconName) => PATHS[name]
export const Icon = ({name}: {name: IconName}) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={PATHS[name]} /></svg>

/** 누르는 것은 모두 이 단추다. 누름은 App 한 곳에서 받아 두 번 눌림을 거르고 `a` 의 일을 한다 */
export function Btn({a, v, next, children, ...rest}: {a: string; v?: string; next?: boolean; children?: ReactNode} & ComponentProps<'button'>) {
  return <button type="button" data-a={a} data-v={v} data-next={next ? '' : undefined} {...rest}>{typeof children === 'string' ? <T>{children}</T> : children}</button>
}

const Img = ({photo, big, style}: {photo: Photo; big?: boolean; style?: CSSProperties}) =>
  <img className="food" src={big ? photo.url1200 : photo.url400} alt="" draggable={false} style={style} />

export interface FoodProps {
  item: Item
  options?: Options
  big?: boolean
  /** 한 줄에 놓인 컵들. 가장 큰 컵에 견주어 높이를 맞추고 바닥을 맞춘다 */
  beside?: Photo[]
}
export function Food({item, options = {}, big, beside}: FoodProps) {
  const {menu} = useView(), layers = menu.photos(item, options), first = layers[0]
  if (!first) return <b>{item.easyName}</b>
  if (layers.length > 1) return <div className={`food setpic ${menu.isBigSet(item, options) ? 'big' : ''}`}>{layers.map(p => <Img key={p.photoId} photo={p} big={big} />)}</div>
  const scale = beside ? cupScale(beside, first) : 1
  return <Img photo={first} big={big} style={scale < 1 ? {height: `${scale * 100}%`, position: 'relative', top: `${(1 - scale) * 100}%`} : undefined} />
}
export const Art = (p: FoodProps) => <div className="art"><Food {...p} /></div>

/** 하나 남았을 때는 −가 아니라 ‘빼기’라고 쓴다 */
export function Qty({id, n, max, min = 1, unit = ''}: {id: string; n: number; max: number; min?: number; unit?: string}) {
  const last = !min && n < 2
  return <div className="qty">
    <Btn a="dec" v={id} disabled={n <= min} className={last ? 'rm' : undefined} aria-label={last ? undefined : '하나 빼기'}>{last ? '빼기' : '−'}</Btn>
    <span>{n + unit}</span>
    <Btn a="inc" v={id} disabled={n >= max} aria-label="하나 더">+</Btn>
  </div>
}
