import {native} from '../bridge/native'
import {speaker} from './speaker'

interface Recognition extends EventTarget {
  lang: string
  continuous: boolean
  processLocally: boolean
  start(): void
  abort(): void
}
interface RecognitionClass {
  new (): Recognition
  available?(want: typeof WANT): Promise<'available' | 'downloadable' | 'downloading' | 'unavailable'>
  install?(want: typeof WANT): Promise<boolean>
}
interface ResultEvent extends Event {resultIndex: number; results: ArrayLike<ArrayLike<{transcript: string}> & {isFinal: boolean}>}

/** 브라우저의 받아쓰기는 보통 소리를 바깥 서버로 보낸다. 이 기기 안에서 끝나는 것만 쓴다. */
const WANT = {langs: ['ko-KR'], processLocally: true}
// 안드로이드 웹뷰에는 이름만 있고, 부르면 화면 프로세스가 죽는다.
const Class = native ? undefined : (globalThis as {SpeechRecognition?: RecognitionClass}).SpeechRecognition
const state = async () => (await Class?.available?.(WANT).catch(() => null)) ?? 'unavailable'

/** 우리말 받아쓰기 묶음이 없으면 받아 둔다. 다 받기 전에는 듣지 않는다. */
export async function prepareListening() {
  if ((await state()) === 'downloadable') void Class!.install!(WANT).catch(() => false)
}

export interface Ear {
  hearing(state: 'LISTENING' | 'HEARING' | 'WRITING'): void
  heard(text: string, ms: number): void
  failed(detail: string): void
}

export function listener(ear: Ear) {
  let on = false
  let now: Recognition | null = null

  async function start() {
    on = true
    if (now || (await state()) !== 'available' || !on || now) return
    const recognition = (now = Object.assign(new Class!(), {lang: 'ko-KR', continuous: true, processLocally: true}))
    let ended = performance.now()
    let broken = false
    recognition.addEventListener('speechstart', () => ear.hearing('HEARING'))
    recognition.addEventListener('speechend', () => {
      ended = performance.now()
      ear.hearing('WRITING')
    })
    recognition.addEventListener('result', event => {
      const {results, resultIndex} = event as ResultEvent
      const last = results[resultIndex]
      // 안내 음성을 내는 동안에 들린 것은 손님 말이 아니다.
      if (on && last?.isFinal && !speaker.speaking()) ear.heard(last[0]!.transcript, Math.round(performance.now() - ended))
    })
    recognition.addEventListener('error', event => {
      const {error} = event as Event & {error: string}
      if (error === 'no-speech' || error === 'aborted') return
      broken = true
      ear.failed(error === 'not-allowed' ? '마이크 권한 꺼짐' : error === 'audio-capture' ? '마이크 없음' : error)
    })
    // 한참 조용하면 스스로 끝난다. 아직 듣는 중이면 다시 켠다.
    recognition.addEventListener('end', () => {
      now = null
      if (!on || broken) return
      ear.hearing('LISTENING')
      void start()
    })
    recognition.start()
  }

  return {
    start: () => void start(),
    stop() {
      on = false
      now?.abort()
    },
  }
}
