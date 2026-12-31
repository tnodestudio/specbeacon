// One line in the terminal when a newer version is on npm, after `dev` has its address (vite.config.ts) and after
// `publish` (bin/design-studio.mjs). At most once a day it asks the npm registry for the package's newest version; the
// request holds the package's name and nothing else. The answer is kept in newest.json beside the sign-in (account.mjs).
// Whatever goes wrong, no network included, is silence until the next day. STUDIO_NO_UPDATE_CHECK turns it off, and so
// does NO_UPDATE_NOTIFIER, which other tools read too.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ownFile, writeOwn } from './account.mjs'
import { inTerminal } from './ask.mjs'
import { cli } from './cli-name.mjs'
import { ROOT } from './project.mjs'

const DAY = 24 * 60 * 60 * 1000

/** Whether version `a` is newer than `b`, both x.y.z. */
export const newer = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number))
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0)
  return false
}

const kept = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) ?? {}
  } catch {
    return {} // not asked yet, or a damaged file
  }
}

/** The line to print, or '' when there is nothing to say. It takes no longer than `limit` ms, and never throws. */
export async function newVersion({ registry = 'https://registry.npmjs.org', limit = 2000, now = Date.now(), terminal = inTerminal() } = {}) {
  const { CI, STUDIO_NO_UPDATE_CHECK, NO_UPDATE_NOTIFIER } = process.env
  if (!terminal || CI || STUDIO_NO_UPDATE_CHECK || NO_UPDATE_NOTIFIER) return ''
  try {
    const { name, version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
    const file = ownFile('newest.json')
    let { asked, latest } = kept(file)
    if (!(Math.abs(now - asked) < DAY)) {
      writeOwn(file, { asked: now, latest }) // before the question, so that one without an answer counts, and a folder that keeps nothing asks nothing
      const res = await fetch(`${registry}/-/package/${name.replace('/', '%2f')}/dist-tags`, { signal: AbortSignal.timeout(limit) })
      latest = (await res.json()).latest
      writeOwn(file, { asked: now, latest })
    }
    return /^\d+\.\d+\.\d+$/.test(latest) && newer(latest, version) ? `specbeacon ${latest} is out, you have ${version}. Run  ${cli()} update` : ''
  } catch {
    return ''
  }
}
