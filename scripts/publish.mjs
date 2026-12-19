// `design-studio publish`: sends the built studio to the hosted studio (https://studio.tnodes.com), where the project's
// team opens it. The project is "publish" in design/studio.json (--project <id> overrides). Signing in: account.mjs.
// A version carries the branch and commit it was built from. A build with uncommitted changes is marked as a draft.
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { accessToken, passing, site } from './account.mjs'
import { projectSettings } from './project.mjs'

const AT_ONCE = 8
const option = (args, name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)

function git(workspace, ...args) {
  const r = spawnSync('git', args, { cwd: workspace, encoding: 'utf8' })
  return r.status === 0 ? r.stdout.trimEnd() : ''
}
const gitState = (workspace) => ({
  commit: git(workspace, 'rev-parse', '--verify', 'HEAD'),
  changes: git(workspace, 'status', '--porcelain').split('\n').filter(Boolean),
})

async function callOnce(method, path, body) {
  const headers = { Authorization: `Bearer ${await accessToken()}` }
  const res = await fetch(`${site()}/api${path}`, { method, body, headers }).catch((e) => ({ status: 0, problem: e.cause?.message ?? e.message }))
  if (res.status >= 200 && res.status < 300) return res.status === 204 ? null : res.json()
  const said = res.problem ?? (await res.json().catch(() => ({}))).error ?? ''
  throw Object.assign(new Error(`${site()} ${res.status ? `answered ${res.status}` : 'is not reachable'}${said && `: ${said}`}`), { status: res.status })
}
/** One call to the API, repeated when the network or the service fails for a moment, also while the token is renewed. */
async function call(method, path, body, pause = 1000) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await callOnce(method, path, body)
    } catch (e) {
      if (attempt === 4 || !passing(e.status)) throw e
      await new Promise((resolve) => setTimeout(resolve, pause * 2 ** (attempt - 1)))
    }
  }
}

/** Checks everything that can be wrong before the build, which takes a while. */
export async function preparePublish(dir, args = []) {
  const workspace = dirname(dir)
  const project = option(args, '--project') || projectSettings(dir).publish
  if (!project)
    throw new Error(`no project to publish to. Create one on your team's page at ${site()}, then put the id its page shows in design/studio.json:  "publish": "<project id>"  (or pass --project <id>).`)
  const before = gitState(workspace)
  if (!before.commit) throw new Error('a version names the commit it was built from, and this folder has none yet. Commit the design first.')
  // CI often checks out a commit instead of a branch, and names the branch in its environment
  const env = process.env
  const branch = option(args, '--branch') || git(workspace, 'symbolic-ref', '--short', '-q', 'HEAD') || env.GITHUB_HEAD_REF || env.GITHUB_REF_NAME || env.CI_COMMIT_REF_NAME
  if (!branch) throw new Error('no branch is checked out. Name the one this version belongs to:  design-studio publish --branch <name>')
  await accessToken()
  return { workspace, project, branch, before }
}

/** Uploads the built site in `dist` and returns the address of its version. */
export async function publish({ workspace, project, branch, before }, dist, { pause } = {}) {
  const after = gitState(workspace)
  // building can change a committed file (design/generated), and someone can edit or commit meanwhile
  const changes = [...new Set([...before.changes, ...after.changes])]
  const dirty = changes.length > 0 || after.commit !== before.commit
  const files = readdirSync(dist, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath ?? e.path, e.name))
    .map((file) => ({ file, path: relative(dist, file).split(sep).join('/'), size: statSync(file).size }))
  const manifest = JSON.stringify({ branch, commit: before.commit, dirty, files: files.map(({ path, size }) => ({ path, size })) })
  let version
  try {
    version = await call('POST', `/projects/${encodeURIComponent(project)}/versions`, manifest, pause)
  } catch (e) {
    throw e.status === 404 ? new Error(`there is no project ${project} at ${site()} that you can publish to. Check "publish" in design/studio.json, and that you are in its team.`) : e
  }
  const name = `${branch} at ${before.commit.slice(0, 7)}`
  if (version.ready) console.log(`${name} is already published; nothing was uploaded.`)
  else {
    console.log(`Uploading ${files.length} files (${(files.reduce((n, f) => n + f.size, 0) / 1e6).toFixed(1)} MB), ${name}...`)
    const waiting = [...files]
    const upload = async () => {
      for (let f; (f = waiting.shift()); ) await call('PUT', `/versions/${version.id}/files/${f.path.split('/').map(encodeURIComponent).join('/')}`, readFileSync(f.file), pause)
    }
    await Promise.all(Array.from({ length: AT_ONCE }, upload))
    version = await call('POST', `/versions/${version.id}/complete`, undefined, pause)
    if (dirty) console.log(`Marked as a draft: ${changes.length ? `these changes are not committed:\n${changes.slice(0, 10).map((l) => `  ${l}`).join('\n')}${changes.length > 10 ? `\n  and ${changes.length - 10} more` : ''}` : 'a commit was made during the build.'}`)
  }
  return `${site()}/versions/${version.id}/`
}
