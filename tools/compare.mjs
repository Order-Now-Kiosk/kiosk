/* 시안(../PRD/kiosk.html)과 이 앱의 화면을 1080×1920 으로 찍어 픽셀을 견준다. 시안은 공개하지 않으므로 ../PRD 가 있을 때만 돈다.
   node tools/compare.mjs [장면 이름 일부]   그림은 shots/{이름}.mock.png · .app.png · .diff.png, 결과는 shots/result.json */
import {createServer} from 'node:http'
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {extname, join, normalize} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright-core'
import {createServer as createVite} from 'vite'

const here = fileURLToPath(new URL('..', import.meta.url)), prd = join(here, '../PRD'), out = join(here, 'shots'), only = process.argv[2]
if (!existsSync(join(prd, 'kiosk.html'))) {
  console.log('시안(../PRD)이 없어 건너뜁니다.')
  process.exit(0)
}
mkdirSync(out, {recursive: true})

const TYPES = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webp': 'image/webp'}
const mock = createServer((req, res) => {
  const file = join(prd, normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)))
  if (!existsSync(file)) return res.writeHead(404).end()
  res.writeHead(200, {'content-type': TYPES[extname(file)] ?? 'application/octet-stream'}).end(readFileSync(file))
})
await new Promise(r => mock.listen(5491, '127.0.0.1', r))
const vite = await createVite({root: here, logLevel: 'error', server: {host: '127.0.0.1', port: 5492, strictPort: true, hmr: false}})
await vite.listen()

const CART = {
  coffee: [['ame', {size: 'l'}, 1], ['latte', {size: 'l'}, 2], ['citron', {}, 1]],
  burger: [['bul', {pack: 'set', drink: 'cider', minus: ['on', 'pi']}, 1], ['ball', {}, 2], ['shr', {pack: 'big', plus: ['ch']}, 1]],
  korean: [['mj', {}, 1], ['bibim', {}, 2], ['gong', {}, 1]],
}
const MAIN = {coffee: 'ame', burger: 'bul', korean: 'mj'}
const act = (a, v) => `Kiosk.act(${JSON.stringify(a)}${v == null ? '' : ',' + JSON.stringify(v)})`
const put = o => `Object.assign(Kiosk.S,${JSON.stringify(o)});Kiosk.render()`

