import {fromNative, native, tellNative} from '../bridge/native'

export interface Speaker {
  /** 우리말을 이 기기 안에서 읽을 수 있는가 */
  ready(): Promise<boolean>
  /** 읽던 것을 멈추고 새로 읽는다. 다 읽으면 true, 중간에 멈추면 false */
  say(text: string): Promise<boolean>
  hush(): void
  speaking(): boolean
}

/** 안드로이드 웹뷰에는 speechSynthesis 가 없어서 껍데기가 대신 읽는다. */
function throughNative(): Speaker {
  let last = 0
  let busy = false
  let finish: (whole: boolean) => void = () => {}
  let answer: (able: boolean) => void = () => {}
  const able = new Promise<boolean>(done => (answer = done))
  fromNative(message => {
    if (message.type === 'speech.state') answer(message.ready)
    if (message.type !== 'speech.done' || message.id !== last) return
    busy = false
    finish(message.whole)
  })
  tellNative({type: 'speech.hello'})
  return {
    ready: () => able,
    say(text) {
      finish(false)
      busy = true
      tellNative({type: 'speech.say', id: ++last, text})
      return new Promise(done => (finish = done))
    },
    hush() {
      finish(false)
      busy = false
      tellNative({type: 'speech.hush'})
    },
    speaking: () => busy,
  }
}

/** 글을 바깥 서버로 보내는 목소리는 쓰지 않는다. */
function throughBrowser(): Speaker {
  const voice = () => speechSynthesis.getVoices().find(v => v.lang.startsWith('ko') && v.localService)
  let finish: (whole: boolean) => void = () => {}
  return {
    async ready() {
      if (!('speechSynthesis' in window)) return false
      // 목소리 목록은 늦게 채워진다.
      if (!speechSynthesis.getVoices().length) await Promise.race([new Promise(done => speechSynthesis.addEventListener('voiceschanged', done, {once: true})), new Promise(done => setTimeout(done, 2000))])
      return !!voice()
    },
    say(text) {
      this.hush()
      const words = Object.assign(new SpeechSynthesisUtterance(text), {lang: 'ko-KR', voice: voice() ?? null})
      return new Promise(done => {
        finish = done
        words.onend = () => done(true)
        words.onerror = () => done(false)
        speechSynthesis.speak(words)
      })
    },
    hush() {
      finish(false)
      if ('speechSynthesis' in window) speechSynthesis.cancel()
    },
    speaking: () => 'speechSynthesis' in window && speechSynthesis.speaking,
  }
}

export const speaker = native ? throughNative() : throughBrowser()
