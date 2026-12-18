// Specs for BA and design (MCP local mode): where a frame's spec lives, what a complete spec has, and section edits.
//
// A screen's spec is <Screen>.md beside its component (design/screens/.../<Screen>.tsx); each frame of the screen also
// has short `notes` in its frames.tsx entry. What a complete spec needs comes from design/studio.json:
//   "spec": { "required": ["API|Server|Endpoints", "Acceptance criteria"], "recommended": ["Layout", "Behaviour|States"] }
// ("a|b": a section whose title contains any of the words counts; "API" matches "API (expected)").
// plus one implementation note per target ("targets"): a "## Implementation" section with "**React / Next.js:**",
// "**React Native:**", "**Flutter:**", "**SwiftUI:**" paragraphs, or headings that name the platform ("## Flutter mapping").
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, isAbsolute, join, relative, resolve } from 'node:path'
import { createSpecs } from './frame-spec.mjs'
import { ROOT, projectDir, projectSettings, workspaceRoot } from './project.mjs'
import { frameList, invalidateFrames, targetsOf } from './spec-index.mjs'

export const DEFAULT_SPEC = { required: ['API|Server|Endpoints', 'Acceptance criteria'], recommended: ['Layout', 'Behaviour|Behavior|States'] }
const TARGET_LABEL = { react: 'React / Next.js', nextjs: 'React / Next.js', hono: 'Hono', 'react-native': 'React Native', flutter: 'Flutter', swift: 'SwiftUI', email: 'Email' }
const TARGET_TEST = {
  react: /\breact\b(?!\s*native)|next\.?js|\bweb\b/i,
  nextjs: /\breact\b(?!\s*native)|next\.?js|\bweb\b/i,
  'react-native': /react\s*native/i,
  hono: /\bhono\b/i,
  flutter: /flutter/i,
  swift: /\bswift(ui)?\b/i,
  email: /e-?mail|mjml|html email/i,
}

/** The spec rules of the project: required and recommended sections, and the targets' implementation labels. */
export function specRules(dir, fileTargets) {
  const settings = projectSettings(dir)
  let cfg = {}
  try {
    cfg = JSON.parse(readFileSync(join(dir, 'studio.json'), 'utf8')).spec ?? {}
  } catch {}
  // the targets of the files whose frames use the spec, else the project's
  const targets = [...new Set(fileTargets?.length ? fileTargets : settings.targets)]
  return {
    required: cfg.required ?? DEFAULT_SPEC.required,
    recommended: cfg.recommended ?? DEFAULT_SPEC.recommended,
    implementations: [...new Map(targets.map((t) => [TARGET_LABEL[t], t])).entries()].map(([label, t]) => ({ label, test: TARGET_TEST[t] })),
  }
}