/** [이름, 처음 상태, 하고 나서 | 말할 것] */
const scenes = []
for (const store of ['coffee', 'burger', 'korean']) for (const level of [1, 2, 3, 4]) {
  const cart = CART[store], dine = '포장', big = level > 2, check = level === 4 ? 'more' : 'review', first = big ? 'kinds' : 'menu'
  const add = (name, o, then) => scenes.push([`${store}-${level}-${name}`, {store, level, ...o}, then])
  add('idle', {screen: 'idle'})
  if (big) {
    add('kinds', {screen: 'kinds'})
    add('kinds-cart', {screen: 'kinds', cart, dine})
  }
  for (const cat of [0, 1, 2, 3, 4, 5]) add(`menu-${cat}`, {screen: 'menu', cat, cart: cat % 2 ? cart : [], dine})
  add('menu-next', {screen: 'menu', cat: 1}, act('page', '1'))
  add('option', {screen: 'menu', cat: 1}, act('item', MAIN[store]))
  add('option-full', {screen: 'option', item: cart[0], ...(level === 4 ? {qi: 9} : {})})
  if (level === 3) add('option-more', {screen: 'option', item: cart[0]}, act('moreopt'))
  if (level === 4) for (const qi of [0, 1, 2]) add(`ask-${qi}`, {screen: 'option', item: cart[0], qi})
  if (level === 4) add('ask-more', {screen: 'option', item: cart[0], qi: 9}, act('moreopt'))
  add('review', {screen: check, dine, cart})
  add('empty', {screen: check, dine, cart: []})
  add('sold', {screen: check, dine, cart, sold: {[store]: {coffee: {'size:l': 1}, burger: {'drink:cider': 1}, korean: {'spicy:m': 1}}[store]}}, 'Kiosk.S.dlg=null;Kiosk.render()')
  add('sold-menu', {screen: 'menu', cat: 1, sold: {[store]: {[MAIN[store]]: 1}}})
  add('added', {screen: 'menu', cat: 1, dine}, `Kiosk.S.draft=Kiosk.mk(...${JSON.stringify(cart[0])});Kiosk.act('add')`)
  add('dropped', {screen: check, dine, cart}, 'Kiosk.act("del",Kiosk.S.cart[1].id)')
  add('pay', {screen: 'pay', dine, cart})
  add('card', {screen: 'card', dine, cart})
  add('card-phone', {screen: 'card', dine, cart}, put({phone: 1}))
  add('busy', {screen: 'card', dine, cart}, put({busy: true}))
  for (const take of ['card', 'paper', null]) add(`done-${take ?? 'end'}`, {screen: 'done', dine, cart}, put({take, no: 128}))
  add('done-phone', {screen: 'done', dine: '매장', cart}, put({take: null, phone: {}, no: 128}))
  add('done-nag', {screen: 'done', dine, cart}, put({take: 'card', nag: 1, no: 128}))
  add('done-read', {screen: 'done', dine, cart}, put({take: null, read: true, no: 128}))
  add('fail-card', {screen: 'fail', dine, cart}, put({take: 'card'}))
  add('fail', {screen: 'fail', dine, cart})
  add('late', {screen: 'late', dine, cart})
  add('void', {screen: 'void', dine, cart})
  add('cash', {screen: 'pay', dine, cart}, `${act('cash')};${act('cashcall')}`)
  add('offline', {screen: check, dine, cart}, put({off: true}))
  add('d-levels', {screen: first, cart}, act('levels'))
  for (const [name, o] of [['mic-idle', {screen: 'idle'}], ['mic', {screen: first, cart}], ['mic-option', {screen: 'option', item: cart[0]}], ['mic-check', {screen: check, dine, cart}], ['mic-low', {screen: first, cart, low: true}]]) add(name, o, put({mic: true}))
  add('mic-said', {screen: first, cart}, put({mic: true, said: '아이스 아메리카노 큰 거 하나 줘'}))
  add('mic-long', {screen: first, cart}, put({mic: true, said: '아이스 아메리카노 큰 거 하나랑 따뜻한 라떼 작은 거 두 잔 주세요'}))
  add('mic-msg', {screen: first, cart}, put({mic: true, dlg: {k: 'msg', time: 1, title: '아직 고르고 계세요?', no: '시간 더 쓰기'}}))
  add('d-dine', {screen: check, cart}, act('pay'))
  add('d-cash', {screen: 'pay', dine, cart}, act('cash'))
  add('d-home', {screen: first, cart}, act('home'))
  add('d-staff', {screen: first, cart}, act('staff'))
  add('d-many', {screen: check, dine, cart}, 'Kiosk.act("fix",Kiosk.S.cart[1].id)')
  add('d-idle', {screen: first, cart}, put({dlg: {k: 'msg', time: 1, title: '아직 고르고 계세요?', no: '시간 더 쓰기'}}))
  add('d-nfc', {screen: 'idle'}, act('nfc'))
  add('d-qr', {screen: 'idle', nfc: false}, act('nfc'))
  add('low-menu', {screen: 'menu', cat: 1, cart, low: true})
  add('low-review', {screen: check, dine, cart, low: true})
  add('low-option', {screen: 'option', item: cart[0], low: true, ...(level === 4 ? {qi: 1} : {})})
  add('hc-menu', {screen: 'menu', cat: 1, cart}, put({hc: true}))
  add('hc-review', {screen: check, dine, cart}, put({hc: true}))
}
scenes.push(
  ['voice-ask', {level: 2, screen: 'menu'}, ['라떼 큰 거 하나']],
  ['voice-alt', {level: 3, screen: 'kinds'}, ['카페모카 있어요?']],
  ['voice-info', {level: 3, screen: 'kinds'}, ['아메리카노 얼마예요?']],
  ...[1, 2, 3, 4].map(level => [`voice-which-${level}`, {store: 'burger', level, screen: level > 2 ? 'kinds' : 'menu', cart: [...CART.burger, ['cola', {}, 2]]}, ['지금 담은 메뉴 없애 주세요']]),
  ['voice-added', {level: 2, screen: 'menu'}, ['아이스 아메리카노 큰 거 하나 줘']],
)

