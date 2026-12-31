/** 시안의 색 → 로고에 맞춘 색. 화면의 색을 되돌리려면 이 표만 비운다 */
const BRAND: Record<string, string> = {
  '#4b3fe0': '#2F45FF', // 누르는 단추
  '#edecff': '#E9ECFF', // 고른 것의 바탕
}
const OLD = new RegExp(Object.keys(BRAND).join('|') || '$^', 'gi')
const paint = (code: string) => code.replace(OLD, c => BRAND[c.toLowerCase()]!)

/** kiosk.css 는 시안에서 그대로 가져온 파일이라 고치지 않고, 읽어 들일 때 색만 바꾼다 */
export const brand = {
  name: 'brand', enforce: 'pre' as const, paint,
  transform: (code: string, id: string) => (/\/(src|test)\/[^?]*\.(css|tsx)/.test(id) ? {code: paint(code), map: null} : null),
}
