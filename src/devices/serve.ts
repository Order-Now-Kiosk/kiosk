import type {Answers, FromWriter, ToWriter} from './write.worker'

export const tell = (message: FromWriter) => self.postMessage(message)

/** 일꾼이 부탁을 온 차례대로 하나씩 하고 답한다. soon 은 차례를 기다리지 않고 바로 부른다 */
export function serve<M extends ToWriter>(work: (message: M) => Answers[M['type']] | Promise<Answers[M['type']]>, soon?: (message: M) => void) {
  let turn: Promise<unknown> = Promise.resolve()
  self.onmessage = ({data: {id, message}}: MessageEvent<{id: number; message: M}>) => {
    soon?.(message)
    turn = turn.then(() => work(message)).then(value => tell({type: 'answer', id, value}), error => tell({type: 'failed', id, detail: String(error)}))
  }
}
