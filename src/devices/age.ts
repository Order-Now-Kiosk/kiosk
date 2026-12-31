import type {LevelAdvisor} from '../bridge/types'

// 모델을 싣기 전까지는 늘 ‘안 됨’이다. 화면은 매장이 정한 단계로 시작한다.
export const levelAdvisor: LevelAdvisor = {
  available: async () => false,
  recommend: async () => null,
}