/** 시안의 상태를 꺼낸다. 받는 쪽은 test/visual/page.tsx */
const READ = () => {
  const {S} = Kiosk, d = S.draft, g = S.dlg, t = S.toast, sold = Object.keys(S.sold[S.store] ?? {})
  return {
    store: S.store, level: S.level, screen: S.screen, cat: S.cat, page: S.page, per: S.per ?? 1, kp: S.kp ?? 0, mp: S.mp ?? null, qi: S.qi, more: !!S.more, low: !!S.low, hc: !!S.hc, read: !!S.read,
    cam: S.cam, nfc: S.nfc, busy: !!S.busy, off: !!S.off, dine: S.dine, no: S.no, take: S.take ?? null, nag: !!S.nag, cash: !!S.cash, phone: !!S.phone, brought: !!S.brought, help: S.help, heard: S.heard ?? '', mic: !!S.mic, said: S.said ?? '',
    sold: sold.map(k => (k.includes(':') ? 'option:' : 'item:') + k), cart: S.cart.map(l => [l.item.id, l.sel, l.qty]),
    draft: d && {item: d.item.id, sel: d.sel, chosen: d.ch && Object.keys(d.ch), qty: d.qty, edit: d.edit, part: !!d.part},
    dlg: g && {k: g.k, title: g.title ?? '', text: g.text ?? '', no: g.no ?? '', yes: g.yes ?? '', soft: !!g.soft, time: !!g.time, help: !!g.help, staff: !!g.staff, note: g.note ?? '', item: g.d?.item.id ?? '', sel: g.d?.sel ?? {}, qty: g.d?.qty ?? 1, group: g.g?.id ?? '', known: g.known ?? [], lines: (g.lines ?? []).map(id => S.cart.findIndex(l => l.id === id) + 1), line: g.l ? S.cart.indexOf(g.l) + 1 : 0},
    toast: t && {item: t.item?.id ?? '', sel: t.sel ?? {}, b: t.b, s: t.s ?? '', sum: t.sum ?? '', fix: !!t.id, un: t.un ?? ''},
  }
}
const WORDS = () => {
  const walk = document.createTreeWalker(document.getElementById('k'), NodeFilter.SHOW_ELEMENT), all = []
  for (let e = walk.currentNode; e; e = walk.nextNode()) if (!/^(ON-|SVG|PATH|RECT|G$)/i.test(e.tagName) && [...e.childNodes].some(c => c.nodeType === 3 && c.data.trim() || /^ON-/.test(c.nodeName))) all.push(e.textContent.replace(/\s+/g, ' ').trim())
  return all
}

const browser = await chromium.launch({channel: 'chrome', headless: true})
const context = await browser.newContext({viewport: {width: 1080, height: 1920}, reducedMotion: 'reduce'})
await context.route('**/assets/food/*', r => r.fulfill({path: join(prd, 'assets/food', decodeURIComponent(new URL(r.request().url()).pathname.split('/').at(-1)))}))
const font = readFileSync(join(here, 'node_modules/pretendard/dist/web/variable/woff2/PretendardVariable.woff2')).toString('base64')
/* 시안에 글꼴 파일이 없어 같은 글꼴을 넣고, 계약(layout)에 없는 두 색은 앱과 같은 값으로 둔다 */
const MOCK_CSS = `@font-face{font-family:Pretendard;font-weight:45 920;src:url(data:font/woff2;base64,${font}) format("woff2-variations")}.k{--deep:color-mix(in srgb,var(--b) 68%,#000)!important;--pop:#f3b73f!important}`
const settle = p => p.evaluate(async () => {
  await document.fonts.ready
  await Promise.all([...document.images].map(i => i.complete || new Promise(r => (i.onload = i.onerror = r))))
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
})
/* 두 그림을 브라우저에서 견준다. 채널 차이가 24보다 크면 다른 점으로 센다 */
const DIFF = async ([a, b]) => {
  const load = async s => createImageBitmap(await (await fetch('data:image/png;base64,' + s)).blob()), [x, y] = await Promise.all([load(a), load(b)])
  const read = i => {
    const c = new OffscreenCanvas(i.width, i.height), g = c.getContext('2d')
    g.drawImage(i, 0, 0)
    return g.getImageData(0, 0, i.width, i.height)
  }
  const p = read(x), q = read(y), o = new ImageData(p.width, p.height)
  let n = 0, top = p.height, bottom = 0
  for (let i = 0; i < p.data.length; i += 4) {
    const d = Math.max(Math.abs(p.data[i] - q.data[i]), Math.abs(p.data[i + 1] - q.data[i + 1]), Math.abs(p.data[i + 2] - q.data[i + 2])) > 24, v = 200 + p.data[i] / 5
    if (d) {
      n++
      const r = Math.floor(i / 4 / p.width)
      top = Math.min(top, r)
      bottom = Math.max(bottom, r)
    }
    o.data.set(d ? [230, 0, 60, 255] : [v, v, v, 255], i)
  }
  const c = new OffscreenCanvas(p.width, p.height)
  c.getContext('2d').putImageData(o, 0, 0)
  const bytes = new Uint8Array(await (await c.convertToBlob()).arrayBuffer())
  let s = ''
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return {n, share: n / (p.width * p.height), rows: n ? [top, bottom] : null, png: btoa(s)}
}

