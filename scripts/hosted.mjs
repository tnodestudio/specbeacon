// The hosted studio (https://studio.tnodes.com) and this folder:
//   the first `specbeacon publish`   picks or creates the project, and writes its id to design/studio.json
//   specbeacon browse [dev]          opens the project's page there, or the studio on this computer
//   specbeacon status                who is signed in, and how far the newest version of this branch is
import { readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { call, login, openBrowser, site } from './account.mjs'
import { yes } from './ask.mjs'
import { branchOf, changesIn, commitOnly, git } from './git.mjs'
import { projectSettings } from './project.mjs'
import { cli } from './cli-name.mjs'

const projectUrl = (id) => `${site()}/projects/${encodeURIComponent(id)}`

/**
 * Makes a call, and once more after a new sign-in when the hosted studio refuses the one kept here: it has ended (401), or
 * it is from before a permission existed (403).
 */
export async function signedInAgain(make, open) {
  try {
    return await make()
  } catch (e) {
    if (!e.needsLogin) throw e
    console.log(e.status === 403 ? 'Your sign-in on this computer may only publish. Sign in once more to see your projects.' : `${site()} no longer accepts the sign-in on this computer. Sign in once more.`)
    await login({ open })
    return make()
  }
}

async function choose(ask, question, count) {
  for (;;) {
    const n = Number((await ask(`${question} [${count === 1 ? 1 : `1-${count}`}] `)) || (count === 1 ? 1 : NaN))
    if (Number.isInteger(n) && n >= 1 && n <= count) return n - 1
    console.log(count === 1 ? 'Type 1, or press Enter.' : `Type a number from 1 to ${count}.`)
  }
}

/** Whether git has studio.json as it is here, but for the project's id. */
function committed(dir) {
  const before = git(dirname(dir), 'show', `HEAD:./${basename(dir)}/studio.json`)
  const rest = (text) => JSON.stringify({ ...JSON.parse(text), publish: undefined })
  return before !== '' && rest(before) === rest(readFileSync(join(dir, 'studio.json'), 'utf8'))
}

/** Asks for the project to publish to, or creates it, and writes its id to design/studio.json. */
export async function linkProject(dir, ask, open) {
  const { teams } = await signedInAgain(() => call('GET', '/projects'), open)
  if (!teams.length) throw new Error(`you are in no team yet. Open the invite link that your team's owner sent you, or see ${site()}`)
  const choices = [
    ...teams.flatMap((team) => team.projects.map((p) => ({ ...p, says: `${p.name}, in ${team.name}` }))),
    ...teams.filter((t) => !t.full).map((team) => ({ team, says: `A new project in ${team.name}` })),
  ]
  const full = teams.filter((t) => t.full).map((t) => t.name)
  if (!choices.length) throw new Error(`your teams have no project, and no room for a new one (${full.join(', ')}). See ${site()}`)
  console.log(`\nThis design has no project at ${site()} yet. Publish it to:\n${choices.map((c, i) => `  ${i + 1}. ${c.says}`).join('\n')}`)
  if (full.length) console.log(`  (${full.join(', ')}: no room for another project)`)
  let project
  for (;;) {
    project = choices[await choose(ask, 'Which one?', choices.length)]
    if (project.team) break
    const { version } = await call('GET', `/projects/${encodeURIComponent(project.id)}/status`)
    if (!version || (await yes(ask, `${project.name} already has a design, published ${new Date(version.published_at).toLocaleDateString()}. Is this a new version of that design?`, false))) break
  }
  if (project.team) {
    const { title } = projectSettings(dir)
    project = await call('POST', `/teams/${encodeURIComponent(project.team.id)}/projects`, JSON.stringify({ name: (await ask(`Name of the project [${title}] `)) || title }))
    console.log(`Created ${project.name}: ${projectUrl(project.id)}`)
  }

  const [workspace, file] = [dirname(dir), join(dir, 'studio.json')]
  const alone = committed(dir)
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), publish: project.id }, null, 2) + '\n')
  console.log(`Wrote "publish": "${project.id}" to design/studio.json.`)
  const message = `Publish the design to ${project.name}`
  if (alone && changesIn(workspace, file).length && (await yes(ask, 'Commit that line? Without it this version is a draft, which nobody can approve.'))) {
    try {
      commitOnly(workspace, message, [file])
    } catch (e) {
      throw new Error(`the project's id is in design/studio.json, but it is not committed. ${e.message}\nWhen that is solved, run:  git commit -m "${message}" -- "${file}"`)
    }
  }
  return project.id
}

/** The address `specbeacon browse` opens; `dir` is the design folder, or null outside one. */
export const homeOf = (dir) => {
  const id = dir && projectSettings(dir).publish
  return id ? projectUrl(id) : `${site()}/`
}

/** Opens the hosted studio, at this design's project once it has one. */
export function browse(dir, open = openBrowser) {
  console.log(homeOf(dir))
  open(homeOf(dir))
}

/**
 * The address of the studio that runs for this design on this computer, or null. It takes the next port when one is in use.
 * The first to say so answers; a port without a server answers at once, and another app that never answers is given up after
 * three seconds, which also leaves time for a studio that has just started.
 */
export async function runningStudio(dir, port = 5173) {
  const urls = Array.from({ length: 5 }, (_, i) => `http://localhost:${Number(port) + i}`)
  const asked = urls.map(async (url) => {
    const res = await fetch(`${url}/__studio?${new URLSearchParams({ dir })}`, { signal: AbortSignal.timeout(3000) })
    if (res.status !== 204) throw new Error(`${url} shows another design, or is another app`)
    return url
  })
  return Promise.any(asked).catch(() => null)
}

const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`

/** What `specbeacon status` prints. */
export async function status(dir) {
  const id = dir && projectSettings(dir).publish
  const branch = dir && branchOf(dirname(dir))
  const s = await call('GET', id ? `/projects/${encodeURIComponent(id)}/status${branch ? `?${new URLSearchParams({ branch })}` : ''}` : '/projects').catch((e) => {
    throw e.status === 404 ? new Error(`there is no project ${id} at ${site()} that you can see. Check "publish" in design/studio.json, and that you are in its team.`) : e
  })
  const lines = [`Signed in to ${site()} as ${s.person}.`]
  if (!dir) return [...lines, 'There is no design/ folder here.'].join('\n')
  if (!id) return [...lines, `This design has no project there yet:  ${cli()} publish`].join('\n')
  lines.push(`Project ${s.project.name}, in ${s.project.team}: ${projectUrl(id)}`)
  const v = s.version
  if (!v) return [...lines, `Nothing is published${branch ? ` from ${branch}` : ''} yet:  ${cli()} publish`].join('\n')
  const here = git(dirname(dir), 'rev-parse', '--verify', 'HEAD')
  return [
    ...lines,
    `Newest version of ${v.branch}: ${[v.commit.slice(0, 7) + (v.draft ? ' (draft)' : ''), v.published_at && new Date(v.published_at).toLocaleString()].filter(Boolean).join(', ')}`,
    `  ${site()}/versions/${v.id}/`,
    `  ${v.approved} of ${count(v.screens, 'screen')} approved, ${count(v.open_comments, 'open comment')}`,
    ...(here && here !== v.commit ? [`Your last commit, ${here.slice(0, 7)}, is not published.`] : []),
  ].join('\n')
}
