export interface Req {
  method: string
  path: string
  headers: Record<string, string>
  body: unknown
}
export interface Res {
  status: number
  body: unknown
}
export interface SocketEvents {
  open(): void
  message(data: string): void
  close(code: number): void
}
export interface Socket {
  send(data: string): void
  close(): void
}
/** 서버에 닿는 길. 위쪽은 HTTP 인지 더미 다리인지 모른다 */
export interface Transport {
  request(req: Req): Promise<Res>
  open(path: string, protocols: string[], events: SocketEvents): Socket
}

/** 답을 받지 못했다. 서버가 거절한 것과 다르다 */
export class NoAnswer extends Error {
  constructor(detail: string) {
    super(`서버에 닿지 않음: ${detail}`)
    this.name = 'NoAnswer'
  }
}
export const ANSWER_MS = 10_000

export function http(base: string): Transport {
  return {
    async request({method, path, headers, body}) {
      try {
        const res = await fetch(base + path, {
          method, headers: body === undefined ? headers : {...headers, 'content-type': 'application/json'}, body: body === undefined ? null : JSON.stringify(body),
          signal: AbortSignal.timeout(ANSWER_MS), cache: 'no-store',
        })
        const text = await res.text()
        let parsed: unknown = null
        try {
          parsed = text ? JSON.parse(text) : null
        } catch {
          // 사이에 낀 장비가 준 HTML 오류. 상태만 본다
        }
        return {status: res.status, body: parsed}
      } catch (e) {
        throw new NoAnswer((e as Error).name)
      }
    },
    open(path, protocols, events) {
      const ws = new WebSocket(base.replace(/^http/, 'ws') + path, protocols)
      ws.onopen = events.open
      ws.onmessage = e => events.message(String(e.data))
      ws.onclose = e => events.close(e.code)
      return {send: data => ws.readyState === WebSocket.OPEN && ws.send(data), close: () => ws.close()}
    },
  }
}
