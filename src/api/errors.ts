import contract from '../../contracts/errors.json'
import type {ErrorBody} from './schema'

const KNOWN = new Map(contract.errors.map(e => [e.code, e]))

/** 서버가 거절했다. 화면은 code 를 보고 할 일을 고르고 screen 을 보인다 */
export class ApiError extends Error {
  readonly code: string
  readonly status: number
  readonly screen: string
  readonly body: Partial<ErrorBody>
  constructor(status: number, body: unknown) {
    const b = (body ?? {}) as Partial<ErrorBody>, code = b.code && KNOWN.has(b.code) ? b.code : status >= 500 ? 'INTERNAL' : 'INVALID_REQUEST'
    super(`${status} ${b.code ?? code} ${b.requestId ?? ''}`.trim())
    this.name = 'ApiError'
    this.code = code
    this.status = status
    /* 메뉴마다 다른 개수는 담는 곳이 메뉴 이름과 함께 말한다(cart.ts). 여기서는 계약이 정한 가장 큰 수다 */
    this.screen = KNOWN.get(code)!.screen.replace('{maxQuantity}', '20')
    this.body = b
  }
}
export const codeOf = (e: unknown): string => (e instanceof ApiError ? e.code : '')
