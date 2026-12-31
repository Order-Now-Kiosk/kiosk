import {describe, expect, it} from 'vitest'
import {TapGuard} from '../../src/ui/tapGuard'

describe('두 번 눌림 막기', () => {
  it.each([[1, 300], [2, 300], [3, 450], [4, 450]] as const)('%i단계: 같은 단추는 %ims 안에 한 번만', (level, ms) => {
    const g = new TapGuard()
    expect(g.take(0, 'inc', 'a', level)).toBe(true)
    expect(g.take(ms - 1, 'inc', 'a', level)).toBe(false)
    expect(g.take(ms, 'inc', 'a', level)).toBe(true)
  })
  it('다른 단추는 기다리지 않는다', () => {
    const g = new TapGuard()
    expect(g.take(0, 'inc', 'a', 1)).toBe(true)
    expect(g.take(10, 'inc', 'b', 1)).toBe(true)
  })
  it.each([[1, 500], [2, 500], [3, 800], [4, 800]] as const)('%i단계: 화면이 바뀌고 %ims 동안은 아무것도 안 받는다', (level, ms) => {
    const g = new TapGuard()
    g.moved(0, level)
    expect(g.take(ms - 1, 'item', 'x', level)).toBe(false)
    expect(g.take(ms, 'item', 'x', level)).toBe(true)
  })
  it('직원 부르기는 언제나 받는다', () => {
    const g = new TapGuard()
    g.moved(0, 4)
    expect(g.take(1, 'staff', undefined, 4)).toBe(true)
    expect(g.take(2, 'staff', undefined, 4)).toBe(true)
  })
})
