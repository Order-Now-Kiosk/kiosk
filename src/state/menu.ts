import {photoLayers} from '../../contracts/photo.mjs'
import {priceSelection, visibleGroups} from '../../contracts/price.mjs'
import type {CartLine, Catalog, Category, Item, OptionGroup, Options} from '../api/schema'
import {josa} from './words'

export type Option = OptionGroup['options'][number]
export type Photo = Catalog['photos'][number]

const one = (g: OptionGroup) => g.max === 1
/** 안 고르면 저절로 되는 것(얼음 보통, 일반 우유). 요약에 적지 않는다 */
const usual = (g: OptionGroup, o: Option) => g.min === 0 && o.optionId === g.defaultOptionId
/** ‘밥은 괜찮아요’처럼 답은 해야 하지만 고르지 않겠다는 뜻인 선택. 나머지는 모두 돈이 더 들고, 이것만 설명이 없다 */
const declines = (g: OptionGroup, o: Option) =>
  o.optionId === g.defaultOptionId && !o.note && !o.photoId && g.options.length > 1 && g.options.every(x => x === o ? !x.priceDeltaWon : x.priceDeltaWon > 0)
const isSize = (o: Option) => !!o.note?.includes('mL')
/** 쉬운 이름 옆에 메뉴판 이름을 남긴다: 쪽지에 ‘그란데’라고 적어 온 손님이 찾을 수 있게 */
const oldSize = (o: Option) => {
  const n = o.name.split(' ')[0]!
  return n !== o.easyName && isSize(o) ? n : ''
}

