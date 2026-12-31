import {ANSWER_MS, NoAnswer, type Res, type SocketEvents, type Transport} from '../transport'

interface Message {
  ordernow: 1
  id?: string
  kind: string
  status?: number
  body?: unknown
  data?: string
  code?: number
}

/** 더미 서버가 파일만 내려 주는 곳에 있을 때. 숨긴 iframe 안에서 도는 서버와 메시지로 주고받는다 (dummy-api/docs/DUMMY.md 3절) */
export function iframeBridge(base: string, file: string): Transport {
  const url = new URL(file, base + '/'), frame = Object.assign(document.createElement('iframe'), {src: url.href, hidden: true, title: '더미 서버'})
  const waiting = new Map<string, (res: Res) => void>(), sockets = new Map<string, SocketEvents>()
  let count = 0, opened: () => void
  const ready = new Promise<void>(done => (opened = done))
  const post = (m: Omit<Message, 'ordernow'> & Record<string, unknown>) => void ready.then(() => frame.contentWindow?.postMessage({ordernow: 1, ...m}, url.origin))

  addEventListener('message', e => {
    if (e.source !== frame.contentWindow || e.origin !== url.origin) return
    const m = e.data as Message
    if (m?.ordernow !== 1) return
    if (m.kind === 'ready') return opened()
    const id = m.id ?? ''
    if (m.kind === 'response') {
      waiting.get(id)?.({status: m.status ?? 500, body: m.body ?? null})
      waiting.delete(id)
    }
    const socket = sockets.get(id)
    if (m.kind === 'opened') socket?.open()
    if (m.kind === 'message') socket?.message(m.data ?? '')
    if (m.kind === 'closed') {
      sockets.delete(id)
      socket?.close(m.code ?? 1006)
    }
  })
  // 이 서버는 화면 안에서 돌지만, 인터넷 너머에 있는 것처럼 끊긴다
  const away = () => !navigator.onLine
  addEventListener('offline', () => {
    for (const [id, socket] of [...sockets]) {
      sockets.delete(id)
      post({id, kind: 'close', code: 1000, reason: ''})
      socket.close(1006)
    }
  })
  frame.onload = () => frame.contentWindow?.postMessage({ordernow: 1, kind: 'hello'}, url.origin)
  document.body.append(frame)

  return {
    request: ({method, path, headers, body}) => new Promise((resolve, reject) => {
      if (away()) return reject(new NoAnswer('offline'))
      const id = `r${++count}`, timer = setTimeout(() => {
        waiting.delete(id)
        reject(new NoAnswer('다리'))
      }, ANSWER_MS)
      waiting.set(id, res => {
        clearTimeout(timer)
        resolve(res)
      })
      post({id, kind: 'request', method, path, headers, body: body ?? null})
    }),
    open(path, protocols, events) {
      const id = `s${++count}`
      if (away()) {
        setTimeout(() => events.close(1006))
        return {send: () => {}, close: () => {}}
      }
      sockets.set(id, events)
      post({id, kind: 'open', path, protocols})
      return {
        send: data => post({id, kind: 'send', data}),
        close: () => {
          if (!sockets.delete(id)) return
          post({id, kind: 'close', code: 1000, reason: ''})
          events.close(1000)
        },
      }
    },
  }
}
