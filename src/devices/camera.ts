import {keepSetting, setting} from './setting'

export interface CameraState {
  part: 'READY' | 'ERROR' | 'NONE'
  /** 안 되는 까닭. 직원과 조작판이 본다 */
  detail: string | null
  /** 권한을 아직 묻지 않았다 */
  ask: boolean
}

const CHOICE = 'ordernow.camera'
const RETRY_MS = 10_000
const REFUSED = '카메라 권한 꺼짐'

/**
 * 카메라 하나를 QR코드 읽기와 글자 크기 추천이 나눠 쓴다. 스트림은 하나만 열고, 아무도 안 쓰면 끈다.
 * 찍은 장면은 저장하거나 보내지 않는다.
 */
class Camera {
  state: CameraState = {part: 'NONE', detail: null, ask: false}
  private readonly watchers = new Set<(state: CameraState) => void>()
  private readonly allowWatchers = new Set<() => void>()
  private users = 0
  private opening: Promise<HTMLVideoElement | null> | null = null
  /** 끌 때마다 하나 는다. 켜는 도중에 꺼졌는지 이것으로 안다 */
  private turn = 0
  private stream: MediaStream | null = null
  private failure: string | null = null
  private later: ReturnType<typeof setTimeout> | undefined
  private hidden = false
  private allowed = true
  private started: Promise<void> | null = null

  /** 처음 한 번 부품을 찾고, 꽂고 빼는 것과 권한이 바뀌는 것을 지켜본다. */
  ready() {
    return (this.started ??= this.begin())
  }

  private async begin() {
    navigator.mediaDevices?.addEventListener?.('devicechange', () => this.again())
    // 시스템 설정에서 권한을 켜고 돌아왔을 때
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && this.again())
    const permission = await this.permission()
    permission?.addEventListener('change', () => this.again())
    await this.check()
  }

  /** 늦게 잡히거나 고장 났다 돌아온 카메라는 신호가 오지 않을 수 있다. 안 되는 동안에는 가끔 스스로 다시 본다. */
  private async retry() {
    if (this.failure && this.allowed) {
      const stream = await navigator.mediaDevices.getUserMedia({video: true}).catch(() => null)
      stream?.getTracks().forEach(t => t.stop())
      if (stream) this.failure = null
    }
    await this.check()
  }

  /** 막혔던 것을 잊고 다시 본다. */
  again() {
    this.failure = null
    return this.check()
  }

  private async permission() {
    try {
      return await navigator.permissions.query({name: 'camera' as PermissionName})
    } catch {
      return null
    }
  }

  async list(): Promise<MediaDeviceInfo[]> {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) return []
    return (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput')
  }

  async check(): Promise<CameraState> {
    const secure = window.isSecureContext && !!navigator.mediaDevices?.getUserMedia
    const [cameras, permission] = await Promise.all([this.list(), this.permission()])
    const none = this.hidden ? '없는 척' : !secure ? '보안 연결이 아님' : !cameras.length ? '카메라 없음' : null
    const wrong = permission?.state === 'denied' ? REFUSED : this.failure
    const next: CameraState = {part: none ? 'NONE' : wrong ? 'ERROR' : 'READY', detail: none ?? wrong, ask: !none && !wrong && permission?.state === 'prompt'}
    if (next.part !== 'READY') this.off()
    clearTimeout(this.later)
    // 권한은 켜면 알려 준다. 스스로 다시 켜 보면 손님에게 권한을 또 묻게 된다.
    if (secure && !this.hidden && next.part !== 'READY' && wrong !== REFUSED) this.later = setTimeout(() => void this.retry(), RETRY_MS)
    if (JSON.stringify(next) !== JSON.stringify(this.state)) {
      this.state = next
      this.watchers.forEach(fn => fn(next))
    }
    return next
  }

  watch(listener: (state: CameraState) => void) {
    this.watchers.add(listener)
    listener(this.state)
    return () => void this.watchers.delete(listener)
  }

  /** 조작판의 ‘카메라 없는 척’ */
  hide(on: boolean) {
    this.hidden = on
    void this.check()
  }

  get hiding() {
    return this.hidden
  }

  /** 손님 쪽 카메라가 기본이다. 여러 개면 조작판에서 고른 것을 기억한다. */
  choose(deviceId: string | null) {
    keepSetting(CHOICE, deviceId)
    this.off()
    void this.again()
    this.watchers.forEach(fn => fn(this.state))
  }

  get chosen() {
    return setting(CHOICE)
  }

  /** 카메라를 쓴다. 다 쓰면 돌려받은 release 를 부른다. */
  async use(): Promise<{video: HTMLVideoElement; release(): void}> {
    if (!this.allowed || this.state.part === 'NONE') throw new Error('CAMERA_OFF')
    this.users++
    let done = false
    const release = () => {
      if (done) return
      done = true
      if (--this.users === 0) this.off()
    }
    try {
      return {video: await this.open(), release}
    } catch (error) {
      release()
      throw error
    }
  }

  /** 켜는 도중에 꺼졌다 다시 켜졌으면 새로 켠 것을 기다린다. */
  private async open(): Promise<HTMLVideoElement> {
    for (;;) {
      const video = await (this.opening ??= this.on())
      if (video) return video
      if (!this.allowed || this.state.part !== 'READY') throw new Error('CAMERA_OFF')
    }
  }

  /** 켜는 사이에 꺼졌으면 늦게 온 스트림을 바로 끄고 null */
  private async on(): Promise<HTMLVideoElement | null> {
    const {turn} = this
    const pick = this.chosen
    const size = {width: {ideal: 1280}, height: {ideal: 720}, frameRate: {ideal: 15, max: 30}}
    const get = (video: MediaTrackConstraints) => navigator.mediaDevices.getUserMedia({audio: false, video})
    try {
      const front = {...size, facingMode: {ideal: 'user'}}
      const stream = await (pick ? get({...size, deviceId: {exact: pick}}).catch(() => get(front)) : get(front))
      if (turn !== this.turn) {
        stream.getTracks().forEach(t => t.stop())
        return null
      }
      this.stream = stream
      stream.getVideoTracks()[0]!.addEventListener('ended', () => {
        this.off()
        void this.check()
      })
      const video = Object.assign(document.createElement('video'), {srcObject: stream, muted: true, playsInline: true})
      await video.play()
      if (turn !== this.turn) return null
      this.failure = null
      void this.check()
      return video
    } catch (error) {
      if (turn !== this.turn) return null
      this.off()
      const name = (error as Error).name
      this.failure = name === 'NotAllowedError' ? REFUSED : name === 'NotReadableError' || name === 'AbortError' ? '다른 프로그램이 카메라를 쓰는 중' : '카메라를 켜지 못함'
      void this.check()
      throw error
    }
  }

  private off() {
    this.turn++
    this.stream?.getTracks().forEach(t => t.stop())
    this.stream = null
    this.opening = null
  }

  /** ‘카메라 안 쓰기’. 누르면 켜져 있던 카메라도 바로 끈다. */
  readonly permit = {
    allowed: () => this.allowed,
    allow: (on: boolean) => {
      if (on === this.allowed) return
      this.allowed = on
      if (!on) this.off()
      this.allowWatchers.forEach(fn => fn())
    },
    onChange: (fn: () => void) => {
      this.allowWatchers.add(fn)
      return () => void this.allowWatchers.delete(fn)
    },
  }
}

export const camera = new Camera()
