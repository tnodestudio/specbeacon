import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { MODULES, ROOT } from '../scripts/project.mjs'

// The studio installed in a project, as npm does it: its dependencies lie beside it in the project's node_modules.
let project, server
const get = (file) => fetch(`http://127.0.0.1:${server.httpServer.address().port}/@fs/${join(project, file).replaceAll('\\', '/').replace(/^\//, '')}`)

before(async () => {
  project = realpathSync(mkdtempSync(join(tmpdir(), 'ds-fonts-')))
  const modules = join(project, 'node_modules')
  const studio = join(modules, '@tnodestudio', 'specbeacon')
  const { files } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  for (const f of ['package.json', ...files.filter((f) => !f.startsWith('!'))]) cpSync(join(ROOT, f), join(studio, f), { recursive: true })
  for (const name of readdirSync(MODULES).filter((n) => !n.startsWith('.') && n !== '@tnodestudio')) {
    if (name.startsWith('@fontsource')) cpSync(join(MODULES, name), join(modules, name), { recursive: true })
    else symlinkSync(join(MODULES, name), join(modules, name), 'junction')
  }
  mkdirSync(join(modules, 'theirs'))
  for (const f of ['.env', 'package.json', 'node_modules/theirs/package.json']) writeFileSync(join(project, f), '{}')
  const r = spawnSync(process.execPath, [join(studio, 'bin', 'design-studio.mjs'), 'init', 'Check'], { cwd: project, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  process.env.STUDIO_PROJECT_DIR = join(project, 'design')
  server = await createServer({ configFile: join(studio, 'vite.config.ts'), root: studio, logLevel: 'silent', server: { host: '127.0.0.1', port: 0, ws: false, watch: null } })
  await server.listen()
})
after(async () => {
  await server?.close()
  delete process.env.STUDIO_PROJECT_DIR
  rmSync(project, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

test('a studio installed in a project serves every font it brings', async () => {
  for (const [name, file] of [
    ['@fontsource-variable/reddit-sans', 'reddit-sans-latin-wght-normal'],
    ['@fontsource-variable/jetbrains-mono', 'jetbrains-mono-latin-wght-normal'],
    ['@fontsource/roboto', 'roboto-latin-400-normal'],
    ['@fontsource/poppins', 'poppins-latin-400-normal'],
  ]) {
    const res = await get(`node_modules/${name}/files/${file}.woff2`)
    assert.equal(res.status, 200, name)
    assert.equal((await res.text()).slice(0, 4), 'wOF2', name)
  }
})

test('it serves nothing else of that project', async () => {
  for (const f of ['.env', 'package.json', 'node_modules/theirs/package.json']) assert.equal((await get(f)).status, 403, f)
})
