// Canvas sections: the labelled boxes around the frames of a page (and of a Figma section inside it). A section's key
// is its path of names ("App Init / Launch animation (iOS)"); its link is /s/<fileId>/<slug>/<slug>.
// Keep in sync with scripts/sections.mjs (the dev server, the build and the MCP server use the same rules).
import type { FrameDef } from '../types'
import { groupInPage } from './pages'

/** The inner section a frame sits in ("Page" or "Page / Section"), or null when it has no page. */
export const sectionKey = (f: FrameDef) => (f.page ? (f.section ? `${f.page} / ${f.section}` : f.page) : null)

/** "Launch animation (iOS)" -> "launch-animation-ios"; names without letters or digits are kept, URL-encoded. */
export function slug(name: string) {
  const s = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return s || encodeURIComponent(name.trim())
}

/** "App Init / Launch animation (iOS)" -> "app-init/launch-animation-ios" */
export const sectionPath = (key: string) => key.split(' / ').map(slug).join('/')

/** The sidebar group a frame sits in ("Page / Group / Sub-group"): its section, else its group; null without one. */
export function groupKey(f: FrameDef) {
  if (!f.page) return null
  const g = groupInPage(f)
  return g ? `${f.page} / ${g}` : f.page
}

/** Does a frame sit in the section or sidebar group with this path (itself or one inside it)? '' is the whole file. */
export function inSection(f: FrameDef, path: string) {
  if (!path) return true
  return [sectionKey(f), groupKey(f)].some((key) => {
    if (!key) return false
    const p = sectionPath(key)
    return p === path || p.startsWith(`${path}/`)
  })
}

/**
 * A spec's studio links made absolute on `origin`. Built specs carry relative links (/f/..., /s/...), which a spec
 * copied or read away from the site cannot open. Only the lines specs put links on change: the link lines above the
 * first `##` heading, and in a section's spec its lists of pages, sections and frames, each at the end of its line.
 * Code blocks, notes and links that already have a host stay as they are.
 */
export function absoluteLinks(md: string, origin: string) {
  if (!origin) return md
  const lines = md.split('\n')
  const section = /^(Section|Studio file) `/.test(lines.find((l, i) => i > 0 && l.trim()) ?? '')
  let part = ''
  return lines
    .map((line) => {
      const h = line.match(/^## (.*)/)
      if (h) part = h[1].trim()
      else if (!part)
        return line
          .replace(/^(- (?:Studio|Section|File) link: )\/([fs])\//, `$1${origin}/$2/`)
          .replace(/^(- Page: .*\(section link: )\/s\/(\S*\))$/, `$1${origin}/s/$2`)
      else if (section && (part === 'Pages' || part === 'Sections inside')) return line.replace(/^(- .*: )\/s\/(\S*)$/, `$1${origin}/s/$2`)
      else if (section && part === 'Frames')
        return line.replace(/^(- \*\*.*`: )\/f\/(\S*) \(spec: \/f\/(\S*\))$/, `$1${origin}/f/$2 (spec: ${origin}/f/$3`)
      return line
    })
    .join('\n')
}
