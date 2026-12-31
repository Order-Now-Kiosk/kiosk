import {Api} from './client'
import type {Db} from './db'
import {isGuide, throughFrame, type Guide} from './dummy'
import {ANSWER_MS, http, NoAnswer} from './transport'

export * from './client'
export * from './db'
export * from './errors'
export * from './events'
export {NoAnswer} from './transport'

export interface Connected {
  api: Api
  /** 더미 서버만 준다. 이 번호로 스스로 등록한다 */
  codes: Record<string, string> | null
  /** 안내 파일에 더미라고 적혀 있다. 이때만 가짜 승인을 내는 모의 단말기를 쓴다 */
  dummy: boolean
  /** 더미이고 휴대폰과 상태를 나누지 않는다 */
  apart: boolean
}

/** 안내 파일이 없으면(404, JSON 아님) 실제 서버다. 못 읽은 것은 없는 것이 아니므로 NoAnswer 를 던진다 */
async function guideOf(base: string): Promise<Guide | null> {
  let res: Response
  try {
    res = await fetch(`${base}/ordernow.json`, {signal: AbortSignal.timeout(ANSWER_MS), cache: 'no-store'})
  } catch (e) {
    throw new NoAnswer((e as Error).name)
  }
  if (res.status >= 500) throw new NoAnswer(String(res.status))
  if (!res.ok) return null
  const body: unknown = await res.json().catch(() => null)
  return isGuide(body) ? body : null
}

/** 주소 하나로 붙는다. 돌려받은 Api 를 쓰는 쪽은 어떤 서버인지 모른다 */
export async function createApi(base: string, db: Db, version: string): Promise<Connected> {
  const guide = await guideOf(base)
  return {
    api: new Api(guide?.transport === 'browser' ? throughFrame(base, guide) : http(base), base, db, version),
    codes: guide?.demo?.registrationCodes ?? null,
    dummy: guide?.dummy === true,
    apart: guide?.dummy === true && guide.crossDevice === false,
  }
}
