// Section links (/s/<fileId>/<slug>/...): the canvas's labelled sections, for people and agents. Same rules as
// src/studio/sections.ts (keep them in sync). The markdown lists the section's frames with their links and notes.

export const sectionKey = (f) => (f.page ? (f.section ? `${f.page} / ${f.section}` : f.page) : null)

export function slug(name) {
  const s = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return s || encodeURIComponent(name.trim())
}

export const sectionPath = (key) => key.split(' / ').map(slug).join('/')

/** Same as groupInPage in src/studio/pages.ts: the group relative to the page ('' when it is the page itself). */
function groupInPage(f) {
  if (f.section) return f.section
  const page = f.page ?? 'Frames'
  const g = f.group ?? ''
  const last = page.split(' / ').pop()
  if (g === page || g === last) return ''
  if (g.startsWith(`${page} / `)) return g.slice(page.length + 3)
  return g
}

/** The sidebar group of a frame ("Page / Group / Sub-group"), null without a page. */
export function groupKey(f) {
  if (!f.page) return null
  const g = groupInPage(f)
  return g ? `${f.page} / ${g}` : f.page
}

/** In the section or sidebar group with this path (itself or one inside it)? '' is the whole file. */
export function inSection(f, path) {
  if (!path) return true
  return [sectionKey(f), groupKey(f)].some((key) => {
    if (!key) return false
    const p = sectionPath(key)
    return p === path || p.startsWith(`${path}/`)
  })
}

/** Every section of a file (outer and inner), from frames with { file, page, section }. */
export function sectionsOf(frames, fileId) {
  const out = new Map()
  for (const f of frames) {
    if (f.file !== fileId) continue
    for (const key of new Set([sectionKey(f), groupKey(f)])) {
      if (!key) continue
      const parts = key.split(' / ')
      for (let i = 1; i <= parts.length; i++) {
        const k = parts.slice(0, i).join(' / ')
        const path = sectionPath(k)
        if (![...out.values()].some((s) => s.path === path)) out.set(k, { key: k, path })
      }
    }
  }
  return [...out.values()]
}

/**
 * What a reader takes from a frame's notes: the first line that is not empty and no heading, trimmed, at most 240
 * characters. Giving it its own result gives the same result (the index is written with it and read with it).
 */
export const firstLine = (notes) => {
  const line = notes.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('#'))
  return line?.slice(0, 240).trimEnd() ?? ''
}

/**
 * Markdown for a section: its name, link, the sections inside it and its frames (title, id, link to the frame and to
 * its spec). `index` is the spec index (frames with file, page, section, title, link, notes). Null when no frame matches.
 */
export function sectionMarkdown(index, fileId, path, origin = '') {
  const frames = index.frames.filter((f) => f.file === fileId && inSection(f, path))
  if (!frames.length) return null
  const file = index.files?.find((f) => f.id === fileId)
  const fileName = file ? `${file.parent ? `${file.parent} / ` : ''}${file.name}` : fileId
  const key = path ? (sectionsOf(index.frames, fileId).find((s) => s.path === path)?.key ?? path) : ''
  const abs = (l) => (l.startsWith('http') ? l : `${origin}${l}`)
  const depth = path ? path.split('/').length : 0
  const children = sectionsOf(frames, fileId).filter((s) => (!path || s.path.startsWith(`${path}/`)) && s.path.split('/').length === depth + 1)
  const count = `${frames.length} frame${frames.length === 1 ? '' : 's'}`
  const lines = path
    ? [`# ${key.split(' / ').pop()}`, '', `Section \`${key}\` in studio file \`${fileId}\` (${fileName}): ${count}.`, `- Section link: ${origin}/s/${fileId}/${path}`, '']
    : [`# ${fileName}`, '', `Studio file \`${fileId}\`: ${count}.`, `- File link: ${origin}/s/${fileId}`, '']
  if (children.length) lines.push(path ? '## Sections inside' : '## Pages', '', ...children.map((c) => `- ${c.key.split(' / ').pop()}: ${origin}/s/${fileId}/${c.path}`), '')
  lines.push('## Frames', '', 'Each frame\u2019s full spec (states, fields, API, acceptance criteria, components, tokens) is at its link + `.md`.', '')
  for (const f of frames) {
    const own = [groupKey(f), sectionKey(f)].find((k) => k && (!key || k === key || k.startsWith(`${key} / `)))
    const where = !own || own === key ? '' : ` (${own.split(' / ').slice(key ? key.split(' / ').length : 0).join(' / ')})`
    lines.push(`- **${f.title}**${where} \`${f.id}\`: ${abs(f.link)} (spec: ${abs(f.link)}.md)`)
    // an index written by a build has '' for notes that are all headings
    if (f.notes != null) lines.push(`  ${firstLine(f.notes)}`)
  }
  return lines.join('\n') + '\n'
}

/**
 * A spec's studio links made absolute on `origin`. Built specs carry relative links (/f/..., /s/...), which a spec
 * copied or read away from the site cannot open. Only the lines specs put links on change: the link lines above the
 * first `##` heading, and in a section's spec its lists of pages, sections and frames, each at the end of its line.
 * Code blocks, notes and links that already have a host stay as they are.
 */
export function absoluteLinks(md, origin) {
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
