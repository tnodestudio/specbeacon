// `design-studio deploy`: publishes the built studio to Cloudflare Pages, behind the password gate
// (functions/_middleware.ts). Only runs when you run it; uses your own Cloudflare login (wrangler).
//
//   node scripts/deploy.mjs preflight [--project <name>]   before the build: login, Pages project, password secret
//   node scripts/deploy.mjs upload    [--project <name>]   after the build: upload, then print the site's address
//
// Login: `npx wrangler login` (browser), or CLOUDFLARE_API_TOKEN (+ CLOUDFLARE_ACCOUNT_ID) where there is no browser.
// The Pages project is "deploy" in the project's studio.json (--project overrides). The password is asked for in a
// terminal (or read from STUDIO_PASSWORD) and stored only as the project's STUDIO_PASSWORD secret on Cloudflare. A project
// with a STUDIO_USERS secret (one password per person, see functions/_middleware.ts) needs no shared password.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { ROOT, deployStateFile, deployTarget, outDir } from './project.mjs'

const [step, ...args] = process.argv.slice(2)
const i = args.indexOf('--project')
const project = (i > -1 && args[i + 1]) || deployTarget()
const dist = outDir()
const stateFile = deployStateFile() // the site's address, printed after the upload
const tty = process.stdin.isTTY && process.stdout.isTTY
const ci = !tty || !!process.env.CI

const fail = (msg) => {
  console.error(`\ndesign-studio deploy: ${msg}\n`)
  process.exit(1)
}
// wrangler, from the studio install (so it uploads the install's functions/: the password gate; that folder also keeps
// wrangler, when an AI agent runs it, from turning a new Pages project into a public Workers deploy). The exact version is
// pinned so a deploy runs the wrangler this release was tested with, not whatever 4.x npm serves that day; raise it
// (npm view wrangler version) in a release that checks a deploy.
const WRANGLER = 'wrangler@4.174.0'
const wrangler = (cmdArgs, opts = {}) =>
  spawnSync('npx', ['--yes', WRANGLER, ...cmdArgs], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ...(opts.env ?? {}) }, input: opts.input, stdio: opts.inherit ? 'inherit' : ['pipe', 'pipe', 'pipe'] })
const out = (r) => `${r.stdout ?? ''}\n${r.stderr ?? ''}`.replace(/\x1b\[[0-9;]*m/g, '')

const ask = (q) =>
  new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    rl.question(q, (a) => {
      rl.close()
      resolve(a.trim())
    })
    rl.on('SIGINT', () => {
      rl.close()
      fail('cancelled. Nothing was deployed.')
    })
  })
/** Hidden input (the password is not echoed). Handles typed and pasted input. */
const askHidden = (q) =>
  new Promise((resolve) => {
    const stdin = process.stdin
    stdin.setRawMode(true) // before the prompt: no echo from the first key
    stdin.resume()
    stdin.setEncoding('utf8')
    process.stdout.write(q)
    let value = ''
    const done = () => {
      stdin.setRawMode(false)
      stdin.pause()
      stdin.off('data', onData)
      process.stdout.write('\n')
    }
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n' || ch === '\u0004') {
          done()
          return resolve(value)
        }
        if (ch === '\u0003') {
          done()
          fail('cancelled. Nothing was deployed.')
        }
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1)
        else if (ch >= ' ') value += ch
      }
    }
    stdin.on('data', onData)
  })

/** The project's row in `wrangler pages project list`: exists, and its *.pages.dev address. */
function findProject() {
  const r = wrangler(['pages', 'project', 'list'])
  if (r.status !== 0) fail(`could not list your Cloudflare Pages projects:\n${out(r).trim().split('\n').slice(-6).join('\n')}`)
  const row = out(r)
    .split('\n')
    .find((l) => l.split('│').map((c) => c.trim())[1] === project)
  if (!row) return null
  return { domain: row.match(/([a-z0-9-]+\.pages\.dev)/)?.[1] ?? `${project}.pages.dev` }
}

