// Typechecks the project. In a workspace it first (re)writes design/tsconfig.json, which points @studio and the
// dependencies at this install; the file holds absolute paths of this machine, so design/.gitignore lists it. It is
// written only when it changes: the dev server reloads the page on every write (Vite clears its cache).
// Inside this repo it is plain `tsc --noEmit`.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { MODULES, ROOT, projectDir, resolveDep } from './project.mjs'
import { cli } from './cli-name.mjs'

export function writeWorkspaceTsconfig(dir = projectDir()) {
  const modules = MODULES
  const config = {
    compilerOptions: {
      target: 'ES2022',
      lib: ['ES2022', 'DOM', 'DOM.Iterable'],
      module: 'ESNext',
      moduleResolution: 'bundler',
      jsx: 'react-jsx',
      strict: true,
      noUnusedLocals: true,
      noUnusedParameters: true,
      skipLibCheck: true,
      resolveJsonModule: true,
      isolatedModules: true,
      noEmit: true,
      typeRoots: [join(modules, '@types')],
      types: ['react', 'react-dom'],
      paths: { '@project/*': ['./*'], '@studio/*': [join(ROOT, 'src', '*')], '*': [join(modules, '@types', '*'), join(modules, '*')] },
    },
    include: ['.', join(ROOT, 'src', 'vite-env.d.ts')],
    exclude: ['generated', 'node_modules'],
  }
  const file = join(dir, 'tsconfig.json')
  const text = JSON.stringify(config, null, 2) + '\n'
  if (!existsSync(file) || readFileSync(file, 'utf8') !== text) writeFileSync(file, text)
}

// run directly (not imported); pathToFileURL encodes spaces like import.meta.url does
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = projectDir()
  if (!existsSync(join(dir, 'project.ts'))) {
    console.error(`typecheck: no project at ${dir}. Run it in a workspace with design/ (${cli()} init), or set PROJECT / STUDIO_PROJECT_DIR.`)
    process.exit(1)
  }
  writeWorkspaceTsconfig(dir)
  const r = spawnSync(process.execPath, [resolveDep('typescript', 'bin/tsc'), '--noEmit', '-p', join(dir, 'tsconfig.json')], { stdio: 'inherit', cwd: dir })
  process.exit(r.status ?? 1)
}
