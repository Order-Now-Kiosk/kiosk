// 받아 적을 때 메뉴 이름과 자주 쓰는 말에 점수를 조금 더 준다(기획서 voice-prompt.md ‘힌트’).
// 낱말을 모델의 글자 조각으로 나눠 나무 모양으로 잇고, 나무에서 이어지는 조각에만 더한다.

export interface Branch extends Map<number, Branch> {}

export function grow(phrases: number[][]): Branch {
  const root: Branch = new Map()
  for (const phrase of phrases) {
    let at = root
    for (const id of phrase) {
      let next = at.get(id)
      if (!next) at.set(id, (next = new Map()))
      at = next
    }
  }
  return root
}

/** 여기까지 적었을 때 점수를 더할 조각들. 같은 조각은 한 번만 들어 있다 */
export function likely(root: Branch, written: number[]): Set<number> {
  let open: Branch[] = []
  for (const id of written) open = [...open, root].flatMap(b => b.get(id) ?? [])
  return new Set([root, ...open].flatMap(b => [...b.keys()]))
}
