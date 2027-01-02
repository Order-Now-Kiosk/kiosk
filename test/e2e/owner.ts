import type {Kiosk} from './kiosk'

/** 점주로 들어간다. 돌려주는 것으로 점주만 하는 일을 부른다. revision 은 읽었을 때의 버전 */
export async function owner(k: Kiosk): Promise<(method: string, path: string, body?: unknown, revision?: number) => Promise<unknown>> {
  const headers: Record<string, string> = {'x-client': 'manager/1.0.0'}
  const ok = async (method: string, path: string, body: unknown = null, revision?: number) => {
    const r = await k.ask(method, path, body, revision === undefined ? headers : {...headers, 'if-match': `"${revision}"`})
    if (r.status > 299) throw new Error(`${path} ${r.status} ${JSON.stringify(r.body)}`)
    return r.body as unknown
  }
  const {challengeId} = await ok('POST', '/v1/auth/phone', {phone: '01000000000'}) as {challengeId: string}
  const {tokens} = await ok('POST', '/v1/auth/phone/verify', {challengeId, code: '123456'}) as {tokens: {accessToken: string}}
  headers['authorization'] = `Bearer ${tokens.accessToken}`
  return ok
}

interface Item {
  itemId: string
  aliases: string[]
}
interface Draft {
  publishedVersion: number
  categories: {revision: number; value: Array<{categoryId: string; itemIds: string[]}>}
  items: Array<{revision: number; value: Item}>
}

/** 점주가 메뉴를 고쳐 메뉴판을 내보낸다. 편집본에 없던 메뉴는 모든 칸을 적어 주고, 놓을 음식 종류는 shelf 에 적는다 */
export async function edit(k: Kiosk, changes: Record<string, (now: Item) => object>, shelf?: string): Promise<void> {
  const ok = await owner(k), store = `/v1/stores/${k.storeId}`
  const {publishedVersion, categories, items} = await ok('GET', `${store}/catalog-draft`) as Draft
  for (const [itemId, change] of Object.entries(changes)) {
    const {revision, value} = items.find(i => i.value.itemId === itemId) ?? {revision: 0, value: {itemId, aliases: []}}
    await ok('PUT', `${store}/items/${itemId}`, {...value, ...change(value)}, revision)
  }
  const added = Object.keys(changes).filter(id => !categories.value.some(c => c.itemIds.includes(id)))
  if (shelf && added.length) await ok('PUT', `${store}/categories`, {categories: categories.value.map(c => (c.categoryId === shelf ? {...c, itemIds: [...c.itemIds, ...added]} : c))}, categories.revision)
  await ok('POST', `${store}/catalog/publish`, {expectedCatalogVersion: publishedVersion})
}
