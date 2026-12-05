// The engine's version: a hash of its code and data (engine/packages/*/src, tests left out).
//
// Saved Team optimize results, warm-start builds and solves are kept under it (see
// libs/gi/page-team/src/TeamOptimize/runCache): a change to the engine never reuses what older code
// found. The page reads it from a <meta name="go-engine-version"> tag. In development the tag has
// the version of the moment the page loads, and an engine file changed while it is open sends the
// new one (`go:engine-version`). A build has one version, so a deploy that leaves the engine alone
// keeps what was saved.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import type { Plugin } from 'vite'

const SOURCE = /\.(ts|json)$/
const TEST = /\.(test|spec)\.ts$/

function sourceFiles(dir: string, files: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name !== 'tests' && entry.name !== 'node_modules')
        sourceFiles(path, files)
    } else if (SOURCE.test(entry.name) && !TEST.test(entry.name))
      files.push(path)
  }
  return files
}

function isEngineSource(packagesDir: string, file: string) {
  const path = relative(packagesDir, file)
  if (path.startsWith('..')) return false
  const parts = path.split(/[\\/]/)
  return (
    parts.includes('src') &&
    !parts.includes('tests') &&
    !parts.includes('node_modules') &&
    SOURCE.test(file) &&
    !TEST.test(file)
  )
}

/** The hash of every engine package's sources, by path and content */
export function engineVersion(packagesDir: string): string {
  const hash = createHash('sha256')
  for (const pkg of readdirSync(packagesDir, { withFileTypes: true })) {
    if (!pkg.isDirectory()) continue
    // (packages one level down: optimizers/team, calc/wr...)
    const dirs = readdirSync(join(packagesDir, pkg.name), {
      withFileTypes: true,
    })
    const roots = dirs.some((d) => d.isDirectory() && d.name === 'src')
      ? [join(packagesDir, pkg.name, 'src')]
      : dirs
          .filter((d) => d.isDirectory())
          .map((d) => join(packagesDir, pkg.name, d.name, 'src'))
    for (const root of roots) {
      let files: string[]
      try {
        files = sourceFiles(root)
      } catch {
        continue
      }
      for (const file of files.sort()) {
        hash.update(relative(packagesDir, file).split(sep).join('/'))
        hash.update('\0')
        hash.update(readFileSync(file))
        hash.update('\0')
      }
    }
  }
  return hash.digest('hex').slice(0, 16)
}

export function engineVersionPlugin(packagesDir: string): Plugin {
  let version = engineVersion(packagesDir)
  return {
    name: 'go-engine-version',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { name: 'go-engine-version', content: version },
        injectTo: 'head',
      },
    ],
    configureServer(server) {
      let timer: ReturnType<typeof setTimeout> | undefined
      const changed = (file: string) => {
        if (!isEngineSource(packagesDir, file)) return
        clearTimeout(timer)
        timer = setTimeout(() => {
          const next = engineVersion(packagesDir)
          if (next === version) return
          version = next
          server.ws.send({
            type: 'custom',
            event: 'go:engine-version',
            data: { version },
          })
        }, 200)
      }
      server.watcher.on('change', changed)
      server.watcher.on('add', changed)
      server.watcher.on('unlink', changed)
    },
  }
}
