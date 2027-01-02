// kiosk/ 에서 node tools/tiny/eval/book.mjs 대사집.html [결과 폴더]
import {readFileSync, readdirSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'

const root = 'tools/tiny/eval'
const stores = {coffee: '카페', burger: '버거', korean: '한식'}
const sources = {'gemini-4-neon-high': 'Gemini Neon', codex: 'Codex'}
const splits = {train: '조정용', check: '검토용', test: '최종 시험용'}
const first = ['order', 'changes', 'questions', 'replies', 'checkout', 'aside']
const sortKey = file => first.indexOf(file.split('.')[0]) < 0 ? first.length : first.indexOf(file.split('.')[0])
const files = dir => readdirSync(join(root, dir)).filter(f => f.endsWith('.jsonl')).sort().sort((a, b) => sortKey(a) - sortKey(b))
const rows = ['dialogues', 'holdout'].flatMap(dir => files(dir).flatMap(file => readFileSync(join(root, dir, file), 'utf8').trim().split('\n').map(line => {
  const {text, store, age, style, intent, source = 'codex', split} = JSON.parse(line)
  if (!stores[store] || !sources[source] || !splits[split] || !age || !intent || !style || !text) throw Error(file)
  return {text, store, age, style, intent, source, split: dir === 'dialogues' && split === 'test' ? 'check' : split}
})))
const unique = new Set(rows.map(r => r.text.normalize('NFC').replace(/[^0-9A-Za-z가-힣]/g, '')))
if (unique.size !== rows.length) throw Error('겹치는 대사가 있습니다')
// 같은 녹음의 두 받아쓰기를 ID로 묶는다. 결과가 없는 대사는 글만 보인다.
const clips = new Map()
if (process.argv[3]) {
  const byId = new Map()
  for (const key of ['before', 'after']) {
    const file = join(process.argv[3], key + '.jsonl')
    for (const line of readFileSync(file, 'utf8').split('\n').filter(l => l.trim())) {
      const {id, text, snr, heard, exact} = JSON.parse(line)
      if (!/^[a-zA-Z0-9_-]+$/.test(id) || typeof heard !== 'string') throw Error(file)
      const clip = byId.get(id) ?? {id, text, snr}
      if (clip.text !== text || clip.snr !== snr || clip[key]) throw Error('결과 정보가 다릅니다 ' + id)
      clip[key] = {heard, exact}
      byId.set(id, clip)
    }
  }
  const scripts = new Set(rows.map(r => r.text))
  for (const clip of byId.values()) {
    if (!scripts.has(clip.text)) throw Error('대사집에서 이 음성의 원문을 찾을 수 없습니다 ' + clip.id)
    if (!clips.has(clip.text)) clips.set(clip.text, [])
    clips.get(clip.text).push(clip)
  }
}
const total = rows.length
const test = rows.filter(r => r.split === 'test').length
const esc = s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const values = key => Array.from(new Set(rows.map(r => r[key])))
const entries = keys => Object.fromEntries(keys.map(k => [k, k]))
const filters = [
  ['store', '매장', stores],
  ['age', '연령대', entries(values('age').sort((a,b) => (parseInt(a) || 0) - (parseInt(b) || 0)))],
  ['intent', '의도', entries(values('intent').sort((a,b) => a.localeCompare(b, 'ko')))],
  ['source', '작성', sources],
  ['split', '용도', splits],
]
function filter([key, title, options]) {
  return `<label>${title}<select id="${key}" name="${key}"><option value="">전체</option>${
    Object.entries(options).map(([key, value]) => `<option value="${esc(key)}">${esc(value)}</option>`).join('')
  }</select></label>`
}
const path = {
  brand: '<path d="M3 13v-2m4 6V7m5 14V3m5 14V7m4 6v-2" stroke-width="2.6"/>',
  coffee: '<path d="M3 5h14v7a7 7 0 01-14 0zM17 7h1a3 3 0 010 6h-1M2 21h17"/>',
  burger: '<path d="M3 10C3 1 21 1 21 10ZM2 14l5-1 5 2 5-2 5 1M3 18h18a3 3 0 01-3 3H6a3 3 0 01-3-3Z"/>',
  korean: '<path d="M2 11h20a10 9 0 01-20 0ZM8 22h8M6 7c2-2-2-3 0-5m6 5c2-2-2-3 0-5m6 5c2-2-2-3 0-5"/>',
  find: '<circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/>',
  reset: '<path d="M4 10a8 8 0 118 10 8 8 0 01-7-4M4 4v6h6"/>',
  up: '<path d="M5 11l7-7 7 7m-7-7v16"/>'
}
const icons = Object.entries(path).map(([id, d]) => `<symbol id="icon-${id}" viewBox="0 0 24 24">${d}</symbol>`).join('')
const icon = key => `<svg class="icon" aria-hidden="true"><use href="#icon-${key}"/></svg>`
function card({id, snr, before, after}) {
  const label = snr === null ? '조용함' : '말소리 섞임'
  const line = (name, result) => `<p><b>${name}</b><span>${result ? esc(result.heard || '인식한 말 없음') : '결과 없음'}</span>
    <small class="${result?.exact ? 'train' : 'test'}">${result ? (result.exact ? '일치' : '다름') : ''}</small></p>`
  return `<section><h3>${label}</h3><audio preload="none" controls aria-label="${label}" src="sound/${id}.wav"></audio>
    ${line('변경 전', before)}${line('변경 후', after)}</section>`
}
function listen(text) {
  const audio = clips.get(text)
  if (!audio) return ''
  const cards = audio.sort((a, b) => Number(a.snr !== null) - Number(b.snr !== null)).map(card)
  return `<button class="listen" aria-expanded="false" aria-controls="compare">${icon('brand')}듣기 · 비교</button><template>${cards.join('')}</template>`
}
function row(r, i) {
  return `<tr>
    <td class="number">${String(i + 1).padStart(3, '0')}</td>
    <td class="store ${r.store}">${icon(r.store)}${stores[r.store]}</td>
    <td class="text"><span>${esc(r.text)}</span>${listen(r.text)}</td>
    <td class="speaker">${esc(r.age)} <span>${esc(r.style)}</span></td>
    <td class="intent">${esc(r.intent)}</td>
    <td class="source">${sources[r.source]}</td>
    <td class="split"><span class="${r.split}">${splits[r.split]}</span></td>
  </tr>`
}
function run() {
  const get = id => document.getElementById(id)
  const form = get('filters'), search = get('search'), selects = [...form.querySelectorAll('select')]
  const normalize = s => s.normalize('NFC').toLowerCase().replace(/\s+/g, '')
  const list = [...document.querySelectorAll('tbody tr')].map(tr => ({
    tr,
    text: normalize(tr.cells[2].firstChild.textContent),
    values: [tr.cells[1].classList[1], tr.cells[3].firstChild.data.trim(), tr.cells[4].textContent,
      tr.cells[5].textContent === 'Codex' ? 'codex' : 'gemini-4-neon-high', tr.cells[6].firstChild.className]
  }))
  // 한 번에 한 대사만 펼친다. 녹음은 재생을 누를 때 불러온다.
  const detail = document.createElement('tr')
  detail.id = 'compare'
  detail.innerHTML = '<td colspan="7"><div class="clips"></div></td>'
  const box = detail.querySelector('.clips')
  let opened = null
  function close() {
    box.querySelectorAll('audio').forEach(el => el.pause())
    box.replaceChildren()
    detail.remove()
    opened?.setAttribute('aria-expanded', 'false')
    opened = null
  }
  get('results').addEventListener('click', e => {
    const button = e.target.closest('.listen')
    if (!button) return
    const same = button === opened
    close()
    if (same) return
    opened = button
    button.setAttribute('aria-expanded', 'true')
    box.append(button.nextElementSibling.content.cloneNode(true))
    button.closest('tr').after(detail)
    if (button.getBoundingClientRect().top < 55) button.scrollIntoView({block:'center'})
  })
  box.addEventListener('play', e => {
    for (const audio of box.querySelectorAll('audio')) if (audio !== e.target) audio.pause()
  }, true)
  box.addEventListener('error', e => {
    if (e.target.tagName !== 'AUDIO') return
    const msg = document.createElement('p')
    msg.textContent = '녹음을 열지 못했습니다. 대사집 옆에 sound 폴더가 있는지 확인해 주세요.'
    e.target.replaceWith(msg)
  }, true)
  function update() {
    const query = normalize(search.value), filters = selects.map(s => s.value)
    let count = 0
    for (const item of list) {
      const match = item.text.includes(query) && filters.every((value, i) => !value || value === item.values[i])
      if (item.tr.hidden === match) item.tr.hidden = !match
      if (match) count++
    }
    if (opened?.closest('tr').hidden) close()
    get('found').textContent = count.toLocaleString('ko')
    get('empty').hidden = count > 0
    get('results').hidden = !count
    get('reset').disabled = !search.value && !filters.some(Boolean)
    selects.forEach(el => el.classList.toggle('selected', !!el.value))
  }
  form.addEventListener('input', update)
  form.addEventListener('change', update)
  form.addEventListener('submit', e => e.preventDefault())
  form.addEventListener('reset', () => setTimeout(() => {update(); search.focus()}, 0))
  document.addEventListener('keydown', e => {
    if (e.key === '/' && !e.metaKey && !e.altKey && !e.ctrlKey && !form.contains(e.target)) {
      e.preventDefault()
      search.focus()
    }
  })
  function scroll() { get('top').hidden = window.scrollY < 500 }
  window.addEventListener('scroll', scroll, {passive: true})
  get('top').addEventListener('click', () => {window.scrollTo(0, 0); search.focus({preventScroll:true})})
  window.addEventListener('pageshow', update)
  update()
  scroll()
}
const html = `<!doctype html>
<html lang="ko"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; media-src 'self' file:; base-uri 'none'; form-action 'none'">
<title>주문 대사집 · OrderNow</title>
<style>
:root{--ink:#152923;--sub:#536660;--line:#dce4df;--green:#07634d;--paper:#f8faf7;--mint:#e0f2e8;--rust:#9d4b1e;--peach:#fcebdc}
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;background:var(--paper);color:var(--ink);font:15px/1.5 -apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic",sans-serif;font-variant-numeric:tabular-nums;word-break:keep-all;overflow-wrap:anywhere;letter-spacing:-.025em}
main{width:min(1220px,92%);margin:auto;padding:28px 0 84px}
.icon{flex-shrink:0;display:inline-block;width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.85;stroke-linecap:round;stroke-linejoin:round;vertical-align:middle}
.brand,.summary,.intro,.stat,.find,.toolbar,.reset{display:flex;align-items:center}
.brand{font-size:17px;font-weight:750;letter-spacing:-.04em;gap:8px}
.brand i{display:grid;place-items:center;width:30px;height:30px;border-radius:9px;background:var(--green);color:white}
.brand i .icon{width:21px;height:21px}
.brand span{font-size:13px;letter-spacing:-.015em;border-left:1px solid #c9d4cd;padding-left:14px;margin-left:6px;color:var(--sub);font-weight:550}
.intro,.toolbar{justify-content:space-between}
.intro{margin:30px 0 24px;gap:18px}
h1{font-size:clamp(32px,3.3vw,44px);line-height:1.2;margin:0 0 10px;font-weight:800;letter-spacing:-.065em}
p{margin:0}
.intro p{font-size:14px;color:var(--sub);line-height:1.6}
.summary{gap:0;flex-shrink:0}
.stat{display:block;min-width:108px;padding:0 24px;border-left:1px solid #cedbd1;color:var(--sub);font-size:13px;font-weight:600;line-height:1.3}
.stat:last-child{padding-right:0}
.stat b{display:block;color:var(--ink);font-size:27px;letter-spacing:-.04em;margin-top:4px}
.stat:nth-child(2) b{color:var(--green)}
.stat:last-child b{color:var(--rust)}
form{display:grid;grid-template-columns:minmax(200px,2.5fr) 1fr 1fr 1.25fr 1.3fr 1fr;gap:12px;padding:19px 22px 22px;background:#edf2ed;border:1px solid #dbe6dc;border-radius:15px}
label{position:relative;display:flex;flex-direction:column;gap:6px;min-width:0;color:#384e44;font-size:13px;font-weight:600}
button,select,input{font:inherit;letter-spacing:inherit;color:var(--ink)}
input,select{font-weight:500;background:white;border:1px solid #cdd9d0;border-radius:9px;min-width:0;width:100%;height:44px;font-size:15px}
select{padding:0 32px 0 12px;cursor:pointer;appearance:none}
label:has(select)::after{content:'';width:6px;height:6px;border:solid #597267;border-width:0 1.7px 1.7px 0;transform:rotate(45deg);position:absolute;right:15px;bottom:20px;pointer-events:none}
select.selected{color:var(--green);font-weight:650;border-color:var(--green)}
.find{position:relative;color:var(--sub)}
.find .icon{position:absolute;left:13px}
input{padding:0 10px 0 39px}
input::placeholder{color:#61766b}
:focus-visible{outline:3px solid #148a6e;outline-offset:2px}
.toolbar{margin:18px 2px 12px;line-height:1.5;font-weight:600}
.toolbar b{color:var(--green);margin-left:4px;font-size:18px}
button{cursor:pointer;border:0;background:transparent}
.reset{padding:6px 0 6px 8px;font-size:14px;color:var(--green);gap:5px;font-weight:600}
button:disabled{color:#738078;cursor:default}
.reset .icon{width:16px;height:16px}
#results{background:white;border:1px solid var(--line);border-radius:14px}
table{border-collapse:separate;border-spacing:0;width:100%;table-layout:fixed;text-align:left}
th{position:sticky;top:0;background:#edf2ee;color:#3e574b;font-size:13px;font-weight:650;z-index:2}
th:first-child{border-radius:13px 0 0 0}
th:last-child{border-radius:0 13px 0 0}
th,td{padding:13px 9px}
th:first-child,td:first-child{text-align:center}
td{border-top:1px solid #e6ede8;font-size:14px}
tr:hover td{background:#f7fbf8}
.number{font:12px/1.5 ui-monospace,Menlo,monospace;color:#63756d;letter-spacing:0}
.store{font-weight:600}
.store .icon{margin-right:7px;margin-top:-3px}
.coffee{color:#90502e}
.burger{color:#34608d}
.korean{color:#406948}
.text{font-size:16px;line-height:1.58;font-weight:500}
.listen{display:inline-flex;align-items:center;gap:5px;vertical-align:middle;font-size:12px;font-weight:650;color:var(--green);background:#eef6f1;border-radius:8px;padding:5px 9px;margin-left:9px}
.listen .icon{width:14px;height:14px}
.listen[aria-expanded=true],.listen:hover{color:white;background:var(--green)}
#compare td{text-align:left;background:#f2f7f3;padding:17px 22px}
.clips{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}
.clips section{padding:14px 17px;background:white;border:1px solid var(--line);border-radius:12px}
.clips h3{margin:0;font-size:15px}
.clips audio{display:block;width:100%;height:40px;margin:10px 0 12px}
.clips p{display:flex;align-items:baseline;gap:9px;margin-top:7px;font-size:14px}
.clips b{font-size:12px;color:var(--sub);flex-shrink:0}
.clips small{margin-left:auto;flex-shrink:0;padding:1px 5px;border-radius:5px}
.check{color:#315771;background:#edf3fb}
.speaker span{margin-left:5px;color:var(--sub)}
.source{font-size:13px;color:var(--sub);letter-spacing:-.01em}
.split span{display:inline-block;font-size:12px;font-weight:650;padding:4px 9px;border-radius:6px;white-space:nowrap}
.train{color:var(--green);background:var(--mint)}
.test{color:var(--rust);background:var(--peach)}
#empty{padding:56px 10px;text-align:center;color:var(--sub);background:white;border:1px solid var(--line);border-radius:14px}
#empty b{display:block;margin-bottom:5px;font-size:17px;color:var(--ink)}
#top{position:fixed;bottom:22px;right:20px;height:45px;width:45px;border-radius:50%;background:var(--green);color:white;box-shadow:0 4px 12px #123b2830;z-index:4}
@media(max-width:1080px){
  form{grid-template-columns:1fr 1fr 1.2fr 1.3fr 1fr}
  form label:first-child{grid-column:1/-1}
  .stat{min-width:88px;padding:0 14px}
  .intro p{max-width:440px}
}
@media(max-width:940px){
  main{width:min(92%,760px);padding-top:20px}
  .intro{display:block;margin:22px 0 18px}
  .intro p{max-width:none}
  .summary{margin-top:17px}
  .stat{display:flex;align-items:center;gap:8px;min-width:0;line-height:1.2}
  .stat:first-child{border:0;padding-left:0}
  .stat b{font-size:20px;margin:0}
  table,tbody{display:block}
  thead,colgroup{display:none}
  tr{display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px;padding:16px 19px;border-top:1px solid var(--line)}
  tr:first-child{border:0}
  #compare{display:block;background:#f2f7f3;padding:12px}
  #compare td{padding:0}
  .clips{gap:10px}
  .clips section{padding:12px}
  .listen{min-height:34px}
  td{padding:0;border:0;display:block;font-size:13px}
  .number{font-size:11px}
  .intent{order:1;color:var(--sub)}
  .split{order:2;margin-left:auto}
  .split span{font-size:12px;padding:2px 7px}
  .text{order:3;flex-basis:100%;font-size:17px;min-width:0}
  .speaker{order:4;color:var(--sub)}
  .source{order:5;margin-left:auto}
  tr:hover td{background:none}
}
@media(max-width:700px){
  .clips{grid-template-columns:minmax(0,1fr)}
  main{width:calc(100% - 32px)}
  form{grid-template-columns:1fr 1fr 1fr 1fr 1fr 1fr;padding:13px 14px 15px;gap:9px}
  form label{grid-column:span 2;gap:4px}
  form label:nth-last-child(-n+2){grid-column:span 3}
  input,select{font-size:16px;height:42px}
  select{padding-left:9px;padding-right:22px}
  label:has(select)::after{right:10px;bottom:19px}
  .toolbar{margin:12px 2px 8px}
  tr{padding:15px;gap:7px 10px}
}
@media(max-width:420px){
  .stat{flex-direction:column;align-items:start;flex:1}
  .stat{font-size:12px;gap:5px;padding:0 10px}
  .stat b{font-size:18px}
  .intro p{font-size:13px}
  .intent{font-size:12px}
  .speaker{max-width:65%}
  .speaker span{margin-left:3px}
  .source{font-size:12px}
  .store .icon{margin-right:4px}
  .store{font-size:13px}
  .text{font-size:16px}
  select{font-size:14px}
}
@media(max-width:360px){
  form{grid-template-columns:repeat(2,1fr)}
  form label,form label:nth-last-child(-n+2){grid-column:span 1}
  form label:last-child{grid-column:1/-1}
  .stat{padding:0 8px}
}
@media print{
  body{background:white}
  main{width:100%}
  form,#top,.reset{display:none!important}
  th{position:static}
  tr{break-inside:avoid}
}
</style></head>
<body><svg xmlns="http://www.w3.org/2000/svg" width="0" height="0" aria-hidden="true" style="position:absolute">${icons}</svg>
<main>
<header>
  <div class="brand"><i>${icon('brand')}</i>OrderNow<span>음성 주문 시험</span></div>
  <div class="intro">
    <div><h1>주문 대사집</h1>
      <p>받아쓰기 시험을 위해 인공지능으로 만든 가상 대사입니다.<br>연령대와 말투는 대사의 설정이며 합성 음성의 나이는 측정하지 않았습니다.${clips.size ? '<br>듣기 · 비교를 누르면 같은 녹음의 변경 전후 받아쓰기가 표시됩니다. 일치 여부는 띄어쓰기와 부호를 제외하고 판단합니다.' : ''}</p></div>
    <div class="summary"><div class="stat">전체 대사<b>${total}</b></div><div class="stat">조정·검토용<b>${total-test}</b></div><div class="stat">최종 시험용<b>${test}</b></div></div>
  </div>
</header>
<form role="search" id="filters" aria-label="대사 검색 및 필터">
  <label>대사 검색<span class="find">${icon('find')}<input id="search" name="q" type="search" autocomplete="off" placeholder="낱말이나 문장 검색"></span></label>
  ${filters.map(filter).join('\n')}
</form>
<noscript>검색과 필터를 사용하려면 자바스크립트를 허용해 주세요.</noscript>
<div class="toolbar"><p role="status" aria-live="polite" aria-atomic="true">검색 결과 <b id="found">${total}</b>개</p>
  <button type="reset" id="reset" class="reset" form="filters">${icon('reset')}초기화</button>
</div>
<div id="results"><table aria-label="주문 대사 목록">
<colgroup><col style="width:64px"><col style="width:90px"><col><col style="width:18%"><col style="width:11%"><col style="width:106px"><col style="width:102px"></colgroup>
<thead><tr>${['번호','매장','대사','연령대 · 말투','의도','작성','용도'].map(s => '<th scope="col">'+s+'</th>').join('')}</tr></thead>
<tbody>${rows.map(row).join('\n')}</tbody></table></div>
<div id="empty" hidden><b>일치하는 대사가 없습니다</b>검색어를 줄이거나 필터를 초기화해 보세요.</div>
<button id="top" aria-label="맨 위로" hidden>${icon('up')}</button>
</main>
<script>(${run.toString()})()</script>
</body></html>`
writeFileSync(process.argv[2] ?? '대사집.html', html)
console.log({total, test, bytes: Buffer.byteLength(html)})
