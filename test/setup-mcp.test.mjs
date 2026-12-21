import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { SERVER, setupMcp } from '../scripts/setup-mcp.mjs'

let ws
beforeEach(() => {
  ws = mkdtempSync(join(tmpdir(), 'setup-mcp-'))
})
afterEach(() => rmSync(ws, { recursive: true, force: true }))

const read = (f) => JSON.parse(readFileSync(join(ws, f), 'utf8'))
const opencodeEntry = { type: 'local', command: ['specbeacon', 'mcp'], environment: { STUDIO_URL: 'http://localhost:5173' } }

test('a new workspace gets the server for Claude Code, Kiro and opencode', () => {
  setupMcp(ws)
  assert.deepEqual(read('.mcp.json').mcpServers['design-studio'], { type: 'stdio', ...SERVER })
  assert.equal(read('.kiro/settings/mcp.json').mcpServers['design-studio'].command, 'specbeacon')
  assert.deepEqual(read('opencode.json').mcp.servers['design-studio'], opencodeEntry)
})

// not design-studio too: another package has a command of that name, and npm does not install the two side by side then.
// Storybook's sb package has that effect on sb, which docs/USAGE.md answers.
test('the package installs the command the configs start, and sb for short', () => {
  const { bin } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.deepEqual(Object.keys(bin), [SERVER.command, 'sb'])
})

test('opencode: other servers and settings are kept; a plain-JSON opencode.jsonc is used instead of a new file', () => {
  writeFileSync(join(ws, 'opencode.jsonc'), JSON.stringify({ model: 'x/y', mcp: { servers: { other: { type: 'remote', url: 'https://e.example/mcp' } } } }))
  setupMcp(ws)
  assert.equal(existsSync(join(ws, 'opencode.json')), false)
  const cfg = read('opencode.jsonc')
  assert.equal(cfg.model, 'x/y')
  assert.equal(cfg.mcp.servers.other.url, 'https://e.example/mcp')
  assert.deepEqual(cfg.mcp.servers['design-studio'], opencodeEntry)
})

test('opencode: a config with comments, or in the opencode 1 format, is left unchanged', () => {
  const jsonc = '{\n  // mine\n  "model": "x/y",\n}\n'
  writeFileSync(join(ws, 'opencode.jsonc'), jsonc)
  assert.match(setupMcp(ws).join('\n'), /opencode\.jsonc: not changed/)
  assert.equal(readFileSync(join(ws, 'opencode.jsonc'), 'utf8'), jsonc)

  const v1 = JSON.stringify({ mcp: { other: { type: 'local', command: ['x'], enabled: true } } })
  writeFileSync(join(ws, 'opencode.json'), v1)
  assert.match(setupMcp(ws).join('\n'), /opencode\.json: not changed \(its "mcp" block is in an older opencode format/)
  assert.equal(readFileSync(join(ws, 'opencode.json'), 'utf8'), v1)
})

test('an existing design-studio entry is kept unless --force', () => {
  writeFileSync(join(ws, 'opencode.json'), JSON.stringify({ mcp: { servers: { 'design-studio': { type: 'local', command: ['mine'] } } } }))
  setupMcp(ws)
  assert.deepEqual(read('opencode.json').mcp.servers['design-studio'].command, ['mine'])
  setupMcp(ws, { force: true })
  assert.deepEqual(read('opencode.json').mcp.servers['design-studio'], opencodeEntry)
})
