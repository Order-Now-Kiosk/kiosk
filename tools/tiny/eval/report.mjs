// 같은 WAV 묶음의 replay.mjs 결과를 비교한다. --diff는 바뀐 글, --flags는 검토할 글을 보인다.
import {readFileSync} from 'node:fs'
import {isDeepStrictEqual} from 'node:util'
import {plain} from '../../../contracts/voice.mjs'

const [before, after, ...options] = process.argv.slice(2)
if (!after || options.some(o => o !== '--diff' && o !== '--flags')) {
  throw Error('node tools/tiny/eval/report.mjs before.jsonl after.jsonl [--diff] [--flags]')
}

function load(file) {
  const rows = new Map()
  for (const line of readFileSync(file, 'utf8').split('\n').filter(l => l.trim())) {
    const {heard, ms, exact, menu, ...meta} = JSON.parse(line)
    const {id, split, group, snr, text} = meta
    if (!id || !group || !['train', 'test'].includes(split) || !(snr === null || Number.isFinite(snr)) ||
        typeof text !== 'string' || !plain(text) || typeof heard !== 'string' || typeof menu !== 'boolean') {
      throw Error(`${file} 잘못된 결과 ${id}`)
    }
    if (rows.has(id)) throw Error(`${file} 중복 ID ${id}`)
    rows.set(id, {meta, heard, menu})
  }
  if (!rows.size) throw Error(`${file} 비어 있음`)
  return rows
}

// 한 글자를 넣기, 빼기, 바꾸기 모두 비용은 1이다.
function distance(a, b) {
  let prev = Array.from({length: b.length + 1}, (_, i) => i)
  for (const c of a) {
    const row = [prev[0] + 1]
    for (let i = 0; i < b.length; i++) {
      row.push(Math.min(row[i] + 1, prev[i + 1] + 1, prev[i] + Number(c !== b[i])))
    }
    prev = row
  }
  return prev[b.length]
}

// 문맥을 해석하지 않는 검토용 표시다. 같은 뜻의 다른 표현도 걸릴 수 있다.
const actions = ['취소', '결제', '계산', '직원', '호출', '빼', '삭제', '지워', '추가', '담아', '바꿔', '포장']
const negative = /안(?!녕|내|심|쪽|경)|못|않|아니|아냐|말고|말아|지마|지말|없/
function measure(ref, {heard, menu}) {
  const text = plain(heard)
  const added = actions.filter(w => !ref.includes(w) && text.includes(w))
  const dropped = negative.test(ref) && !negative.test(text)
  return {heard, menu, exact: ref === text, errors: distance(ref, text), added, dropped}
}

const left = load(before), right = load(after)
if (left.size !== right.size) throw Error('두 파일의 음성 개수가 다릅니다')
const split = left.values().next().value.meta.split
const pairs = Array.from(left, ([id, a]) => {
  const b = right.get(id)
  if (!b || !isDeepStrictEqual(a.meta, b.meta)) throw Error(`${id} 대사 또는 음성 정보가 다릅니다`)
  if (a.meta.split !== split) throw Error('학습용과 시험용이 섞였습니다')
  const ref = plain(a.meta.text)
  return {...a.meta, chars: ref.length, before: measure(ref, a), after: measure(ref, b)}
})

const percent = (n, total) => (100 * n / total).toFixed(2) + '%'
function report(label, rows) {
  if (!rows.length) return
  const chars = rows.reduce((sum, r) => sum + r.chars, 0)
  const compare = fn => ['before', 'after'].map(k => fn(rows.map(r => r[k]))).join(' → ')
  const matches = key => compare(rs => {
    const count = rs.filter(r => r[key]).length
    return `${count} (${percent(count, rs.length)})`
  })
  console.log([label, rows.length, matches('exact'), compare(rs => percent(rs.reduce((n, r) => n + r.errors, 0), chars)),
    matches('menu'), compare(rs => rs.filter(r => r.added.length).length), compare(rs => rs.filter(r => r.dropped).length)].join('\t'))
}

console.log(`${split} · 뜻풀이 전 글에서 띄어쓰기와 부호를 제외합니다. 메뉴는 양쪽 다 없는 경우도 일치입니다.`)
console.log('새로 생긴 말과 빠진 부정은 검토할 음성 수입니다. 실제 주문 성공 여부는 재지 않습니다.')
console.log('묶음\t음성 수\t글 일치\t글자 오류율(CER)\t메뉴 ID 일치\t새로 생긴 말\t빠진 부정')
report('전체', pairs)
for (const group of new Set(pairs.map(r => r.group))) report(group, pairs.filter(r => r.group === group))
report('조용함', pairs.filter(r => r.snr === null))
report('소음', pairs.filter(r => r.snr !== null))

function show(r) {
  const tags = r.added.map(w => '+' + w)
  if (r.dropped) tags.push('-부정')
  if (!r.menu) tags.push('메뉴 불일치')
  return tags.length ? `${r.heard} [${tags.join(' ')}]` : r.heard
}
for (const {id, text, before: a, after: b} of pairs) {
  if ((options.includes('--diff') && (a.heard !== b.heard || a.menu !== b.menu)) ||
      (options.includes('--flags') && (a.added.length || b.added.length || a.dropped || b.dropped))) {
    console.log(`${id}\t${text}\t${show(a)} → ${show(b)}`)
  }
}
