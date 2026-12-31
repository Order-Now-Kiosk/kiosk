const MASKED = /^\d{0,6}[*xX●•]{4,}[\d*xX●•]{0,4}$/

/** 앞 여섯 자리와 뒤 네 자리만 남긴 카드번호. 단말기가 가리지 않은 것을 줘도 전체 번호는 적지도 보내지도 않는다 */
export function masked(pan: string | null | undefined): string | null {
  const bare = (pan ?? '').replace(/[- ]/g, '')
  if (!bare) return null
  if (MASKED.test(bare)) return pan!
  const head = bare.length < 14 ? '' : bare.slice(0, 6), hidden = '*'.repeat(Math.max(4, bare.length - head.length - 4))
  return `${head}${hidden}${bare.slice(-4)}`.replace(/.{4}(?=.)/g, '$&-')
}
