import {ulid} from '../../src/bridge/ulid'
import type {Kiosk, StoreId} from './kiosk'

interface Phone {
  token: {authorization: string}
  cart: {cartId: string; revision: number}
  qr: string
}
/** 앱이 하는 일: 비회원으로 시작해 메뉴를 담고 QR코드를 받는다 */
export async function phone(k: Kiosk, {storeId = 'coffee', textLevel, fulfillment = 'TAKEOUT'}: {storeId?: StoreId; textLevel?: number; fulfillment?: string | null} = {}): Promise<Phone> {
  const item = {coffee: {itemId: 'ame', options: {temp: ['ice'], size: ['l']}}, burger: {itemId: 'fries', options: {}}, korean: {itemId: 'doen', options: {}}}[storeId]
  const ok = async (path: string, body: unknown, headers: Record<string, string> = {}) => {
    const r = await k.ask('POST', path, body, headers)
    if (r.status > 299) throw new Error(`${path} ${r.status} ${JSON.stringify(r.body)}`)
    return r.body as Record<string, never>
  }
  const guest = await ok('/v1/auth/guest', {installationId: `ins_${ulid()}`, platform: 'ANDROID'}), token = {authorization: `Bearer ${guest['accessToken']}`}
  const session = await ok('/v1/sessions', {storeId, channel: 'APP', atStore: true, ...(fulfillment ? {fulfillment} : {})}, token), actionId = `act_${ulid()}`
  const cart = await ok(`/v1/carts/${session['cartId']}/commands`, {op: 'ADD', actionId, expectedRevision: session['cartRevision'], source: 'TOUCH', lines: [{...item, quantity: 1}]}, {...token, 'idempotency-key': actionId}) as unknown as Phone['cart']
  const code = await ok('/v1/handoff-codes', {cartId: cart.cartId, expectedRevision: cart.revision, ...(textLevel ? {textLevel} : {})}, token)
  return {token, cart, qr: code['qrText']!}
}
