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
