// contracts/openapi.yaml 의 schemas 에서 src/api/schema.ts 를 만든다. `node tools/api-types.mjs`
import {readFileSync, writeFileSync} from 'node:fs'
import {parse} from 'yaml'
const root = new URL('..', import.meta.url)
const {components: {schemas}, paths} = parse(readFileSync(new URL('contracts/openapi.yaml', root), 'utf8'))
const key = k => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k))
const name = ref => ref.split('/').at(-1)
function ts(s, pad = '') {
  if (!s || typeof s !== 'object') return 'unknown'
  if (s.$ref) return name(s.$ref)
  if ('const' in s) return JSON.stringify(s.const)
  if (s.enum) return s.enum.map(v => JSON.stringify(v)).join(' | ')
  if (s.allOf) return s.allOf.map(x => ts(x, pad)).join(' & ')
  const any = s.anyOf ?? s.oneOf
  if (any) return any.map(x => ts(x, pad)).join(' | ')
  return [s.type].flat().map(t => {
    if (t === 'integer' || t === 'number') return 'number'
    if (t === 'array') return `Array<${ts(s.items, pad)}>`
    if (t !== 'object') return t
    const p = Object.entries(s.properties ?? {}), need = new Set(s.required ?? [])
    if (!p.length) return `Record<string, ${s.additionalProperties ? ts(s.additionalProperties, pad) : 'unknown'}>`
    return `{\n${p.map(([k, v]) => `${pad}  ${v.description ? `/** ${v.description} */\n${pad}  ` : ''}${key(k)}${need.has(k) ? '' : '?'}: ${ts(v, pad + '  ')}`).join('\n')}\n${pad}}`
  }).join(' | ')
}
const beat = Object.values(paths).flatMap(p => Object.values(p)).find(o => o.operationId === 'reportHealth')
const uses = new Set()
const walk = s => JSON.stringify(s).replace(/"\$ref":"#\/components\/schemas\/(\w+)"/g, (_, n) => (uses.has(n) || (uses.add(n), walk(schemas[n])), ''))
// 키오스크가 쓰는 것만
for (const n of ['Error', 'Session', 'Catalog', 'Layout', 'Cart', 'CartCommand', 'VoiceContext', 'VoiceResult', 'ConnectRef', 'Handoff', 'Order', 'Receipt', 'Refund', 'HelpRequest', 'Tokens', 'Device', 'Accepting']) uses.add(n), walk(schemas[n])
const out = ['// contracts/openapi.yaml 에서 만든 파일입니다. 손으로 고치지 않습니다. `node tools/api-types.mjs`', '']
for (const [n, s] of Object.entries(schemas)) if (uses.has(n)) out.push(`${s.description ? `/** ${s.description} */\n` : ''}export type ${n === 'Error' ? 'ErrorBody' : n} = ${ts(s)}`, '')
out.push(`export type HealthReport = ${ts(beat.requestBody.content['application/json'].schema)}`, '', `export type HealthAnswer = ${ts(beat.responses['200'].content['application/json'].schema)}`, '')
writeFileSync(new URL('src/api/schema.ts', root), out.join('\n'))
