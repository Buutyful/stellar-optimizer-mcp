import { resolve } from 'node:path'
import { nxViteTsPaths } from '@nx/vite/plugins/nx-tsconfig-paths.plugin'
import { defineConfig } from 'vite'

const root = resolve(__dirname, '../..')

export default defineConfig({
  root,
  resolve: {
    alias: {
      '@genshin-optimizer/gi/ui': resolve(
        root,
        'libs/gi/ui/src/util/agentRuns.ts'
      ),
    },
  },
  plugins: [nxViteTsPaths()],
})