async function preflight() {
  // 1. logged in to Cloudflare?
  const who = out(wrangler(['whoami']))
  if (/not authenticated/i.test(who) || !/logged in/i.test(who)) {
    if (ci)
      fail(
        `not logged in to Cloudflare, and there is no browser to log in with.\n` +
          `Set CLOUDFLARE_API_TOKEN (a token with "Cloudflare Pages: Edit"; https://dash.cloudflare.com/profile/api-tokens) and CLOUDFLARE_ACCOUNT_ID, then run design-studio deploy again.`,
      )
    console.log('You are not logged in to Cloudflare. Opening the Cloudflare login in your browser...')
    if (wrangler(['login'], { inherit: true }).status !== 0 || !/logged in/i.test(out(wrangler(['whoami'])))) fail('Cloudflare login did not finish. Nothing was deployed.')
  }
  const account = who.match(/associated with the email (\S+?)\.?\s/)?.[1]
  console.log(`Cloudflare: logged in${account ? ` as ${account}` : ''}. Pages project: ${project}`)

  // 2. the Pages project
  let found = findProject()
  if (!found) {
    if (ci) fail(`the Cloudflare Pages project "${project}" does not exist. Create it once:  npx wrangler pages project create ${project} --production-branch main  (or set "deploy" in design/studio.json / pass --project).`)
    const yes = (await ask(`The Pages project "${project}" does not exist in this Cloudflare account. Create it? [y/N] `)).toLowerCase()
    if (yes !== 'y' && yes !== 'yes') fail(`not created. Set "deploy" in design/studio.json (or pass --project <name>) to use another project. Nothing was deployed.`)
    const r = wrangler(['pages', 'project', 'create', project, '--production-branch', 'main'])
    if (r.status !== 0) fail(`could not create "${project}":\n${out(r).trim().split('\n').slice(-6).join('\n')}`)
    found = findProject() ?? { domain: `${project}.pages.dev` }
    console.log(`Created the Pages project "${project}" (${found.domain}).`)
  }

  // 3. a password secret: STUDIO_PASSWORD or STUDIO_USERS (without either the gate answers every request with 503)
  const secrets = wrangler(['pages', 'secret', 'list', '--project-name', project])
  if (secrets.status !== 0) fail(`could not read the secrets of "${project}":\n${out(secrets).trim().split('\n').slice(-6).join('\n')}`)
  if (!/\bSTUDIO_(PASSWORD|USERS)\b/.test(out(secrets))) {
    let pw = process.env.STUDIO_PASSWORD
    if (!pw) {
      if (ci) fail(`"${project}" has no password yet. Set one (it is stored only on Cloudflare):  npx wrangler pages secret put STUDIO_PASSWORD --project-name ${project}  or run design-studio deploy in a terminal, or with STUDIO_PASSWORD set.`)
      console.log(`"${project}" has no password yet. Everyone who opens the site (people and developers' agents) needs it; share it with them, not in the repo.`)
      pw = await askHidden('Password for the site: ')
      if (pw.length < 8) fail('use at least 8 characters. Nothing was deployed.')
      if ((await askHidden('Again: ')) !== pw) fail('the passwords do not match. Nothing was deployed.')
    }
    const r = wrangler(['pages', 'secret', 'put', 'STUDIO_PASSWORD', '--project-name', project], { input: pw + '\n' })
    if (r.status !== 0) fail(`could not set the password:\n${out(r).trim().split('\n').slice(-6).join('\n')}`)
    console.log('Password set (stored as the STUDIO_PASSWORD secret on Cloudflare).')
  }

  mkdirSync(dirname(stateFile), { recursive: true })
  writeFileSync(stateFile, JSON.stringify({ project, url: `https://${found.domain}` }, null, 2) + '\n')
}

function upload() {
  if (!existsSync(dist)) fail(`nothing to deploy: ${dist} does not exist (run design-studio build first).`)
  const state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : {}
  console.log(`Uploading ${dist} to Cloudflare Pages project "${project}"...`)
  const r = wrangler(['pages', 'deploy', dist, '--project-name', project, '--branch', 'main', '--commit-dirty=true'], { inherit: true })
  if (r.status !== 0) fail('the upload failed (see above). The site was not changed.')
  const url = state.project === project ? state.url : `https://${project}.pages.dev`
  console.log(`\nDeployed: ${url}\nOpen it with the site's password (any user name; your own user name when the site has STUDIO_USERS). Developers' agents: design-studio mcp --url ${url} with STUDIO_PASSWORD (and STUDIO_USER).`)
}

if (step === 'preflight') await preflight()
else if (step === 'upload') upload()
else fail('usage: node scripts/deploy.mjs preflight|upload [--project <name>]')
