export const won = (v: number) => v.toLocaleString('ko-KR') + '원'
export const josa = (word: string, a: string, b: string) => {
  const c = word.charCodeAt(word.length - 1) - 0xac00
  return word + (c >= 0 && c % 28 ? a : b)
}
const NUMBER = ['', '한', '두', '세', '네', '다섯', '여섯', '일곱', '여덟', '아홉']
export const count = (n: number, unit: string) => (n < 10 ? `${NUMBER[n]} ${unit}` : n + unit)
export const placeOf = (f: 'DINE_IN' | 'TAKEOUT' | null) => (f === 'TAKEOUT' ? '포장' : f ? '먹고 가기' : '')
export const howMany = (n: number, item: {unit: string}) => count(n, item.unit || '개')
/** ‘2번 창구로’, ‘3번 키오스크 옆으로’ */
export const toward = (place: string) => {
  const last = (place.charCodeAt(place.length - 1) - 0xac00) % 28
  return place + (last === 0 || last === 8 ? '로' : '으로')
}