/** Headings of a markdown file with their level, text, and the body under them (to the next heading at that level or above). */
export function sections(md) {
  const lines = md.split('\n')
  const heads = []
  let fence = false
  lines.forEach((l, i) => {
    if (/^\s*```/.test(l)) fence = !fence
    const m = !fence && l.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/)
    if (m) heads.push({ level: m[1].length, title: m[2], line: i })
  })
  return heads.map((h, k) => {
    const end = heads.slice(k + 1).find((x) => x.level <= h.level)?.line ?? lines.length
    return { ...h, end, body: lines.slice(h.line + 1, end).join('\n').trim() }
  })
}

const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
/** A level-2 section for a rule: its title starts with, or has as a word, one of the rule's alternatives. */
const findSection = (secs, rule) => {
  const alts = rule.split('|').map(norm).filter(Boolean)
  return secs.find((s) => s.level === 2 && alts.some((a) => norm(s.title).startsWith(a) || ` ${norm(s.title)} `.includes(` ${a} `)))
}
/** "API|Server|Endpoints" -> "API" (how a rule is shown). */
export const ruleName = (rule) => rule.split('|')[0]

/** What a spec file has and lacks against the rules. */
export function checkSpecText(md, rules) {
  const secs = sections(md)
  const missing = rules.required.filter((r) => !findSection(secs, r)).map(ruleName)
  const empty = rules.required.concat(rules.recommended).filter((r) => {
    const s = findSection(secs, r)
    if (!s) return false
    const own = secs.filter((x) => x.line > s.line && x.line < s.end && x.level > s.level)
    return !s.body.replace(/^#+.*$/gm, '').trim() && !own.length
  }).map(ruleName)
  const missingRecommended = rules.recommended.filter((r) => !findSection(secs, r)).map(ruleName)
  // implementation notes: any heading naming the platform, or a bold label at the start of a line ("**Flutter:**")
  const labels = [...secs.map((s) => s.title), ...[...md.matchAll(/^\s*(?:[-*]\s*)?\*\*([^*]+)\*\*/gm)].map((m) => m[1])]
  const missingImplementations = rules.implementations.filter((i) => !labels.some((l) => i.test.test(l))).map((i) => i.label)
  return { sections: secs.filter((s) => s.level === 2).map((s) => s.title), missing, empty, missingRecommended, missingImplementations }
}

const walk = (d) => (existsSync(d) ? readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)])) : [])
/** Files under screens/ that export each component name (the first one wins). */
export function componentFiles(dir) {
  const map = new Map()
  for (const f of walk(join(dir, 'screens')).filter((f) => f.endsWith('.tsx'))) {
    for (const m of readFileSync(f, 'utf8').matchAll(/export (?:default )?(?:function|const|class) ([A-Z]\w*)/g)) if (!map.has(m[1])) map.set(m[1], f)
  }
  return map
}

/** Spec files under screens/ by their text (trimmed). */
export function specTexts(dir) {
  return new Map(walk(join(dir, 'screens')).filter((f) => f.endsWith('.md')).map((f) => [readFileSync(f, 'utf8').trim(), f]))
}

/**
 * The spec file of a frame: { frameFile, componentFile, specFile, exists } (paths absolute), or null. From the source
 * scan first; else from the component the frame renders (`component`, from scripts/load-frames.mjs).
 */
export function specTargetFor(project, fileId, frameId, specs = createSpecs(ROOT, project), component, files, notes, mdByText) {
  const s = specs.spec(fileId, frameId, '')
  const dir = projectDir(project)
  // frames whose notes are a spec file (notes imported with `import notes from './X.md?raw'`)
  const byNotes = notes && (mdByText ?? specTexts(dir)).get(notes.trim())
  if (byNotes) return { frameFile: s?.frameFile ?? null, componentFile: existsSync(byNotes.replace(/\.md$/, '.tsx')) ? byNotes.replace(/\.md$/, '.tsx') : null, specFile: byNotes, exists: true }
  if (s?.specFile) return { frameFile: s.frameFile, componentFile: s.componentFile, specFile: s.specFile, exists: existsSync(s.specFile) }
  // the innermost component with a spec beside it (a dialog over a screen, the screen inside a layout), else the outermost
  const map = files ?? componentFiles(dir)
  const candidates = (Array.isArray(component) ? component : component ? [component] : []).map((n) => map.get(n)).filter(Boolean)
  const cf = [...candidates].reverse().find((f) => existsSync(f.replace(/\.tsx$/, '.md'))) ?? candidates[0]
  if (cf) {
    const spec = cf.replace(/\.tsx$/, '.md')
    return { frameFile: s?.frameFile ?? null, componentFile: cf, specFile: spec, exists: existsSync(spec) }
  }
  return s ? { frameFile: s.frameFile, componentFile: null, specFile: null, exists: false } : null
}

/** A path the user or agent gave, made absolute and kept inside design/ and ending in .md (else throws). */
export function safeSpecPath(dir, p) {
  const abs = isAbsolute(p) ? resolve(p) : resolve(dir, p.replace(/^design\//, ''))
  if (!abs.startsWith(resolve(dir) + '/')) throw new Error(`${p} is outside the design folder.`)
  if (!abs.endsWith('.md')) throw new Error(`${p} is not a markdown file (.md).`)
  if (abs.includes(`${'/'}generated${'/'}`)) throw new Error(`${p} is in generated/, which is rebuilt from tokens.json.`)
  return abs
}

/**
 * Replaces (or adds) one section of a spec file; creates the file when it does not exist. `content` is the body
 * (without the heading). mode: 'replace' (default) or 'append' (adds to the end of the section's own text).
 */
export function updateSpecFile(file, { section, content, mode = 'replace', level = 2, title }) {
  const name = section.trim().replace(/^#+\s*/, '')
  let body = content.replace(/\r\n/g, '\n').trim()
  // the agent may repeat the heading: drop it
  const first = body.split('\n')[0]
  if (/^#{1,6}\s/.test(first) && norm(first.replace(/^#+/, '')) === norm(name)) body = body.split('\n').slice(1).join('\n').trim()
  const created = !existsSync(file)
  let md = created ? `# ${title ?? basename(file, '.md')}\n` : readFileSync(file, 'utf8')
  const lines = md.split('\n')
  const hit = sections(md).find((s) => s.level === level && norm(s.title) === norm(name))
  const heading = `${'#'.repeat(level)} ${name}`
  if (hit) {
    // keep sub-sections that are not part of the replaced text when appending; replace drops the whole range
    const before = lines.slice(0, hit.line + 1)
    const after = lines.slice(hit.end)
    const old = lines.slice(hit.line + 1, hit.end).join('\n').trim()
    const next = mode === 'append' && old ? `${old}\n\n${body}` : body
    md = [...before, '', next, '', ...after].join('\n')
  } else {
    md = `${md.trimEnd()}\n\n${heading}\n\n${body}\n`
  }
  md = md.replace(/\n{3,}/g, '\n\n').trimEnd() + '\n'
  writeFileSync(file, md)
  return { created, replaced: !!hit, file }
}

/**
 * The whole project: specs missing required sections or implementations, screens without a spec, frames without
 * notes, and frames whose spec file cannot be found. Files of kind "master" and the Concepts file are skipped.
 */
export async function checkProjectSpecs(project) {
  const dir = projectDir(project)
  const rules = specRules(dir)
  const specs = createSpecs(ROOT, project)
  invalidateFrames()
  const { frames, notes, components, files } = await frameList(project, '', specs)
  const compFiles = componentFiles(dir)
  const mdByText = specTexts(dir)
  const skip = new Set((files ?? []).filter((f) => f.kind === 'master').map((f) => f.id).concat('concepts', 'master'))
  const bySpec = new Map()
  const noNotes = []
  const unknown = []
  for (const f of frames) {
    // master galleries, concepts and screens imported from Figma (files/) are not specced per screen
    if (skip.has(f.file) || /(^|\/)files\//.test(f.source ?? '')) continue
    if (!notes[f.id]) noNotes.push(f)
    const t = specTargetFor(project, f.file, f.id, specs, components[f.id], compFiles, notes[f.id], mdByText)
    if (!t?.specFile) {
      unknown.push(f)
      continue
    }
    const e = bySpec.get(t.specFile) ?? { specFile: t.specFile, exists: t.exists, frames: [] }
    e.frames.push(f)
    bySpec.set(t.specFile, e)
  }
  const rel = (p) => relative(workspaceRoot(), p)
  const specsOut = [...bySpec.values()].map((e) => {
    const targets = [...new Set(e.frames.flatMap((f) => targetsOf(project, files, f.file)))]
    return {
      spec: rel(e.specFile),
      exists: e.exists,
      frames: e.frames.map((f) => f.id),
      targets,
      ...(e.exists ? checkSpecText(readFileSync(e.specFile, 'utf8'), specRules(dir, targets)) : {}),
    }
  })
  return {
    rules: { required: rules.required.map(ruleName), recommended: rules.recommended.map(ruleName), implementations: rules.implementations.map((i) => i.label), projectTargets: projectSettings(dir).targets, fileTargets: Object.fromEntries((files ?? []).map((f) => [f.id, targetsOf(project, files, f.id)])) },
    specs: specsOut,
    withoutSpec: specsOut.filter((s) => !s.exists).map((s) => s.spec),
    incomplete: specsOut.filter((s) => s.exists && (s.missing.length || s.empty.length || s.missingImplementations.length)),
    framesWithoutNotes: noNotes.map((f) => ({ id: f.id, file: f.file, title: f.title })),
    framesWithoutSpecFile: unknown.map((f) => ({ id: f.id, file: f.file, title: f.title, source: f.source })),
  }
}