const result = {}, queue = scenes.filter(s => !only || s[0].includes(only)), diff = await context.newPage()
await Promise.all(Array.from({length: 4}, async () => {
  const app = await context.newPage()
  app.on('pageerror', e => console.log('앱 오류', e.message))
  await app.goto('http://127.0.0.1:5492/test/visual/index.html')
  await app.waitForFunction(() => window.show)
  for (let scene = queue.shift(); scene; scene = queue.shift()) {
    const [name, state, then] = scene, page = await context.newPage()
    try {
      page.on('pageerror', e => console.log(name, '시안 오류', e.message))
      await page.goto('http://127.0.0.1:5491/kiosk.html?still')
      await page.addStyleTag({content: MOCK_CSS})
      const words = await page.evaluate(async ([o, x]) => {
        const {low, sold, ...rest} = o
        await document.fonts.load('700 30px Pretendard')
        if (sold) Kiosk.S.sold = sold
        Kiosk.set(rest)
        if (low) {
          Kiosk.S.low = true
          Kiosk.render()
        }
        if (Array.isArray(x)) x.forEach(Kiosk.hear)
        else if (x) (0, eval)(x)
        Kiosk.render()
        document.querySelectorAll('.demo').forEach(e => e.remove())
      }, [state, then]).then(() => page.evaluate(WORDS))
      await settle(page)
      const seen = await page.evaluate(READ), a = await page.screenshot({path: join(out, name + '.mock.png')})
      await app.evaluate(s => window.show(s), seen)
      await app.waitForTimeout(30)
      await settle(app)
      const mine = await app.evaluate(WORDS), b = await app.screenshot({path: join(out, name + '.app.png')})
      const {png, ...r} = await diff.evaluate(DIFF, [a.toString('base64'), b.toString('base64')])
      if (r.n) writeFileSync(join(out, name + '.diff.png'), Buffer.from(png, 'base64'))
      result[name] = {...r, gone: words.filter(w => !mine.includes(w)), added: mine.filter(w => !words.includes(w))}
    } catch (e) {
      console.log(name, e.message.split('\n')[0])
      result[name] = {n: -1, share: 1, error: e.message.split('\n')[0]}
    }
    await page.close()
  }
}))
await browser.close()
await vite.close()
mock.close()
const all = Object.entries(result).sort((a, b) => b[1].share - a[1].share)
writeFileSync(join(out, 'result.json'), JSON.stringify(Object.fromEntries(all), null, 1))
for (const [name, r] of all.filter(([, r]) => r.share > 0.0005)) console.log(`${(r.share * 100).toFixed(2)}%`.padStart(7), name, r.rows?.join('–') ?? '', r.error ?? '', r.gone?.length || r.added?.length ? `| 시안: ${r.gone.slice(0, 4).join(' / ')} | 앱: ${r.added.slice(0, 4).join(' / ')}` : '')
console.log(`${all.length}장 가운데 ${all.filter(([, r]) => r.n === 0).length}장은 픽셀까지 같고, ${all.filter(([, r]) => r.share <= 0.0005).length}장은 0.05% 안쪽`)
