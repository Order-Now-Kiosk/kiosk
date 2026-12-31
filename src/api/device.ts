import {ulid} from '../bridge/ulid'
import type {Db} from './db'
import {ApiError, codeOf} from './errors'
import type {Device, StoreId, Tokens} from './schema'

export interface Registered {
  deviceId: string
  storeId: StoreId
  label: string
  terminalId: string | null
  /** 꺼낼 수 없는 키. 브라우저 밖으로 나가지 않는다 */
  key: CryptoKey
}
const ALGORITHM = {name: 'ECDSA', namedCurve: 'P-256'}
const base64url = (bytes: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

type Post = (path: string, body: unknown, key?: string) => Promise<unknown>

/** 기기 등록과 토큰. 등록 정보는 서버 주소와 지점마다 따로 둔다 */
export class DeviceIdentity {
  current: Registered | null = null
  /** 서버 시각 − 이 기기 시각 */
  skew = 0
  private tokens: Tokens | null = null
  private asking: Promise<string> | null = null
  private readonly db: Db
  private readonly base: string
  private readonly post: Post
  constructor(db: Db, base: string, post: Post) {
    this.db = db
    this.base = base
    this.post = post
  }
  private at(storeId: string) {
    return `device|${this.base}|${storeId}`
  }
  /** 저장해 둔 등록. 지점을 안 정했으면 마지막에 쓴 것 */
  async load(storeId?: StoreId | null): Promise<Registered | null> {
    const id = storeId ?? (await this.db.get<StoreId>(`last|${this.base}`))
    this.current = (id && (await this.db.get<Registered>(this.at(id)))) || null
    if (this.current) await this.db.set(`last|${this.base}`, this.current.storeId)
    return this.current
  }
  async register(code: string, appVersion: string): Promise<Registered> {
    const pair = await crypto.subtle.generateKey(ALGORITHM, false, ['sign', 'verify']), {kty, crv, x, y} = await crypto.subtle.exportKey('jwk', pair.publicKey)
    const d = (await this.post('/v1/devices', {code, publicKeyJwk: {kty, crv, x, y}, model: 'web-kiosk', appVersion}, `dev_${ulid()}`)) as Device
    if (d.kind !== 'KIOSK') throw new ApiError(401, {code: 'CODE_REJECTED'})
    const r: Registered = {deviceId: d.deviceId, storeId: d.storeId, label: d.label, terminalId: d.terminalId, key: pair.privateKey}
    await this.db.set(this.at(d.storeId), r)
    await this.db.set(`last|${this.base}`, d.storeId)
    this.tokens = null
    return (this.current = r)
  }
  /** 서버가 이 기기를 더는 모른다 */
  async forget(): Promise<void> {
    if (this.current) await this.db.remove(this.at(this.current.storeId))
    this.current = this.tokens = null
  }
  /** 쓸 수 있는 토큰. 1분 안에 끝나면 새로 받는다 */
  token(fresh = false): Promise<string> {
    const t = this.tokens
    if (t && !fresh && Date.parse(t.expiresAt) - Date.now() - this.skew > 60_000) return Promise.resolve(t.accessToken)
    return (this.asking ??= this.ask().finally(() => (this.asking = null)))
  }
  private async ask(): Promise<string> {
    const d = this.current
    if (!d) throw new ApiError(403, {code: 'DEVICE_REVOKED'})
    const signedAt = new Date(Date.now() + this.skew).toISOString(), nonce = base64url(crypto.getRandomValues(new Uint8Array(16)))
    const signature = await crypto.subtle.sign({name: 'ECDSA', hash: 'SHA-256'}, d.key, new TextEncoder().encode(`${d.deviceId}.${signedAt}.${nonce}`))
    try {
      this.tokens = (await this.post(`/v1/devices/${d.deviceId}/token`, {signedAt, nonce, signature: base64url(signature)})) as Tokens
    } catch (e) {
      if (codeOf(e) === 'NOT_FOUND') throw new ApiError(403, {code: 'DEVICE_REVOKED'})
      throw e
    }
    return this.tokens.accessToken
  }
}
