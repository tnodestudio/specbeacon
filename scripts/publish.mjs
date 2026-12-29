// `specbeacon publish`: sends the built studio to the hosted studio (https://studio.tnodes.com), where the project's
// team opens it. The project is "publish" in design/studio.json (--project <id> overrides). Signing in: account.mjs.
// A version carries the branch and commit it was built from. A build with uncommitted changes in design/ is marked as a
// draft; the rest of the workspace (PRDs, notes) is not in the build, so its changes do not count.
// The hosted studio keeps the approval of a frame while each new version of the branch has that frame with the same hash
// (scripts/frame-hash.mjs), and cannot tell a design whose frames could not be read or hashed from one that lost or
// changed them all. So such a version is not sent, unless --end-approvals says so. A draft ends no approvals.
// It also carries a note, one line on what changed for people who do not read commits: --note, or the commit's subject.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, join, relative, sep } from 'node:path'
import { accessToken, call, login, site } from './account.mjs'
import { branchOf, changesIn, git, listed } from './git.mjs'
import { linkProject, signedInAgain } from './hosted.mjs'
import { projectSettings } from './project.mjs'
import { cli } from './cli-name.mjs'

const AT_ONCE = 24 // files on their way together: each is small, and the time is the way there and back
const NAMED = 5 // frames without a hash that are named; the rest are counted
const option = (args, name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)

const gitState = (dir) => ({
  commit: git(dirname(dir), 'rev-parse', '--verify', 'HEAD'),
  changes: changesIn(dirname(dir), dir),
})

/**
 * Checks everything that can be wrong before the build, which takes a while. With `ask`, in a terminal, it also does
 * what is missing: it signs in, and links the design to a project.
 */
export async function preparePublish(dir, args = [], { ask, open } = {}) {
  const workspace = dirname(dir)
  const note = option(args, '--note')?.replace(/\s+/g, ' ').trim()
  if (args.includes('--note') && (!note || note.startsWith('--'))) throw new Error(`--note needs a text:  ${cli()} publish --note "New checkout screens"`)
  let project = option(args, '--project') || projectSettings(dir).publish
  const links = ask && !process.env.STUDIO_TOKEN // a project token is for one project, which its page names
  const named = `the id that the project's page at ${site()} shows in design/studio.json:  "publish": "<project id>"  (or pass --project <id>)`
  if (!project && process.env.STUDIO_TOKEN) throw new Error(`no project to publish to. STUDIO_TOKEN is a project token, so nothing is chosen for you: put ${named}.`)
  if (!project && !links) throw new Error(`no project to publish to. Run  ${cli()} publish  in a terminal once: it lets you pick or create one. Or put ${named}.`)
  if (!gitState(dir).commit) throw new Error('a version names the commit it was built from, and this folder has none yet. Commit the design first.')
  // CI often checks out a commit instead of a branch, and names the branch in its environment
  const env = process.env
  const branch = option(args, '--branch') || branchOf(workspace) || env.GITHUB_HEAD_REF || env.GITHUB_REF_NAME || env.CI_COMMIT_REF_NAME
  if (!branch) throw new Error(`no branch is checked out. Name the one this version belongs to:  ${cli()} publish --branch <name>`)
  // the first publish of a design: said before the sign-in, so before anything is sent
  if (!project) console.log(`${cli()} publish sends a build of ${basename(dir)}/ to ${site()}: its screens with their code, specs, tokens, assets, small pictures, the branch, the commit's id and a note.\nThe rest of this folder stays here. Who can open it, and how to delete it: ${site()}/docs/where\n`)
  await accessToken().catch((e) => {
    if (!links || !e.needsLogin) throw e
    return login({ open })
  })
  project ||= await linkProject(dir, ask, open)
  // in a terminal, a sign-in that the hosted studio no longer accepts is made again when the upload starts
  return { dir, project, branch, note, endApprovals: args.includes('--end-approvals'), before: gitState(dir), signIn: links ? { open } : null }
}