export class Menu {
  readonly catalog: Catalog
  private readonly items: Map<string, Item>
  constructor(catalog: Catalog) {
    this.catalog = catalog
    this.items = new Map(catalog.items.map(i => [i.itemId, i]))
  }
  item(id: string): Item | undefined {
    return this.items.get(id)
  }
  /** 팔고 있는 메뉴가 있는 종류만 */
  get categories(): Array<Category & {items: Item[]}> {
    return this.catalog.categories
      .map(c => ({...c, items: c.itemIds.flatMap(id => this.items.get(id) ?? []).filter(i => i.active)}))
      .filter(c => c.items.length)
  }
  private groupsOf(item: Item): OptionGroup[] {
    return item.groupIds.flatMap(id => this.catalog.groups.find(g => g.groupId === id) ?? [])
  }
  /** 처음에 골라 두는 것. 사진과 보이는 묶음은 아직 안 고른 단계에서도 이것으로 정한다 */
  defaults(item: Item): Options {
    const all: Options = {}
    for (const g of this.groupsOf(item)) {
      const id = item.defaultOptions?.[g.groupId]?.[0] ?? g.defaultOptionId ?? (g.min ? g.options[0]?.optionId : null)
      if (id && one(g)) all[g.groupId] = [id]
    }
    return all
  }
  /** 고른 것에 처음 값을 채운 것 */
  filled(item: Item, options: Options): Options {
    return {...this.defaults(item), ...options}
  }
  groups(item: Item, options: Options): OptionGroup[] {
    return (visibleGroups(this.catalog, item.itemId, this.filled(item, options)) ?? []) as OptionGroup[]
  }
  has(item: Item): boolean {
    return item.groupIds.length > 0
  }
  private picked(item: Item, options: Options): Array<[OptionGroup, Option]> {
    return this.groups(item, options).flatMap(g =>
      g.options.filter(o => options[g.groupId]?.includes(o.optionId)).map((o): [OptionGroup, Option] => [g, o]))
  }
  /** 고른 것까지만 더한 한 개 값 */
  unitPrice(item: Item, options: Options): number {
    return item.priceWon + this.picked(item, options).reduce((sum, [, o]) => sum + o.priceDeltaWon, 0)
  }
  /** 서버로 보내기 전에 숨은 묶음과 안 골라도 같은 값을 뺀다 */
  clean(item: Item, options: Options): Options {
    const r = priceSelection(this.catalog, {itemId: item.itemId, options, quantity: 1})
    return r.ok ? (r.options as Options) : options
  }
  private bowl(item: Item, words: string[]): string[] {
    return words.length && item.facts.rice === 'BOWL_INCLUDED' ? [...words, '공깃밥 포함'] : words
  }
  private word(o: Option, easy: boolean): string {
    if (isSize(o)) return `${easy ? o.easyName + (oldSize(o) ? `(${oldSize(o)})` : '') : o.name} ${o.note}`
    return easy ? o.summaryName ?? o.easyName : o.name
  }
  private words(item: Item, options: Options, easy: boolean) {
    return this.picked(item, options)
      .filter(([g, o]) => !usual(g, o) && !declines(g, o))
      // ‘없이’, ‘적게’만으로는 무엇이 없는지 모른다. 안 골라도 되는 묶음은 늘 풀어 쓴 이름으로 적는다
      .map(([g, o]) => ({many: !one(g), text: one(g) ? this.word(o, easy || !g.min) : easy ? o.easyName : o.name}))
  }
  describe(item: Item, options: Options, easy = true): string {
    return this.bowl(item, this.words(item, options, easy).map(w => w.text)).join(' · ') || item.serving || ''
  }
  /** 확인할 때는 빼고 넣은 것을 따로 떼어 진하게 보여 준다 */
  parts(item: Item, options: Options, easy = true): {main: string; mods: string} {
    const w = this.words(item, options, easy)
    return {
      main: this.bowl(item, w.filter(x => !x.many).map(x => x.text)).join(' · ') || item.serving || '',
      mods: w.filter(x => x.many).map(x => x.text).join(' · '),
    }
  }
  /** 기본값에서 바꾼 것만. ‘바꾼 것: 얼음 조금’ */
  extras(item: Item, options: Options): string[] {
    return this.picked(item, options).filter(([g, o]) => g.min === 0 && !usual(g, o)).map(([, o]) => o.easyName)
  }
  note(o: Option): string {
    return [oldSize(o), o.note].filter(Boolean).join(' · ')
  }
  heat(item: Item): string {
    return ['', '조금 매워요', '매워요'][item.facts.hot ?? 0] ?? ''
  }
  /** 사진과 다른 온도도 있는지 */
  otherTemp(item: Item): string {
    if (!item.groupIds.includes('temp')) return ''
    return this.defaults(item)['temp']?.[0] === 'hot' ? '차가운 것도 있어요' : '따뜻한 것도 있어요'
  }
  /** 선택에 따라 값이 달라지는지 */
  varies(item: Item): boolean {
    return this.groupsOf(item).some(g => g.min && g.options.some(o => o.priceDeltaWon))
  }
  private isSet(item: Item): boolean {
    return this.groupsOf(item).some(g => g.options.some(o => o.ticketNote))
  }
  /** ‘불고기버거 라지 세트’의 뒷말 */
  setName(item: Item, options: Options): string {
    return this.picked(item, options).filter(([, o]) => o.ticketNote).map(([, o]) => ' ' + o.name).join('')
  }
  /** ‘옵션’이라는 말 대신 무엇을 바꾸는지 적는다 */
  fixName(item: Item): string {
    if (this.isSet(item)) return '세트 · 재료 바꾸기'
    const need = this.groupsOf(item).filter(g => g.min && !g.visibleWhen), names = (need.length ? need : this.groupsOf(item)).map(g => g.easyName.replace(' 추가', ''))
    return names.join(' · ') + ' 바꾸기'
  }
  /** 안 골라도 되는 묶음을 여는 단추의 말. ‘얼음 조금, 양파 · 피클 빼기’ */
  hintOf(g: OptionGroup): string {
    const names = g.options.filter(o => !usual(g, o)).map(o => o.easyName), tail = names[0]?.split(' ').at(-1)
    const same = names.filter(n => n.includes(' ') && n.endsWith(' ' + tail))
    if (one(g)) return names[0] ?? g.easyName
    return same.length > 1 ? same.map(n => n.slice(0, -tail!.length - 1)).join(' · ') + ' ' + tail : names.slice(0, 2).join(' · ')
  }
  soldOut(sold: ReadonlySet<string>, item: {itemId: string}): boolean {
    return sold.has('item:' + item.itemId)
  }
  /** 꼭 골라야 하는데 비었거나, 고른 뒤에 품절된 묶음 */
  missing(sold: ReadonlySet<string>, item: Item, options: Options): OptionGroup[] {
    return this.groups(item, options).filter(g => {
      const ids = options[g.groupId] ?? []
      return ids.length < g.min || (one(g) && ids.some(id => sold.has(`option:${g.groupId}:${id}`)))
    })
  }
  /** 고른 뒤에 품절된 묶음과 그 선택지 */
  gone(sold: ReadonlySet<string>, item: Item, options: Options): Array<[OptionGroup, Option]> {
    return this.picked(item, options).filter(([g, o]) => sold.has(`option:${g.groupId}:${o.optionId}`))
  }
  /** 안 골라도 되는 것 가운데 품절된 것만 뺀 선택 */
  without(item: Item, options: Options, sold: ReadonlySet<string>): {options: Options; lost: Option[]} {
    const lost = this.gone(sold, item, options).filter(([g]) => !g.min)
    const left = Object.fromEntries(Object.entries(options).map(([id, ids]) => [id, ids.filter(x => !lost.some(([g, o]) => g.groupId === id && o.optionId === x))]))
    return {options: Object.fromEntries(Object.entries(left).filter(([, ids]) => ids.length)), lost: lost.map(([, o]) => o)}
  }
  /** ‘큰 컵 한 잔’의 앞말 */
  sizeOf(item: Item, options: Options): string {
    const size = this.picked(item, options).find(([, o]) => isSize(o))
    return size ? size[1].easyName + ' ' : ''
  }
  photos(item: Item, options: Options): Photo[] {
    return photoLayers(this.catalog, item.itemId, this.filled(item, options)) as Photo[]
  }
  photo(id: string): Photo | undefined {
    return this.catalog.photos.find(p => p.photoId === id)
  }
  /** 겹친 사진을 쓰는 선택지가 여럿이면 뒤의 것은 더 큰 세트다 */
  isBigSet(item: Item, options: Options): boolean {
    const all = this.filled(item, options)
    return item.photoWhen.some(w => w.layers.length > 1 && w.when.some(c => c.optionIds.indexOf(all[c.groupId]?.[0] ?? '') > 0))
  }
  /** 메뉴판 이름. 쉬운 이름과 같으면 비운다 */
  oldName(x: {name: string; easyName: string}): string {
    const k = (t: string) => t.replace(/[\s·]|와|과/g, ''), a = k(x.name), b = k(x.easyName)
    return a.includes(b) || b.includes(a) ? '' : x.name
  }
  goneText(line: Pick<CartLine, 'itemId' | 'options'>, sold: ReadonlySet<string>, easy: boolean): string {
    const item = this.item(line.itemId), hit = item && this.gone(sold, item, line.options)[0]
    return hit ? josa(easy ? hit[1].easyName : hit[1].name, '이', '가') : ''
  }
}
