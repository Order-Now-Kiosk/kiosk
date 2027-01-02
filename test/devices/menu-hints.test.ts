import {describe, expect, it, vi} from 'vitest'
import {examples, hintWords, nearWords} from '../../src/bridge/words'
import {Near, TINY} from '../../src/devices/near'
import {Tiny} from '../../src/devices/tiny'

const item = (name: string, aliases: string[] = []) => ({name, easyName: name, aliases, unit: '접시', groupIds: ['sauce'], active: true})
const shop = (...items: ReturnType<typeof item>[]) => ({
  items, alternatives: [],
  groups: ['sauce', 'old'].map((groupId, i) => ({
    groupId, options: [{name: i ? '체리잼' : '고수 빼기', easyName: i ? '체리잼' : '고수 없이'}],
  })),
})
const lesson = (catalog: ReturnType<typeof shop>) => ({...hintWords(catalog), near: nearWords(catalog)})

describe('매장 메뉴판으로 만드는 받아쓰기 힌트', () => {
  it('추가된 메뉴의 이름과 별칭을 읽고, 판매를 끝낸 메뉴와 그 메뉴만 쓰던 선택지는 잊는다', () => {
    const menu = shop({...item('체리파이', ['체리빵']), active: false, groupIds: ['old']}, item('닭꼬치 사테', ['사테']), item('월남쌈', ['월쌈']))
    const {words, near} = lesson(menu)
    expect(words).toEqual(expect.arrayContaining(['닭꼬치 사테', '사테', '월쌈 한 접시', '월남쌈', '고수 빼기']))
    for (const old of ['체리파이', '체리빵', '체리잼']) {
      expect(words).not.toContain(old)
      expect(near.words.map(w => w.text)).not.toContain(old)
    }
    expect(examples(menu)).toEqual(['닭꼬치 사테 하나 줘', '월남쌈 얼마예요?'])
    expect(lesson(shop()).near.words.some(w => w.kind === 'menu' || w.kind === 'option')).toBe(false)
  })

  it('두 메뉴가 함께 쓰는 이름도 잘못 들으면 되찾는다. 어느 메뉴인지는 서버가 묻는다', () => {
    const {near} = lesson(shop(item('딸기 타르트', ['타르트']), item('레몬 타르트', ['타르트'])))
    const found = new Near(near.words, near.known, TINY).candidates('타르투 두 개 주세요').menus
    expect(found.map(m => m.menu)).toEqual(['타르트'])
  })

  it('매장명이 아닌 메뉴판에서 이름을 고르고 줄바꿈·자모 분리를 정리한다', () => {
    const {words, near} = lesson(shop(item('닭꼬치\n사테'.normalize('NFD'), ['사테'])))
    expect(words[0]).toBe('닭꼬치 사테')
    expect(near.words[0]!.text).toBe('닭꼬치 사테')
    expect(words.some(w => w.includes('\n'))).toBe(false)
  })

  it('이름을 별칭보다 먼저 싣고 첫 힌트 한도를 넘은 새 메뉴도 다시 찾는다', () => {
    const many = Array.from({length: 1600}, (_, i) => item('오늘의 메뉴' + i, ['별명' + i]))
    const {words, near} = lesson(shop(...many, item('참치마요')))
    expect(words).toHaveLength(1600)
    expect(words.at(-1)).toBe('오늘의 메뉴1599')
    const listen = new Near(near.words, near.known, TINY)
    expect(listen.candidates('참치마유 두 개 주세요').menus[0]?.menu).toBe('참치마요')
  })
})

// WASM이 한 문장을 다시 읽었다고 가정한다. 실제 모델과 두 바이너리는 tiny.test.ts에서 확인한다.
function reader(first: string, second: string) {
  const memory = new WebAssembly.Memory({initial: 1})
  const answer = (s: string) => {
    const bytes = new TextEncoder().encode(s)
    new Uint8Array(memory.buffer).set(bytes)
    return bytes.length
  }
  const retry = vi.fn(() => answer(second))
  const wasm = {
    memory, room: () => 0, said: () => 0, load: () => 1, hint: vi.fn(), retry,
    write: () => answer(first), odds: vi.fn().mockReturnValueOnce(0).mockReturnValue(-100),
    retry_odds: vi.fn().mockReturnValueOnce(0).mockReturnValue(-7),
  }
  const tiny = new Tiny({exports: wasm} as unknown as WebAssembly.Instance, new Uint8Array())
  tiny.learn(lesson(shop(item('닭꼬치 사테', ['사테']), item('찰순대', ['순대']), item('감자튀김', ['감자']))))
  const write = (glance = false) => tiny.write(new Float32Array(1600), glance)
  return {tiny, write, retry}
}

describe('메뉴를 다시 들을 때', () => {
  it('말하는 도중에는 처음 글을 쓰고, 끝나면 같은 소리로 한 번만 더 확인한다', () => {
    const {tiny, write, retry} = reader('사퇴 하나 줘.', '사테 하나 줘')
    expect(write(true)).toBe('사퇴 하나 줘.')
    expect(retry).not.toHaveBeenCalled()
    expect(write()).toBe('사테 하나 줘.')
    expect(retry).toHaveBeenCalledTimes(1)
    tiny.learn(lesson(shop(item('감자튀김'))))
    expect(write()).toBe('사퇴 하나 줘.')
    expect(retry).toHaveBeenCalledTimes(1)
  })
  it('재검사 점수가 충분한 경우에만 원래 자리를 고친다', () => {
    expect(reader('사퇴 하나 줘.', '사퇴 하나 줘.').write()).toBe('사테 하나 줘.')
  })
  it.each(['사테 두 개 줘.', '사테 하나 줘. 결제', '사테 줘.', ''])('개수나 다른 말까지 바뀌거나 답이 없으면 첫 글을 지킨다 (%s)', second => {
    expect(reader('사퇴 하나 줘.', second).write()).toBe('사퇴 하나 줘.')
  })
  it.each(['아 우리 순서 됐어?', '늦었으니 빨리 가자.', '사테 하나 줘.', '두 명이요.', '결제 안 해요.', ''])('“%s”를 메뉴로 유도하지 않는다', text => {
    const {write, retry} = reader(text, '순대')
    expect(write()).toBe(text)
    expect(retry).not.toHaveBeenCalled()
  })
})

describe('다른 매장에서도 일반적인 표현은 그대로 두기', () => {
  it.each([
    ['전골', '바로 전거 취소해 주세요'],
    ['콜라', '밥 말고 다른 걸로 골라 줘 봐요'],
    ['사이다', '세트로 하고 사이즈도 키워 주세요'],
    ['쿠키', '컵 크기 차이 좀 볼 수 있어요?'],
    ['사이다', '아이가 먹으니까 순하게 부탁할게요'],
    ['식혜', '제육 시켜 난 비빔밥 먹을래'],
    ['식혜', '시계 잘려 나오는 밥 말고 추가한 밥만 하나 빼줘요.'],
    ['식혜', '시계. 다른 건 하나 주세요.'],
  ])('“%s”가 있어도 “%s”를 다시 듣지 않는다', (name, text) => {
    const {near} = lesson(shop(item(name)))
    expect(new Near(near.words, near.known, TINY).candidates(text).menus).toEqual([])
  })
})
