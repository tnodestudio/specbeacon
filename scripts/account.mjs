// Signing in to the hosted studio (https://studio.tnodes.com) from this computer, and the calls to its API.
//   specbeacon login       OAuth with PKCE: the browser asks, then returns to a one-time server on 127.0.0.1
//   specbeacon logout      ends the sign-in at the hosted studio, and forgets its tokens here
// The tokens are kept in ~/.config/design-studio/account.json (readable by you only), one entry per site, so a token is
// sent only to the site that gave it. In CI, STUDIO_TOKEN is a project token and no sign-in is needed.
// STUDIO_SITE points these commands at another copy of the service.
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { cli, shown } from './cli-name.mjs'

const CLIENT = 'design-studio' // the name the hosted studio knows this command by
export const site = () => (process.env.STUDIO_SITE || 'https://studio.tnodes.com').replace(/\/+$/, '')
/** A file in this command's folder of the user's own. */
export const ownFile = (name) => join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'design-studio', name)
/** Writes one, for its owner only. It comes into place whole: a command running beside this one never reads half a file. */
export function writeOwn(file, data) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const next = `${file}.${process.pid}`
  writeFileSync(next, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 })
  renameSync(next, file)
}
const accountFile = () => ownFile('account.json')
const accounts = () => (existsSync(accountFile()) ? JSON.parse(readFileSync(accountFile(), 'utf8')) : {})

/** Keeps the tokens of this site; none forgets them. */
function save(account) {
  writeOwn(accountFile(), { ...accounts(), [site()]: account })
  return account
}

/** Whether a call with this status can work when it is made again: no answer (0), too many calls, or a fault of the service. */
export const passing = (status) => status === 0 || status === 429 || status >= 500

/** New tokens, or null when the hosted studio refuses. A failure that can pass is an error with its `status`. */
async function askForTokens(fields) {
  const res = await fetch(`${site()}/oauth/token`, { method: 'POST', body: new URLSearchParams({ client_id: CLIENT, ...fields }) }).catch((e) => ({ status: 0, problem: e.cause?.message ?? e.message }))
  if (passing(res.status)) throw Object.assign(new Error(`${site()} ${res.status ? `answered ${res.status}` : `is not reachable: ${res.problem}`}. Try again in a minute.`), { status: res.status })
  if (!res.ok) return null
  const t = await res.json()
  return save({ access_token: t.access_token, refresh_token: t.refresh_token, expires_at: Date.now() + t.expires_in * 1000 })
}

/** Ends a sign-in at the hosted studio; whether it answered. */
const end = async ({ refresh_token }) =>
  (await fetch(`${site()}/oauth/token`, { method: 'POST', body: new URLSearchParams({ client_id: CLIENT, token: refresh_token, token_type_hint: 'refresh_token' }) }).catch(() => null))?.ok ?? false

/** Signs this computer out of the hosted studio; says what happened. */
export async function logout() {
  const account = accounts()[site()]
  if (!account) return `You are not signed in to ${site()} on this computer.`
  save(undefined)
  if (await end(account)) return `Signed out of ${site()}.`
  return `This computer has forgotten the sign-in, but ${site()} did not answer. End it there too, under Connected apps:  ${site()}/connections`
}

let refreshing
/** The bearer token for the hosted studio: STUDIO_TOKEN, else the one `specbeacon login` keeps, renewed when it is about to end. */
export async function accessToken() {
  if (process.env.STUDIO_TOKEN) return process.env.STUDIO_TOKEN
  let account = accounts()[site()]
  if (account && account.expires_at < Date.now() + 60_000) {
    refreshing ??= askForTokens({ grant_type: 'refresh_token', refresh_token: account.refresh_token }).finally(() => (refreshing = undefined))
    account = await refreshing
  }
  if (!account) throw Object.assign(new Error(`you are not signed in. Run  ${cli()} login  first (in CI, set STUDIO_TOKEN to a project token).`), { needsLogin: true })
  return account.access_token
}

export function openBrowser(url) {
  const [cmd, ...args] = process.platform === 'darwin' ? ['open'] : process.platform === 'win32' ? ['rundll32', 'url.dll,FileProtocolHandler'] : ['xdg-open']
  spawn(cmd, [...args, url], { stdio: 'ignore', detached: true }).on('error', () => {}).unref() // the address is printed too
}

/** Signs in through the browser; `open` is called with the address to open. */
export async function login({ open = openBrowser } = {}) {
  const before = accounts()[site()]
  const verifier = randomBytes(32).toString('base64url')
  const state = randomBytes(32).toString('base64url')
  const server = createServer()
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  const back = `http://127.0.0.1:${server.address().port}/callback`
  let timer
  try {
    const answer = new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`nobody finished signing in within ten minutes. Run  ${cli()} login  again.`)), 10 * 60_000)
      server.on('request', (req, res) => {
        const url = new URL(req.url, back)
        const q = url.searchParams
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        // another page can reach this port; only the hosted studio knows the state
        if (url.pathname !== '/callback' || q.get('state') !== state || q.get('iss') !== site()) return res.writeHead(404).end('Not found')
        const code = q.get('code')
        res.end(`<!doctype html><title>specbeacon</title><p>${code ? 'specbeacon has its answer.' : 'specbeacon was not given access.'} You can close this tab.</p>`)
        if (code) resolve(code)
        else reject(new Error('access was not allowed in the browser.'))
      })
    })
    const url = `${site()}/authorize?${new URLSearchParams({
      response_type: 'code',
      client_id: CLIENT,
      redirect_uri: back,
      scope: 'publish projects',
      resource: `${site()}/api`, // the hosted studio also signs agents in, to other parts of it
      state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    })}`
    console.log(`Sign in in the browser. If it does not open, open this address on this computer:\n\n  ${url}\n`)
    open(url)
    const tokens = await askForTokens({ grant_type: 'authorization_code', code: await answer, redirect_uri: back, code_verifier: verifier })
    if (!tokens) throw new Error(`${site()} did not accept the sign-in. Run  ${cli()} login  again.`)
    if (before) await end(before) // this sign-in replaces it
    console.log(`Signed in to ${site()}.`)
  } finally {
    clearTimeout(timer)
    server.close()
    server.closeAllConnections()
  }
}

async function callOnce(method, path, body) {
  const headers = { Authorization: `Bearer ${await accessToken()}` }
  const res = await fetch(`${site()}/api${path}`, { method, body, headers }).catch((e) => ({ status: 0, problem: e.cause?.message ?? e.message }))
  if (res.status >= 200 && res.status < 300) return res.status === 204 ? null : res.json()
  const said = res.problem ?? (await res.json().catch(() => ({}))).error ?? ''
  // a sign-in that has ended (at the site, or by another sign-in) answers 401, one from before a permission existed 403;
  // a project token in STUDIO_TOKEN is not renewed by signing in
  const needsLogin = !process.env.STUDIO_TOKEN && (res.status === 401 || Boolean(res.headers?.get('www-authenticate')?.includes('insufficient_scope')))
  throw Object.assign(new Error(`${site()} ${res.status ? `answered ${res.status}` : 'is not reachable'}${said && `: ${shown(said)}`}`), { status: res.status, needsLogin })
}
/** One call to the API, repeated when the network or the service fails for a moment, also while the token is renewed. */
export async function call(method, path, body, pause = 1000) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await callOnce(method, path, body)
    } catch (e) {
      if (attempt === 4 || !passing(e.status)) throw e
      await new Promise((resolve) => setTimeout(resolve, pause * 2 ** (attempt - 1)))
    }
  }
}
