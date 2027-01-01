/** 말하는 동안 보일 글을 고른다. 마지막 낱말은 뒷말을 더 들으면 자주 바뀌므로(“컵라면”→“컵으로”) 연달아 두 번 같게 적은 데까지만 보인다 */
export function steady(): (text: string) => string {
  let was = '', shown = ''
  return text => {
    let n = 0
    while (n < text.length && text[n] === was[n]) n++
    was = text
    // 이미 보인 데까지가 그대로이면 줄이지 않는다.
    if (n > shown.length || !text.startsWith(shown)) shown = text.slice(0, n).trimEnd()
    return shown
  }
}
