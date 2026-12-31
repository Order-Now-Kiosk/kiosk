import {describe, expect, it} from 'vitest'
import {findFaces} from '../../src/devices/faces'
import {decide, ENOUGH, MOST} from '../../src/devices/level'
import type {Look} from '../../src/devices/level'

const one = (...shares: number[]): Look => ({faces: 1, shares})
const none: Look = {faces: 0, shares: null}
const times = (n: number, look: Look) => Array<Look>(n).fill(look)

describe('글자 크기 단계 정하기', () => {
  it('한 칸이 뚜렷하면 그 단계다', () => {
    expect(decide(times(ENOUGH, one(0.9, 0.05, 0.03, 0.02)))).toBe(1)
    expect(decide(times(ENOUGH, one(0.1, 0.8, 0.1, 0)))).toBe(2)
    expect(decide(times(ENOUGH, one(0, 0.1, 0.75, 0.15)))).toBe(3)
    expect(decide(times(ENOUGH, one(0, 0, 0.3, 0.7)))).toBe(4)
  })
  it('이웃한 단계로 갈리면 둘 다에 맞는 작은 쪽이다', () => {
    expect(decide(times(ENOUGH, one(0, 0.01, 0.3, 0.69)))).toBe(3)
    expect(decide(times(ENOUGH, one(0.1, 0.4, 0.4, 0.1)))).toBe(2)
    expect(decide(times(ENOUGH, one(0.25, 0.25, 0.25, 0.25)))).toBe(2)
  })
  it('1단계인지 그보다 큰지 0.7만큼 확실하지 않으면 정하지 않는다', () => {
    expect(decide(times(ENOUGH, one(0.69, 0.31, 0, 0)))).toBeNull()
    expect(decide(times(ENOUGH, one(0.31, 0.23, 0.23, 0.23)))).toBeNull()
  })
  it('장마다 다르면 섞은 값으로 본다', () => {
    const half = ENOUGH / 2
    expect(decide([...times(half, one(0.95, 0.05, 0, 0)), ...times(half, one(0.2, 0.8, 0, 0))])).toBeNull()
    expect(decide([...times(half, one(0, 0, 0.1, 0.9)), ...times(half, one(0, 0, 0.6, 0.4))])).toBe(3)
  })
  it('얼굴이 둘 이상인 장이 하나라도 있으면 정하지 않는다', () => {
    expect(decide([one(1, 0, 0, 0), {faces: 2, shares: null}])).toBeNull()
  })
  it('얼굴이 모자라면 더 보고, 끝까지 모자라면 그만둔다', () => {
    expect(decide([])).toBe('MORE')
    expect(decide(times(ENOUGH - 1, one(1, 0, 0, 0)))).toBe('MORE')
    expect(decide([...times(ENOUGH - 1, one(1, 0, 0, 0)), none])).toBe('MORE')
    expect(decide(times(MOST, none))).toBeNull()
  })
})

describe('얼굴 네모', () => {
  function output(marks: Array<{step: number; index: number; score: number; w: number; h: number}>) {
    const out: Record<string, {data: Float32Array}> = {}
    for (const step of [8, 16, 32]) {
      const cells = (320 / step) ** 2
      for (const [name, size] of [['cls', 1], ['obj', 1], ['bbox', 4]] as const) out[`${name}_${step}`] = {data: new Float32Array(cells * size)}
    }
    for (const {step, index, score, w, h} of marks) {
      out[`cls_${step}`]!.data[index] = out[`obj_${step}`]!.data[index] = score
      out[`bbox_${step}`]!.data.set([0.5, 0.5, Math.log(w / step), Math.log(h / step)], index * 4)
    }
    return out
  }
  it('칸의 자리와 크기를 네모로 바꾸고 낮은 점수는 버린다', () => {
    const [box, ...rest] = findFaces(output([{step: 16, index: 20 * 5 + 7, score: 0.9, w: 80, h: 100}, {step: 8, index: 0, score: 0.5, w: 20, h: 20}]))
    expect(rest).toHaveLength(0)
    expect([box!.x, box!.y, box!.w, box!.h].map(Math.round)).toEqual([80, 38, 80, 100])
  })
  it('겹친 네모는 하나로, 떨어진 네모는 둘로 센다', () => {
    expect(findFaces(output([{step: 16, index: 107, score: 0.9, w: 80, h: 100}, {step: 16, index: 108, score: 0.8, w: 80, h: 100}]))).toHaveLength(1)
    expect(findFaces(output([{step: 16, index: 107, score: 0.9, w: 80, h: 100}, {step: 16, index: 115, score: 0.8, w: 80, h: 100}]))).toHaveLength(2)
  })
})
