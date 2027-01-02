import {afterEach, describe, expect, it, vi} from 'vitest'
import type {Lesson} from '../../src/devices/tiny'
import type {FromWriter, ToWriter} from '../../src/devices/tiny.worker'

const menu = (name: string): Lesson => ({words: [name], near: {words: [{text: name, kind: 'menu'}], known: []}})

/** 일꾼이 답을 보내기 직전에 메뉴판을 바꿀 수 있다. 받아쓴 글 대신 그때 알고 있는 메뉴를 돌려준다. */
async function setup() {
  vi.resetModules()
  const storage = {getItem: vi.fn(() => 'big'), setItem: vi.fn()}
  const worker = {
    models: [] as string[],
    known: '',
    failHints: false,
    beforeReply: (_message: ToWriter) => {},
  }
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('location', new URL('https://kiosk.test/'))
  vi.stubGlobal('fetch', async () => new Response(new ArrayBuffer(44 + 32_000)))
  vi.stubGlobal('Worker', class {
    onmessage!: (event: {data: FromWriter}) => void
    terminate() {}
    postMessage({id, message}: {id: number; message: ToWriter}) {
      queueMicrotask(() => {
        worker.beforeReply(message)
        if (message.type === 'open') worker.models.push(message.model)
        if (message.type === 'hints') {
          if (worker.failHints) return this.onmessage({data: {type: 'failed', id, detail: '힌트 오류'}})
          worker.known = message.lesson.words[0] ?? ''
        }
        this.onmessage({data: {type: 'answer', id, value: message.type === 'write' ? worker.known : null}})
      })
    }
  })
  const {writer} = await import('../../src/devices/writer')
  return {writer, worker, storage}
}

afterEach(() => { vi.unstubAllGlobals() })

describe('받아쓰기 준비', () => {
  it.each([null, '김치찌개'])('시험 녹음을 적는 중에 메뉴판이 두 번 바뀌면 마지막 메뉴를 익힌 뒤에 준비됐다고 알린다 (처음 메뉴 %s)', async initial => {
    const {writer, worker} = await setup()
    if (initial) writer.teach(menu(initial))
    const ready: string[] = []
    writer.watch(() => { if (writer.usable) ready.push(worker.known) })
    let first = true
    worker.beforeReply = message => {
      if (message.type === 'write' && first) {
        first = false
        writer.teach(menu('아메리카노'))
      } else if (message.type === 'hints' && message.lesson.words[0] === '아메리카노') {
        writer.teach(menu('불고기버거'))
      }
    }
    await writer.load()
    expect(ready).toEqual(['불고기버거'])
    expect(await writer.write(new Float32Array(1600))).toBe('불고기버거')
  })

  it('전에 고른 모델과 관계없이 내장 모델만 한 번 열고 매장이 바뀌면 바로 새 메뉴로 듣는다', async () => {
    const {writer, worker, storage} = await setup()
    writer.teach(menu('순두부찌개'))
    await Promise.all([writer.load(), writer.load()])
    expect(writer.state).toMatchObject({step: 'READY', name: 'tinyasr-ko'})
    expect(storage.getItem).not.toHaveBeenCalled()
    expect(storage.setItem).not.toHaveBeenCalled()
    expect(worker.known).toBe('순두부찌개')
    writer.teach(menu('자몽 에이드'))
    const sound = new Float32Array(1600)
    expect(await writer.glance(sound)).toBe('자몽 에이드')
    expect(await writer.write(sound)).toBe('자몽 에이드')
    expect(worker.models).toEqual(['https://kiosk.test/models/ko.tiny'])
  })

  it('매장이 바뀌기 전에 맡긴 중간 글과 최종 글은 늦게 받아도 버린다', async () => {
    const {writer} = await setup()
    writer.teach(menu('아메리카노'))
    await writer.load()
    const audio = new Float32Array(1600)
    const live = writer.glance(audio), final = writer.write(audio)
    writer.teach(menu('단품 버거'))
    expect(await Promise.all([live, final, writer.write(audio)])).toEqual(['', '', '단품 버거'])
    writer.teach({words: [], near: {words: [], known: []}})
    expect(await writer.write(audio)).toBe('')
  })

  it('새 판을 익히지 못하면 지운 메뉴가 남은 채로 듣지 않고 다음 준비에서 복구한다', async () => {
    const {writer, worker} = await setup()
    writer.teach(menu('자몽 에이드'))
    await writer.load()
    worker.failHints = true
    writer.teach(menu('유자차'))
    const audio = new Float32Array(1600)
    const during = writer.write(audio)
    await writer.load()
    expect(writer.state.step).toBe('ERROR')
    expect(await during).toBe('')
    expect(await writer.write(audio)).toBe('')
    worker.failHints = false
    await writer.load()
    expect(await writer.write(audio)).toBe('유자차')
  })
})
