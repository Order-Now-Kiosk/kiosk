import {existsSync, mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {build, preview} from 'vite'
import type {TestProject} from 'vitest/node'

declare module 'vitest' {
  export interface ProvidedContext {
    app: string
    api: string
  }
}
const DUMMY = 'https://order-now-kiosk.github.io/dummy-api'
const SERVER = fileURLToPath(new URL('../../../dummy-api/server.mjs', import.meta.url))

/** 새로 지은 화면을 내놓고, 붙을 서버를 정한다. `E2E_API=node`면 옆 폴더의 더미를 새로 띄운다. `E2E_APP`이 있으면 이미 올려 둔 화면을 본다 */
export default async function (project: TestProject) {
  const folder = mkdtempSync(join(tmpdir(), 'ordernow-e2e-')), out = {build: {outDir: join(folder, 'dist'), emptyOutDir: true}}
  const live = process.env['E2E_APP']
  if (!live) await build({...out, logLevel: 'error'})
  const app = live ? null : await preview({...out, logLevel: 'error', preview: {host: '127.0.0.1', port: 5320}})
  let api = process.env['E2E_API'] || DUMMY, stop: (() => unknown) | undefined
  if (api === 'node') {
    if (!existsSync(SERVER)) throw new Error('옆 폴더에 dummy-api 가 없습니다')
    const {startServer} = (await import(SERVER)) as {startServer(o: object): Promise<{port: number; close(): unknown}>}
    const server = await startServer({port: 0, host: '127.0.0.1', dataFile: join(folder, 'state.json'), quiet: true})
    api = `http://127.0.0.1:${server.port}`
    stop = () => server.close()
  }
  project.provide('app', live ?? app!.resolvedUrls!.local[0]!)
  project.provide('api', api)
  console.log(`서버: ${api}`)
  return async () => {
    await app?.close()
    await stop?.()
    rmSync(folder, {recursive: true, force: true})
  }
}
