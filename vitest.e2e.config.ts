import {defineConfig} from 'vitest/config'

/** 진짜 화면을 크롬으로 열어 손님처럼 누른다. 붙을 서버는 E2E_API 로 바꾼다 */
export default defineConfig({
  test: {
    include: ['test/e2e/**/*.e2e.ts'], globalSetup: 'test/e2e/serve.ts',
    testTimeout: 180_000, hookTimeout: 60_000,
    // Node 더미는 매장 하나를 모두가 나눠 쓰므로 차례로 한다
    ...(process.env['E2E_API'] ? {fileParallelism: false} : {maxWorkers: 4}),
  },
})
