import type {LevelAdvisor} from '../bridge/types'
import {camera} from './camera'
import type {Level} from './level'
import type {FromWorker, ToWorker} from './level.worker'

const EVERY_MS = 100
const LIMIT_MS = 6000

const rest = (ms: number) => new Promise(done => setTimeout(done, ms))
const tell = (worker: Worker, message: ToWorker) => worker.postMessage(message, message.type === 'picture' ? [message.picture] : [])
const answer = (worker: Worker) => new Promise<FromWorker>((done, fail) => {
  worker.onmessage = ({data}: MessageEvent<FromWorker>) => (data.type === 'failed' ? fail(new Error('LEVEL_WORKER')) : done(data))
  worker.onerror = () => fail(new Error('LEVEL_WORKER'))
})

async function start() {
  const worker = new Worker(new URL('./level.worker.ts', import.meta.url), {type: 'module'})
  tell(worker, {type: 'load', models: new URL(`${import.meta.env.BASE_URL}models/`, location.href).href})
  try {
    await answer(worker)
    return worker
  } catch (error) {
    worker.terminate()
    throw error
  }
}

/** 모델은 카메라가 있을 때만 받는다. 못 받으면 다음에 다시 해 본다. */
let loading: Promise<Worker | null> | null = null
const load = () => (loading ??= start().catch(() => (loading = null)))

async function available() {
  await camera.ready()
  return camera.permit.allowed() && camera.state.part === 'READY' && !!(await load())
}

async function look(signal: AbortSignal): Promise<Level | null> {
  const worker = !signal.aborted && (await available()) && (await load())
  if (!worker) return null
  const used = await camera.use().catch(() => null)
  if (!used) return null
  const from = performance.now()
  try {
    tell(worker, {type: 'start'})
    while (!signal.aborted && camera.permit.allowed() && performance.now() - from < LIMIT_MS) {
      await rest(EVERY_MS)
      // 막 켠 카메라의 처음 몇 장은 어둡다.
      if (used.video.currentTime < 0.5) continue
      tell(worker, {type: 'picture', picture: await createImageBitmap(used.video)})
      const said = await answer(worker)
      if (said.type === 'done') return signal.aborted || !camera.permit.allowed() ? null : said.level
    }
    return null
  } catch {
    return null
  } finally {
    used.release()
    // 걸린 시간만 이 기기의 성능 기록에 남는다.
    performance.measure('ordernow.level', {start: from})
  }
}

let turn: Promise<unknown> = Promise.resolve()
export const levelAdvisor: LevelAdvisor = {
  available,
  recommend: signal => {
    const next = turn.then(() => look(signal))
    turn = next
    return next
  },
}