/** The line about the frames that have no hash; '' when each has one. */
function unhashed(frames) {
  const names = frames.filter((f) => !f.hash).map((f) => `${f.file}/${f.id}`)
  if (!names.length) return ''
  const more = names.length - NAMED
  return `No hash for ${names.length} of ${frames.length} frames (${names.slice(0, NAMED).join(', ')}${more > 0 ? ` and ${more} more` : ''}), so nothing tells whether they changed: each new version that is not a draft ends their approvals, so they have to be approved again.`
}

/** The files of the built site that go to the hosted studio. It answers the address of a frame or section with the root page, so their own pages, which plain static hosting needs, stay here. */
export const filesToSend = (dist) =>
  readdirSync(dist, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath ?? e.path, e.name))
    .map((file) => ({ file, path: relative(dist, file).split(sep).join('/'), size: statSync(file).size }))
    .filter((f) => !/^[fs]\/.+\/index\.html$/.test(f.path))

/**
 * Uploads the built site in `dist` and returns the address of its version. `report` is what the build says of the
 * frames (writeSpecIndex); `shots` adds the pictures to the site, once it is known that it may be published.
 */
export async function publish({ dir, project, branch, note, endApprovals, before, signIn }, dist, { pause, report = {}, shots } = {}) {
  const after = gitState(dir)
  // building can change a committed file (design/generated), and someone can edit or commit meanwhile
  const changes = [...new Set([...before.changes, ...after.changes])]
  const dirty = changes.length > 0 || after.commit !== before.commit
  const { frames = [] } = JSON.parse(readFileSync(join(dist, 'spec/index.json'), 'utf8'))
  // a list scanned from the source can still have frames with a hash, whose approvals hold
  const ends = `${frames.some((f) => f.hash) ? 'approvals' : 'every approval'} of ${branch}`
  const lost = `cannot say which frames are unchanged: ${report.why}`
  if (report.why && !dirty && !endApprovals)
    throw new Error(`nothing was uploaded. This version ${lost}\nPublishing it would end ${ends}, for good. Correct that, then publish again.\nA person who wants to end those approvals can publish it anyway, in a terminal:  ${cli()} publish --end-approvals`)
  if (report.why && dirty) console.log(`This version ${lost}\nIt is published because it is a draft, and a draft ends no approvals. Without uncommitted changes, publish stops here.`)
  const line = report.why ? '' : unhashed(frames)
  if (line) console.log(line)
  await shots?.(dist)
  const files = filesToSend(dist)
  const manifest = JSON.stringify({ branch, commit: before.commit, dirty, note: note || git(dirname(dir), 'log', '-1', '--format=%s', before.commit), files: files.map(({ path, size }) => ({ path, size })) })
  let version
  const start = () => call('POST', `/projects/${encodeURIComponent(project)}/versions`, manifest, pause)
  try {
    version = await (signIn ? signedInAgain(start, signIn.open) : start())
  } catch (e) {
    throw e.status === 404 ? new Error(`there is no project ${project} at ${site()} that you can publish to. Check "publish" in design/studio.json, and that you are in its team.`) : e
  }
  const name = `${branch} at ${before.commit.slice(0, 7)}`
  if (version.ready) console.log(`${name} is already published; nothing was uploaded${note ? ', and its note stays as it was' : ''}.`)
  else {
    console.log(`Uploading ${files.length} files (${(files.reduce((n, f) => n + f.size, 0) / 1e6).toFixed(1)} MB), ${name}...`)
    const waiting = [...files]
    const upload = async () => {
      for (let f; (f = waiting.shift()); ) await call('PUT', `/versions/${version.id}/files/${f.path.split('/').map(encodeURIComponent).join('/')}`, readFileSync(f.file), pause)
    }
    await Promise.all(Array.from({ length: AT_ONCE }, upload))
    version = await call('POST', `/versions/${version.id}/complete`, undefined, pause)
    if (report.why && !dirty) console.log(`This version ended ${ends}, because it ${lost}`)
    if (dirty) console.log(`Marked as a draft: ${changes.length ? `these changes are not committed:\n${listed(changes)}` : 'a commit was made during the build.'}`)
  }
  return `${site()}/versions/${version.id}/`
}
