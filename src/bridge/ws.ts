import type {OpenLine} from './client'

export const openWs = (url: string): OpenLine => events => {
  const socket = new WebSocket(url, 'ordernow.bridge.v1')
  socket.onopen = () => events.opened()
  socket.onmessage = event => events.message(String(event.data))
  socket.onclose = () => events.closed()
  return {
    send: text => {
      if (socket.readyState === WebSocket.OPEN) socket.send(text)
    },
    close: () => socket.close(),
  }
}
