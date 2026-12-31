/** 이 기기에 남기는 작은 설정. 저장을 막아 둔 브라우저에서는 부르기만 해도 던지므로, 그때는 켜져 있는 동안만 기억한다. */
const here = new Map<string, string | null>()

export function setting(key: string): string | null {
  if (here.has(key)) return here.get(key)!
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

/** null 이면 지운다 */
export function keepSetting(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
    here.delete(key)
  } catch {
    here.set(key, value)
  }
}
