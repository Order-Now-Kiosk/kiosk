import {camera} from '../devices/camera'
import {listener} from '../devices/listen'
import {qrReader} from '../devices/qr'
import {writer} from '../devices/writer'
import {openInside} from './client'
import type {OpenLine} from './client'
import {fromNative, native, tellNative} from './native'
import {Program} from './program'
import type {Memory} from './program'
import {hintWords, nearWords} from './words'
import type {BridgeOptions} from './types'

const KEY = 'ordernow.mock-terminal'
const memory: Memory = {
  load: () => {
    try {
      return JSON.parse(localStorage.getItem(KEY) ?? 'null')
    } catch {
      return null
    }
  },
  save: saved => localStorage.setItem(KEY, JSON.stringify(saved)),
}

/** 화면 안의 기기 프로그램. 카메라 QR코드, NFC, 말 받아쓰기는 있으면 진짜를 쓰고, 단말기와 종이는 mock 일 때만 흉내 낸다. */
export function openLocal({handoffPush, mock}: BridgeOptions): {open: OpenLine; program: Program} {
  const scan = qrReader(text => program.scan(text))
  const ear = listener({
    hearing: state => program.hearing(state),
    partial: text => program.partial(text),
    heard: (text, ms) => program.hear(text, ms),
    failed: detail => program.micFailed(detail),
  })
  const program = new Program({
    mock,
    memory,
    host: {
      qr: scan,
      nfc: url => tellNative({type: 'nfc.set', url, push: handoffPush}),
      restart: () => location.reload(),
      voice: () => writer.state,
      voicePrepare: async (catalog, stt) => {
        writer.teach({...hintWords(catalog), near: nearWords(catalog)})
        // 흉내 낼 수 있으면 모델을 기다리지 않는다. 받을지는 조작판에서 고른다.
        if (!mock) await writer.load(stt === 'DEVICE' && writer.state.choices.big ? 'big' : 'small')
      },
      voiceStart: ear.start,
      voiceStop: ear.stop,
    },
  })

  // 브라우저의 Web NFC 는 태그를 읽고 쓰기만 하고 스스로 태그가 되지는 못한다. 껍데기가 없으면 NFC 는 없는 것이다.
  program.found('NFC', 'NONE', '브라우저는 태그가 될 수 없음')
  const nfc = new Promise<void>(done => {
    if (!native) return done()
    fromNative(message => {
      if (message.type === 'nfc.touched') program.touchPhone()
      else if (message.type === 'nfc.pushed') program.pass(message.text)
      else if (message.type === 'nfc.state') {
        program.found('NFC', message.nfc, message.detail)
        done()
      }
    })
    tellNative({type: 'nfc.hello'})
    setTimeout(done, 2000)
  })
  camera.watch(({part, detail}) => program.found('QR', part, detail))
  void writer.look()
  const parts = Promise.all([camera.ready(), nfc])

  return {open: openInside(program, parts), program}
}
