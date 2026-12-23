import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { build } from 'esbuild'
import { z } from 'zod'
import { builtDesign, Fail, registerReadTools } from '../scripts/read-tools.mjs'

const URL_A = 'https://studio.example/versions/a'
const asset = (name, type, bytes) => ({ name, type, bytes, width: null, height: null, sha256: '', svgKey: null, usedIn: [] })
const BUILD = {
  'spec/index.json': {
    project: { title: 'Shop', targets: ['react'], stack: {} },
    files: [{ id: 'app', name: 'App', platform: 'web', frames: 1 }],
    frames: [{ id: 'cart', title: 'Cart', file: 'app', page: 'Orders', screen: 'cart', look: 'Phone, dark', link: '/f/app/cart' }],
    flows: [],
    tokenFiles: ['tokens.css'],
    assets: 3,
  },
  'spec/assets.json': [asset('logo.svg', 'image/svg+xml', 6), asset('photo.png', 'image/png', 3), asset('fonts/big.woff2', 'font/woff2', 9)],
  'spec/assets/logo.svg': Buffer.from('<svg/>'),
  'spec/assets/photo.png': Buffer.from('png'),
  'f/app/cart.md': '# Cart\n\n- Studio link: /f/app/cart\n',
}

/** The tools as a client sees them, over the build above, with the options a hosted server gives unless others are passed. */
async function connect(options) {
  const read = []
  const server = new McpServer({ name: 'test', version: '1' })
  registerReadTools(server, {
    inputs: { version: z.string().optional() },
    open: ({ version, link }) => {
      if (version !== 'a' && !link?.startsWith(URL_A)) throw new Fail('No such version.')
      return builtDesign(URL_A, async (path) => (read.push(path), BUILD[path] ?? null))
    },
    ...options,
  })
  const client = new Client({ name: 'test', version: '1' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(a), client.connect(b)])
  const call = async (name, args) => {
    const r = await client.callTool({ name, arguments: args })
    return { ...r, text: r.content.map((c) => c.text ?? '').join('') }
  }
  return { client, call, read }
}

test('every read tool asks open() which design to read, with the fields the server added', async () => {
  const { client, call, read } = await connect()
  const own = { read_design_link: { link: 'https://elsewhere.example/' }, get_token_file: { name: 'tokens.css' }, get_asset: { name: 'logo.svg' } }
  const { tools } = await client.listTools()
  assert.equal(tools.length, 12)
  for (const t of tools) {
    assert.ok(t.inputSchema.properties.version, t.name)
    const r = await call(t.name, { ...own[t.name], version: 'b' })
    assert.deepEqual([r.isError, r.text], [true, 'No such version.'], t.name)
  }
  assert.deepEqual(read, [])
})

test('a link to the build names the design and the frame, and the answer links back to the build', async () => {
  const { call } = await connect()
  assert.match((await call('read_design_link', { link: `${URL_A}/f/app/cart` })).text, /Studio link: https:\/\/studio\.example\/versions\/a\/f\/app\/cart\n/)
  assert.match((await call('list_frames', { version: 'a', query: 'phone, dark' })).text, /"link": "https:\/\/studio\.example\/versions\/a\/f\/app\/cart"/)
  assert.match((await call('get_section', { version: 'a', file: 'app' })).text, /https:\/\/studio\.example\/versions\/a\/f\/app\/cart\.md/)
  // a link that names only the build, with the frame beside it
  assert.match((await call('get_frame_spec', { link: `${URL_A}/`, file: 'app', frame: 'cart' })).text, /^# Cart/)
})

test('without a browser or a disk, no tool or text sends the agent to one', async () => {
  const { client, call } = await connect()
  const { tools } = await client.listTools()
  const said = JSON.stringify(tools) + (await call('get_overview', { version: 'a' })).text + (await call('list_assets', { version: 'a' })).text
  assert.doesNotMatch(said, /screenshot_frame|export_node|save_to/)

  const full = await connect({ frameAssets: async (t) => ({ content: [{ type: 'text', text: `shown in ${t.frame}` }] }), save: (to, name) => `saved ${to}${name}` })
  assert.match((await full.call('get_overview', { version: 'a' })).text, /screenshot_frame/)
  assert.equal((await full.call('list_assets', { version: 'a', file: 'app', frame: 'cart' })).text, 'shown in cart')
  const writes = async (c) => (await c.client.listTools()).tools.filter((t) => !t.annotations.readOnlyHint).map((t) => t.name)
  assert.deepEqual([await writes(await connect()), await writes(full)], [[], ['get_asset']])
  assert.match((await full.call('get_asset', { version: 'a', name: 'photo.png', save_to: 'src/' })).text, /^saved src\/photo\.png/)
})

test('the MCP server marks its own tools that only read, and none that can write', async () => {
  const marked = async (env) => {
    const client = new Client({ name: 'test', version: '1' })
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL('../scripts/studio-mcp.mjs', import.meta.url))], env: { ...process.env, ...env } }))
    const { tools } = await client.listTools()
    await client.close()
    return (names) => names.map((n) => tools.find((t) => t.name === n).annotations?.readOnlyHint === true)
  }
  const local = await marked({ STUDIO_PROJECT_DIR: fileURLToPath(new URL('../templates/project', import.meta.url)) })
  assert.deepEqual(local(['screenshot_frame', 'get_spec_target', 'check_specs']), [true, true, true])
  assert.deepEqual(local(['get_asset', 'export_node', 'update_spec', 'set_spec_source']), [false, false, false, false])
  const remote = await marked({ STUDIO_REMOTE: '1', STUDIO_URL: URL_A })
  assert.deepEqual(remote(['screenshot_frame', 'get_asset', 'export_node']), [true, false, false])
})

test('an asset that cannot be shown is named by its place in the repository, without reading it', async () => {
  const { call, read } = await connect()
  assert.match((await call('get_asset', { version: 'a', name: 'fonts/big.woff2' })).text, /design\/assets\/fonts\/big\.woff2/)
  assert.deepEqual(read, ['spec/assets.json'])
  assert.equal((await call('get_asset', { version: 'a', name: 'photo.png' })).content[0].data, Buffer.from('png').toString('base64'))
  assert.match((await call('get_asset', { version: 'a', name: 'logo.svg' })).text, /<svg\/>/)
})

test('the module bundles for a Worker: nothing it imports needs Node', async () => {
  const { errors } = await build({ entryPoints: [fileURLToPath(new URL('../scripts/read-tools.mjs', import.meta.url))], bundle: true, write: false, platform: 'browser', format: 'esm', logLevel: 'silent' }).catch((e) => e)
  assert.deepEqual(errors.map((e) => e.text), [])
})
