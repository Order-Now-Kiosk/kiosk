export const won = (v: number) => v.toLocaleString('ko-KR') + '원'
export const josa = (word: string, a: string, b: string) => {
  const c = word.charCodeAt(word.length - 1) - 0xac00
  return word + (c >= 0 && c % 28 ? a : b)
}
/** 계약에 지점의 시각대를 알려 주는 칸이 없다. 생기면 그 값을 쓴다 */
const STORE_ZONE = 'Asia/Seoul'
const clockIn = new Intl.DateTimeFormat('en-US', {timeZone: STORE_ZONE, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23'})
/** ‘오전 8시에 열어요.’ 기기가 아니라 매장의 날짜로 오늘과 내일을 가른다 */
export function opensAt(at: number, now: number): string {
  const read = (t: number) => {
    const p = Object.fromEntries(clockIn.formatToParts(t).map(x => [x.type, Number(x.value)])) as Record<'year' | 'month' | 'day' | 'hour' | 'minute', number>
    return {...p, date: Date.UTC(p.year, p.month - 1, p.day) / 86_400_000}
  }
  const t = read(at), ahead = t.date - read(now).date, day = ahead < 1 ? '' : ahead === 1 ? '내일 ' : `${t.month}월 ${t.day}일 `
  return `${day}${t.hour < 12 ? '오전' : '오후'} ${t.hour > 12 ? t.hour - 12 : t.hour}시${t.minute ? ` ${t.minute}분` : ''}에 열어요.`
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
