import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const read = (path) => JSON.parse(readFileSync(new URL(`../${path}/package.json`, import.meta.url), 'utf8'))

// npm puts the plugin beside a workspace's own vite when the plugin accepts that one. The plugin then loads that vite
// while the studio runs on its own, and no page opens. A plugin that refuses any later vite stays beside ours.
test('the React plugin accepts no vite later than the one the studio runs on', () => {
  const majors = read('node_modules/@vitejs/plugin-react').peerDependencies.vite.matchAll(/\^(\d+)/g).map((m) => Number(m[1]))
  const ours = Number(read('node_modules/vite').version.split('.')[0])
  assert.equal(Math.max(...majors), ours)
})
