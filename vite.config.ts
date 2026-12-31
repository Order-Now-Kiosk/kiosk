import {defineConfig} from 'vite'
import react from '@vitejs/plugin-react'
import basicSsl from '@vitejs/plugin-basic-ssl'
import {brand} from './src/styles/brand.ts'

// 카메라와 서명 키는 보안 연결(https 또는 localhost)에서만 됩니다.
// 다른 기기에서 열어 볼 때는 `npm run dev:https`를 씁니다.
export default defineConfig(({mode}) => ({
  base: './',
  plugins: [brand, react(), ...(mode === 'https' ? [basicSsl()] : [])],
  build: {target: 'es2022', outDir: 'dist', assetsInlineLimit: 0},
}))
