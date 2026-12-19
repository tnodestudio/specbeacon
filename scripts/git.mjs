// What the commands read from git, and the two commits they offer. Each is asked for first, holds only the files named
// in the question, and is never pushed.
import { spawnSync } from 'node:child_process'
import { yes } from './ask.mjs'

const run = (workspace, args) => spawnSync('git', args, { cwd: workspace, encoding: 'utf8' })

export function git(workspace, ...args) {
  const r = run(workspace, args)
  return r.status === 0 ? r.stdout.trimEnd() : ''
}
export const branchOf = (workspace) => git(workspace, 'symbolic-ref', '--short', '-q', 'HEAD')
export const changesIn = (workspace, ...paths) => git(workspace, 'status', '--porcelain', '--', ...paths).split('\n').filter(Boolean)

/** Lines of `git status`, the first ten. */
export const listed = (changes) => changes.slice(0, 10).map((l) => `  ${l}`).join('\n') + (changes.length > 10 ? `\n  and ${changes.length - 10} more` : '')

function must(workspace, ...args) {
  const r = run(workspace, args)
  if (r.status !== 0) throw new Error(`git ${args[0]} failed: ${(r.stderr || r.stdout || r.error?.message || '').trim()}`)
}

/** Commits these files alone: what else is staged stays staged, and is not in the commit. */
export const commitOnly = (workspace, message, paths) => must(workspace, 'commit', '-q', '-m', message, '--', ...paths)

/** In a folder without git, offers a repository whose first commit holds `made`, the files a command just made. */
export async function offerRepository(workspace, made, message, ask) {
  if (git(workspace, 'rev-parse', '--git-dir') || run(workspace, ['--version']).status !== 0) return
  if (!(await yes(ask, '\nPublishing needs git, and this folder has no repository. Create one and commit the files made just now?'))) return
  must(workspace, 'init', '-q')
  must(workspace, 'add', '--', ...made)
  try {
    commitOnly(workspace, message, made)
  } catch (e) {
    throw new Error(`the repository is there, but nothing is committed. ${e.message}\nWhen that is solved, run:  git commit -m "${message}"`)
  }
  const left = changesIn(workspace)
  console.log(`Committed on ${branchOf(workspace)}.${left.length ? ` These files were here before, and are not committed:\n${listed(left)}\nWhile a file is neither committed nor ignored, a published version is a draft, which nobody can approve.` : ''}`)
}
