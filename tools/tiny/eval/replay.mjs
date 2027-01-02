// Node 24. 같은 소리를 키오스크의 TinyASR에 들려주고, 뜻을 풀기 전의 글로 잰다.
import {readFileSync, readdirSync, writeFileSync} from 'node:fs'
import {registerHooks} from 'node:module'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {gunzipSync} from 'node:zlib'

registerHooks({resolve(specifier, ctx, next) {
  return next(specifier === './near' ? './near.ts' : specifier, ctx)
}})
const [dir, split, out, source = '.', part = 0, parts = 1] = process.argv.slice(2)
const src = path => import(pathToFileURL(resolve(source, path)))
const {Tiny} = await src('src/devices/tiny.ts')
const {hintWords, nearWords} = await src('src/bridge/words.ts')
const {plain, namesIn} = await src('contracts/voice.mjs')
const read = path => readFileSync(path, 'utf8')
const rows = readdirSync(dir).filter(f => f.endsWith('.jsonl')).sort().flatMap(file =>
  read(resolve(dir, file)).trim().split('\n').map(line => ({...JSON.parse(line), group: file.split('.')[0]}))
).filter(r => r.split === split).filter((_, i) => i % parts === +part)
if (!rows.length) throw Error('대사와 소리 파일을 확인하세요')
const model = gunzipSync(readFileSync('public/models/ko.tiny'))
const wasm = await WebAssembly.instantiate(readFileSync(process.env.TINY_WASM || 'src/devices/tiny-relaxed.wasm'))
const tiny = new Tiny(wasm.instance, model)
const results = []
for (const store of new Set(rows.map(r => r.store))) {
  if (typeof store !== 'string' || !/^[\p{L}\p{N}_-]+$/u.test(store)) throw Error('매장 이름을 확인하세요')
  const catalog = JSON.parse(read(resolve(process.env.CATALOG_DIR || resolve(source, 'contracts/seed'), store + '.json')))
  const items = t => namesIn(plain(t), catalog).map(n => n.itemId).join('|')
  const lesson = {...hintWords(catalog), near: nearWords(catalog)}
  tiny.learn(lesson)
  for (const r of rows.filter(r => r.store === store)) {
    const audio = readFileSync(resolve(dir, r.id + '.wav'))
    if (audio.toString('ascii', 36, 40) !== 'data' || audio.readUInt32LE(24) !== 16000 || audio.readUInt16LE(22) !== 1 || audio.readUInt16LE(34) !== 16) throw Error(r.id)
    const sound = Float32Array.from(new Int16Array(new Uint8Array(audio).buffer, 44), n => n / 32768)
    const start = performance.now(), heard = tiny.write(sound), ms = performance.now() - start
    results.push({...r, heard, ms, exact: plain(heard) === plain(r.text), menu: items(r.text) === items(heard)})
  }
}
if (results.length !== rows.length) throw Error('매장 이름을 확인하세요')
writeFileSync(out, results.map(r => JSON.stringify(r)).join('\n') + '\n')
