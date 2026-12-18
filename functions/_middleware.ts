// Password gate for the deployed studio (Cloudflare Pages Functions). Every request, including frame links and
// their .md specs, needs HTTP Basic auth. Two secrets on the Pages project (the "deploy" project in design/studio.json):
//   STUDIO_USERS     one password per person: a JSON object {"<user name>": "<password>", ...}; the user name counts.
//                    To revoke one person: remove them, deploy again, and delete the older deployments, which keep
//                    the secrets they were deployed with (docs/USAGE.md, "Taking access back").
//   STUDIO_PASSWORD  one shared password, any user name. Leave it unset once everyone has their own.
// Set either or both: wrangler pages secret put STUDIO_USERS --project-name <project> (paste the JSON on one line).
// Agents send "Authorization: Basic base64(<user>:<password>)" to read frame specs.
interface Env {
  STUDIO_PASSWORD?: string
  STUDIO_USERS?: string
}

const deny = () =>
  new Response('Password required.', {
    status: 401,
    headers: { 'WWW-Authenticate': 'Basic realm="Design Studio", charset="UTF-8"', 'Cache-Control': 'no-store' },
  })
const unavailable = (msg: string) => new Response(msg, { status: 503, headers: { 'Cache-Control': 'no-store' } })

/** Constant-time string compare. */
function same(a: string, b: string) {
  const x = new TextEncoder().encode(a)
  const y = new TextEncoder().encode(b)
  let diff = x.length ^ y.length
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0)
  return diff === 0
}

/** STUDIO_USERS as a map of user name to password; null when it is not a JSON object of non-empty strings. */
function parseUsers(raw: string): Map<string, string> | null {
  let v: unknown
  try {
    v = JSON.parse(raw)
  } catch {
    return null
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const users = new Map<string, string>()
  for (const [name, pw] of Object.entries(v)) {
    if (!name || name.includes(':') || typeof pw !== 'string' || !pw) return null
    users.set(name, pw)
  }
  return users
}

type Ctx = { request: Request; env: Env; next: () => Promise<Response> }

export const onRequest = async ({ request, env, next }: Ctx) => {
  const shared = env.STUDIO_PASSWORD
  const users = env.STUDIO_USERS ? parseUsers(env.STUDIO_USERS) : undefined
  // fail closed: a malformed list must not fall back to the shared password alone
  if (users === null) return unavailable('STUDIO_USERS is not a JSON object of user name to password.')
  if (!shared && !users) return unavailable('Neither STUDIO_PASSWORD nor STUDIO_USERS is set for this deployment.')
  const header = request.headers.get('Authorization') ?? ''
  if (!header.startsWith('Basic ')) return deny()
  let decoded = ''
  try {
    decoded = atob(header.slice(6))
  } catch {
    return deny()
  }
  const colon = decoded.indexOf(':')
  const user = colon < 0 ? '' : decoded.slice(0, colon)
  const password = decoded.slice(colon + 1)
  const own = users?.get(user)
  const ok = (own !== undefined && same(password, own)) || (!!shared && same(password, shared))
  if (!ok) return deny()
  const res = await next()
  const out = new Response(res.body, res)
  out.headers.set('Cache-Control', 'private, no-store')
  out.headers.set('X-Robots-Tag', 'noindex')
  return out
}
