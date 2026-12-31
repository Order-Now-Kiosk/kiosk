// contracts/device-bridge.json 에서 src/bridge/messages.ts 를 만든다. `node tools/bridge-types.mjs`
import {readFileSync, writeFileSync} from 'node:fs'
const root = new URL('..', import.meta.url)
const spec = JSON.parse(readFileSync(new URL('contracts/device-bridge.json', root), 'utf8'))
const key = k => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k))
function ts(s, pad = '') {
  if (!s || typeof s !== 'object') return 'unknown'
  if ('const' in s) return JSON.stringify(s.const)
  if (s.enum) return s.enum.map(v => JSON.stringify(v)).join(' | ')
  const any = s.anyOf ?? s.oneOf
  if (any) return any.map(x => ts(x, pad)).join(' | ')
  const types = Array.isArray(s.type) ? s.type : [s.type]
  return types.map(t => {
    if (t === 'null') return 'null'
    if (t === 'string' || t === 'boolean') return t
    if (t === 'integer' || t === 'number') return 'number'
    if (t === 'array') return `Array<${ts(s.items, pad)}>`
    if (t === 'object') {
      const p = Object.entries(s.properties ?? {})
      if (!p.length) return s.additionalProperties === false ? 'Record<string, never>' : 'Record<string, unknown>'
      const need = new Set(s.required ?? [])
      return `{\n${p.map(([k, v]) => `${pad}  ${v.description ? `/** ${v.description} */\n${pad}  ` : ''}${key(k)}${need.has(k) ? '' : '?'}: ${ts(v, pad + '  ')}`).join('\n')}\n${pad}}`
    }
    return 'unknown'
  }).join(' | ')
}
const out = ['// contracts/device-bridge.json 에서 만든 파일입니다. 손으로 고치지 않습니다. `node tools/bridge-types.mjs`', '']
out.push('export interface BridgeCommands {')
for (const c of spec.commands) out.push(`  /** ${c.when} */`, `  ${JSON.stringify(c.type)}: {`, `    payload: ${ts(c.payload, '    ')}`, `    result: ${ts(c.result?.schema, '    ')}`, '  }')
out.push('}', '', 'export interface BridgeEvents {')
for (const e of spec.events) out.push(`  /** ${e.when} */`, `  ${JSON.stringify(e.type)}: ${ts(e.payload, '  ')}`)
out.push('}', '', `export type BridgeErrorCode = ${spec.errors.map(e => JSON.stringify(e.code)).join(' | ')}`, `export type MockScene = ${spec.mock.scenes.map(s => JSON.stringify(s)).join(' | ')}`, '')
writeFileSync(new URL('src/bridge/messages.ts', root), out.join('\n'))
