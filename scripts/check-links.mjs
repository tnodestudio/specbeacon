// Links to the studio in the workspace's documents (PRDs, specs): does what each one opens still exist in the design?
// Part of `specbeacon check`. A link counts when it is on the deployed site ("deploy" in studio.json, or the address
// of the last deploy) or on a local studio; links to other sites are left alone. So are links to a version at the hosted
// studio (/versions/<id>/): a version never changes, so it still has what this design has since removed or renamed.
//   /f/<file>/<frame>   /s/<file>[/<page>[/<section>]]   #play/<prototype>   #prototype[/<flow>]   /concept/<id>[/<page>]
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { deployStateFile, projectSettings } from './project.mjs'
import { inSection } from './sections.mjs'

/** Links in a markdown text with their line; a link with a <placeholder> in it is an example, not a link. */
export function linksIn(md) {
  return md.split('\n').flatMap((text, i) =>
    [...text.matchAll(/https?:\/\/[^\s<>()"'`|\]]+/g)]
      .filter((m) => text[m.index + m[0].length] !== '<')
      .map((m) => ({ url: m[0].replace(/[.,;:!?*]+$/, ''), line: i + 1 })),
  )
}

/** Hosts of the deployed studio. */
export function studioHosts(dir) {
  const hosts = [`${projectSettings(dir).deploy}.pages.dev`]
  try {
    hosts.push(new URL(JSON.parse(readFileSync(deployStateFile(), 'utf8')).url).host)
  } catch {} // never deployed from this machine
  return hosts
}

const some = (ids) => (ids.length ? ` (there is ${ids.slice(0, 8).join(', ')}${ids.length > 8 ? ', …' : ''})` : '')
const label = (page) => page?.split(' / ').pop() ?? ''

/**
 * Why a studio link opens nothing, or null when it works (or is not a studio link). `design`: { files, frames, flows,
 * entries, concepts } as scripts/load-frames.mjs reads them.
 */
export function linkProblem(url, design, hosts) {
  let u
  try {
    u = new URL(url)
  } catch {
    return null
  }
  const [, kind, file, rest = ''] = u.pathname.replace(/\/$/, '').replace(/\.md$/, '').match(/^\/([fs])\/([^/]+)(?:\/(.+))?$/) ?? []
  const hash = u.hash.match(/^#(play|prototype)(?:\/(.+))?$/)
  const fileId = file && decodeURIComponent(file)
  const known = design.files.some((f) => f.id === fileId)
  const deployed = hosts.some((h) => u.host === h || u.host.endsWith(`.${h}`))
  // another app can run on localhost: there only links that name something of this design count
  if (!deployed && !(/^(localhost|127\.0\.0\.1)$/.test(u.hostname) && (known || hash))) return null

  if (hash?.[1] === 'play') {
    const id = decodeURIComponent(hash[2] ?? '')
    return design.entries.some((e) => e.id === id) ? null : `no interactive prototype "${id}"${some(design.entries.map((e) => e.id))}`
  }
  if (hash?.[2]) {
    const id = decodeURIComponent(hash[2])
    return design.flows.some((f) => f.id === id && design.files.some((x) => x.id === f.file)) ? null : `no flow "${id}"${some(design.flows.map((f) => f.id))}`
  }
  const concept = u.pathname.match(/^\/concept\/([^/]+)/)
  if (concept) return design.concepts.some((c) => c.id === decodeURIComponent(concept[1])) ? null : `no concept "${decodeURIComponent(concept[1])}"${some(design.concepts.map((c) => c.id))}`
  if (!kind) return null
  if (!known) return `no studio file "${fileId}"${some(design.files.map((f) => f.id))}`
  const inFile = design.frames.filter((f) => f.file === fileId)
  if (kind === 'f') {
    const id = decodeURIComponent(rest)
    if (inFile.some((f) => f.id === id)) return null
    const other = design.frames.find((f) => f.id === id)
    return other ? `frame "${id}" is in file "${other.file}", not "${fileId}"` : `no frame "${id}" in file "${fileId}"`
  }
  const frames = inFile.filter((f) => inSection(f, rest))
  if (rest && !frames.length) return `no page or section "${rest}" in file "${fileId}"`
  if (!hash) return null
  // the Prototype tab of the page the link opens: its flows (as App.tsx lists them) and interactive prototypes
  const page = (rest ? frames[0] : inFile[0])?.page
  const pages = [...new Set(inFile.map((f) => f.page))]
  const pageOfFlow = (f) => pages.find((p) => label(p) === f.group) ?? inFile.find((x) => x.id === f.steps[0]?.screen)?.page
  const has = design.flows.some((f) => f.file === fileId && pageOfFlow(f) === page) || design.entries.some((e) => e.pages?.[fileId]?.includes(label(page)))
  return has ? null : `the Prototype tab of "${label(page)}" is empty: no flow and no interactive prototype is listed on that page`
}

const documents = (d) =>
  readdirSync(d, { withFileTypes: true }).flatMap((e) => {
    if (e.name.startsWith('.') || e.name === 'node_modules' || e.name === 'generated') return []
    return e.isDirectory() ? documents(join(d, e.name)) : e.name.endsWith('.md') ? [join(d, e.name)] : []
  })

/** Every studio link in the workspace's markdown files: { links, documents, problems: [{ file, line, url, why }] }. */
export function checkLinks(workspace, designDir, design, match = () => true) {
  const hosts = studioHosts(designDir)
  const problems = []
  const seen = new Set()
  let links = 0
  for (const path of existsSync(workspace) ? documents(workspace) : []) {
    const file = relative(workspace, path)
    for (const { url, line } of linksIn(readFileSync(path, 'utf8'))) {
      const { host } = URL.canParse(url) ? new URL(url) : {}
      if (!host || !(hosts.some((h) => host === h || host.endsWith(`.${h}`)) || /^(localhost|127\.0\.0\.1)(:|$)/.test(host)) || !match(`${file} ${url}`)) continue
      links++
      seen.add(file)
      const why = linkProblem(url, design, hosts)
      if (why) problems.push({ file, line, url, why })
    }
  }
  return { links, documents: seen.size, problems }
}
