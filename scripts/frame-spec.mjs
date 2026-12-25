// Frame links: /f/<fileId>/<frameId> opens the studio on a frame; the same page carries a plain-text spec of the
// frame (source code, master components and their props, tokens with values, notes, Figma link, prototype
// behaviour) so an AI agent can read it from the link alone. /f/<fileId>/<frameId>.md is the spec by itself.
// Used by the Vite plugin in vite.config.ts (dev middleware + one page per frame at build time).
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { projectDir, projectSettings, workspaceRoot } from './project.mjs'

const walk = (dir) => (existsSync(dir) ? readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)])) : [])
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Source of the top-level `function name(` ... `}` block. */
function fnSource(src, name) {
  const m = src.match(new RegExp(`^(export )?function ${esc(name)}\\(`, 'm'))
  if (!m) return null
  const start = m.index
  const end = src.indexOf('\n}\n', start)
  return src.slice(start, end < 0 ? undefined : end + 2)
}

/** The object literal around `id: "<frameId>"` (FrameDef or a live screen definition). */
function objectAround(src, at) {
  let depth = 0
  let i = at
  for (; i > 0; i--) {
    if (src[i] === '}') depth++
    if (src[i] === '{') {
      if (depth === 0) break
      depth--
    }
  }
  const start = i
  depth = 0
  for (let j = start; j < src.length; j++) {
    if (src[j] === '{') depth++
    if (src[j] === '}' && --depth === 0) return src.slice(start, j + 1)
  }
  return src.slice(start)
}

/**
 * Studio file id of a frame, from where its source lives. studio.json can map code-first frame lists and legacy folders:
 *   "fileIds": { "admin": "web-admin" }                                  frame list `adminFrames...` -> file id
 *   "folderFiles": { "legacy": { "b-": "file-b", "*": "file-a" } }   folder -> file id by frame id prefix
 */
export function fileIdFor(root, project, source, id, list) {
  const dir0 = projectDir(project)
  const r = relative(dir0, source)
  if (r.startsWith('master') || r.startsWith('components')) return 'master'
  let cfg = {}
  try {
    cfg = JSON.parse(readFileSync(join(dir0, 'studio.json'), 'utf8'))
  } catch {}
  // code-first frame lists are named after their studio file: mobileGenericFrames -> mobile-generic
  const named = cfg.fileIds ?? {}
  const prefix = list && Object.keys(named).find((k) => list.startsWith(k))
  if (r.startsWith('screens') && list) return named[list] ?? (prefix ? named[prefix] : list).replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()
  const dir = r.split(/[\\/]/)[1]
  const byPrefix = cfg.folderFiles?.[dir]
  if (byPrefix) return byPrefix[Object.keys(byPrefix).find((k) => k !== '*' && id.startsWith(k))] ?? byPrefix['*'] ?? dir
  return dir
}

/** Token-table columns for the project's targets. */
export function tokenColumns(targets) {
  const web = targets.some((t) => t === 'react' || t === 'nextjs' || t === 'hono')
  return [
    ...(web || targets.includes('react-native') ? [{ key: 'js', label: `TS (${[web && 'tokens.ts', targets.includes('react-native') && 'tokens.native.ts'].filter(Boolean).join(', ')})` }] : []),
    ...(web ? [{ key: 'tailwind', label: 'Tailwind' }] : []),
    ...(targets.includes('flutter') ? [{ key: 'dart', label: 'Flutter' }] : []),
    ...(targets.includes('swift') ? [{ key: 'swift', label: 'SwiftUI' }] : []),
  ]
}

/** Generated token files a project's targets use. */
export function tokenFiles(targets) {
  const web = targets.some((t) => t === 'react' || t === 'nextjs' || t === 'hono')
  return [...(web ? ['tokens.css', 'tailwind.css', 'tokens.ts'] : []), ...(targets.includes('react-native') ? ['tokens.native.ts'] : []), ...(targets.includes('flutter') ? ['tokens.dart'] : []), ...(targets.includes('swift') ? ['tokens.swift'] : []), ...(targets.includes('email') ? ['tokens.email.json'] : [])]
}

export function createSpecs(root, project) {
  const dir = projectDir(project)
  const rel = (f) => relative(workspaceRoot(), f)
  let cache = null
  const load = () => {
    if (cache) return cache
    const files = [...walk(join(dir, 'screens')), ...walk(join(dir, 'files')), ...walk(join(dir, 'master')), ...walk(join(dir, 'components'))].filter((f) => f.endsWith('.tsx'))
    const proto = walk(join(dir, 'prototypes')).filter((f) => /\.(tsx?|mjs)$/.test(f))
    const tokens = JSON.parse(readFileSync(join(dir, 'generated', 'tokens.index.json'), 'utf8'))
    const projectSrc = readFileSync(join(dir, 'project.ts'), 'utf8')
    cache = { files, proto, tokens, projectSrc, src: new Map() }
    return cache
  }
  const read = (f) => {
    const c = load()
    if (!c.src.has(f)) c.src.set(f, readFileSync(f, 'utf8'))
    return c.src.get(f)
  }

  /** Frame ids of every frame, by scanning sources (generated screens, master galleries, foundations). */
  function allFrames() {
    const out = []
    for (const f of load().files) {
      const src = read(f)
      // generated frames: id then title on the next line; code-first frame lists: { id: '...', title: '...' } on one line
      for (const m of src.matchAll(/\bid: ["']([^"']+)["'],\s*\n?\s*title: ["']([^"']+)["']/g)) {
        const l = [...src.slice(0, m.index).matchAll(/export const (\w+)Frames\b|function (\w+)Frames\(/g)].pop()
        const def = objectAround(src, m.index)
        const pick = (k) => def.match(new RegExp(`\\b${k}: (["'])((?:(?!\\1).)+)\\1`))?.[2]
        const notes = def.match(/\bnotes: (?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|`([^`]*)`)/)
        out.push({ id: m[1], title: m[2], file: f, list: l?.[1] ?? l?.[2], page: pick('page'), group: pick('group'), section: pick('section'), screen: pick('screen'), look: pick('look'), notes: notes ? (notes[1] ?? notes[2] ?? notes[3]).replace(/\\n/g, '\n').replace(/\\(["'])/g, '$1') : undefined })
      }
      // code-first helpers and rows: app('id', 'title', ...), admin(...), web(...), ['id', 'title', 'node', <El />]
      if (f.includes('/screens/'))
        for (const m of src.matchAll(/(?:\b(?:app|admin|web)\(|\[)\s*'([a-z][\w.-]*)',\s*'([^']+)',\s*'[\d:]*'/g)) {
          if (out.some((o) => o.id === m[1])) continue
          const list = [...src.slice(0, m.index).matchAll(/export const (\w+)Frames\b|function (\w+)Frames\(/g)].pop()
          const page = src.slice(m.index).match(/^[^\n]*?'[^']*',\s*'[^']*',\s*'([^']*)',\s*'[\d:]*'/)?.[1]
          out.push({ id: m[1], title: m[2], file: f, list: list?.[1] ?? (list?.[2] === 'signUp' ? 'mobileGeneric' : list?.[2]), page: page || undefined })
        }
    }
    return out
  }

  function figmaKey(fileId) {
    const { projectSrc } = load()
    const line = projectSrc.split('\n').find((l) => l.includes(`id: '${fileId}'`))
    return line?.match(/figmaFileKey: '([^']+)'/)?.[1] ?? projectSrc.match(/figmaFileKey: '([^']+)'/)?.[1]
  }

  /** Markdown spec of a frame, or null when no frame has that id. */
  /** opts.targets: the file's targets (else the project's). */
  function spec(fileId, frameId, origin = '', opts = {}) {
    const c = load()
    let file = c.files.find((f) => new RegExp(`\\bid: ["']${esc(frameId)}["']`).test(read(f)))
    let src, def
    let at = -1
    if (file) {
      src = read(file)
      at = src.search(new RegExp(`\\bid: ["']${esc(frameId)}["']`))
      def = objectAround(src, at)
    } else {
      // code-first one-liners: app|admin|web('id', 'title', ['page',] 'node', ..., <El />) or rows ['id', 'title', 'node', <El />]
      const call = new RegExp(`(?:\\b(app|admin|web)\\(|\\[)\\s*'${esc(frameId)}',\\s*'([^']+)',(?:\\s*'([^']*)',)?\\s*'([\\d:]*)',[^\\n]*?(<[A-Z][^\\n]*\\/>)`)
      file = c.files.find((f) => f.includes('/screens/') && call.test(read(f)))
      if (!file) return null
      src = read(file)
      const m = src.match(call)
      const page = m[1] ? m[3] : undefined
      const w = m[1] === 'web' ? 1440 : m[1] ? 440 : undefined
      def = `{ id: '${frameId}', title: '${m[2]}', ${page ? `page: '${page}', ` : ''}${m[4] ? `figmaNodeId: '${m[4]}', ` : ''}${w ? `width: ${w}, ` : ''}render: () => ${m[5]} }`
    }
    const get = (k) => def.match(new RegExp(`\\b${k}: (?:"((?:[^"\\\\]|\\\\.)*)"|'([^']*)'|(\\d+))`))?.slice(1).find((x) => x !== undefined)
    const section = get('section') ?? def.match(/^\s*f\('([^']+)'/)?.[1] ?? src.slice(0, at >= 0 ? at : 0).match(/\bf\('([^']+)',[^\n]*$/)?.[1]
    const where = section ?? get('group') ?? get('page')
    const title = where && where !== get('title') ? `${where} · ${get('title') ?? frameId}` : (get('title') ?? frameId)
    const node = get('figmaNodeId')
    const ownKey = get('figmaFileKey') ?? (/figmaFileKey: (CT_FIGMA)\b/.test(def) ? src.match(/const CT_FIGMA = '([^']+)'/)?.[1] : undefined)
    const notes = get('notes')?.replace(/\\n/g, '\n').replace(/\\"/g, '"')
    const renderFn = def.match(/render: \(\) => <(\w+)/)?.[1]
 let specMd = null
    const lines = []
    const link = `${origin}/f/${fileId}/${encodeURIComponent(frameId)}`
    lines.push(`# ${title}`, '')
    lines.push(`Frame \`${frameId}\` in studio file \`${fileId}\` (${projectSettings(dir).title}).`)
    lines.push(`- Studio link: ${link}`)
    if (node) lines.push(`- Figma (reference): https://www.figma.com/design/${ownKey ?? figmaKey(fileId)}?node-id=${node.replace(':', '-')}`)
    const w = get('width')
    const h = get('height')
    if (w && h) lines.push(`- Size: ${w} × ${h}`)
    if (get('page')) lines.push(`- Page: ${get('page')}`)
    const sourceAt = lines.length
    lines.push(`- Source: \`${rel(file)}\`${renderFn ? ` (function \`${renderFn}\`)` : ''}`)
    lines.push('')
    if (notes && !/^[A-Za-z_$][\w$]*$/.test(notes)) lines.push('## Developer notes', '', notes, '')

    // code: the render function (screens) or the whole component file (master galleries)
    const isMaster = file.includes('/master/') || file.includes('/components/')
    const imports = src.split('\n').filter((l) => l.startsWith('import '))
    let code = isMaster ? src : renderFn ? fnSource(src, renderFn) : null
    // code-first screens: the frame list imports the component; show its whole file and its spec (.md beside it)
    let componentFile = null
    if (!code && renderFn) {
      const imp = imports.find((l) => new RegExp(`\\{[^}]*\\b${esc(renderFn)}\\b[^}]*\\}`).test(l))?.match(/from '(\.[^']+)'/)?.[1]
      const target = imp && join(file, '..', imp.replace(/\.tsx?$/, '') + '.tsx')
      if (target && existsSync(target)) {
        componentFile = target
        lines[sourceAt] = `- Source: \`${rel(target)}\` (component \`${renderFn}\`; states listed in \`${rel(file)}\`)`
        code = read(target)
        const md = target.replace(/\.tsx$/, '.md')
        if (existsSync(md)) specMd = readFileSync(md, 'utf8')
      }
    }
    if (code && !isMaster) {
      // include local helper components the screen uses (Screen12 can call Screen3 for shared blocks)
      const seen = new Set([renderFn])
      for (let k = 0; k < 5; k++)
        for (const m of [...code.matchAll(/<(Screen\d+)\b/g)]) {
          if (seen.has(m[1])) continue
          seen.add(m[1])
          code += '\n' + (fnSource(src, m[1]) ?? '')
        }
    }
    if (code) {
      const used = imports.filter((l) => !isMaster && [...l.matchAll(/\{([^}]+)\}/g)].some((m) => m[1].split(',').some((n) => new RegExp(`\\b${esc(n.trim())}\\b`).test(code))))
      if (specMd) lines.push('## Spec', '', `From \`${rel(componentFile.replace(/\.tsx$/, '.md'))}\`.`, '', specMd.replace(/^# .*\n/, '').trim(), '')
      const state = def.match(/render: \(\) => (<[^\n]*\/>)/)?.[1]
      if (componentFile) {
        lines.push('## Code', '', `Hand-written component \`${rel(componentFile)}\`${state ? `; this frame renders \`${state}\`` : ''}. Tokens via \`master/ds.ts\`, building blocks in \`ui/\`, fake API in \`data/\`.`, '')
        lines.push('```tsx', code.trim(), '```', '')
      } else {
        lines.push('## Code', '', 'Tokens via `master/ds.ts`; master components accept variant props, `texts`, `show`, `restyle`, `slots` and `style`.', '')
        lines.push('```tsx', ...(isMaster ? [] : used), '', code.trim(), '```', '')
      }
    }

    // master components used, with their props
    const comps = [...new Set([...(code ?? '').matchAll(/<(?:Live c=\{)?([A-Z]\w+)/g)].map((m) => m[1]).filter((n) => !/^Screen\d+$|^Live$/.test(n)))]
    const compRows = []
    for (const name of comps) {
      const cf = c.files.find((f) => f.endsWith(`/master/generated/${name}.tsx`))
      if (!cf || cf === file) continue
      const iface = read(cf).match(new RegExp(`export interface ${name}Props \\{([\\s\\S]*?)\\n\\}`))?.[1] ?? ''
      const props = iface
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => /^[\w"]+\??: /.test(l) && !/^(texts|show|restyle|slots|style)\?/.test(l))
      compRows.push(`- \`${name}\` (\`${rel(cf)}\`)${props.length ? `: ${props.join('; ')}` : ''}`)
    }
    if (compRows.length) lines.push('## Master components', '', ...compRows, '')

    // tokens used, with values and code names
    const settings = projectSettings(dir)
    const targets = opts.targets?.length ? opts.targets : settings.targets
    const cols = tokenColumns(targets)
    const used = new Set([...(code ?? '').matchAll(/\b(c|text|radius|shadow)\('([^']+)'\)/g)].map((m) => `${m[1]}:${m[2]}`))
    const rows = []
    for (const u of used) {
      const [kind, name] = u.split(':')
      const prefix = { c: 'color', radius: 'radius', shadow: 'shadow', text: 'typography' }[kind]
      const t = c.tokens.find((t) => t.cssVar === `--${settings.prefix}-${prefix}-${name}`)
      const cells = [`${kind}('${name}')`, t ? `\`${t.cssVar ?? t.path}\`` : '', t ? (typeof t.value === 'object' ? JSON.stringify(t.value) : t.value) : '', ...cols.map((col) => (t?.[col.key] ? `\`${t[col.key]}\`` : ''))]
      rows.push(`| ${cells.join(' | ')} |`)
    }
    if (rows.length)
      lines.push(
        '## Tokens',
        '',
        `| Helper | CSS variable | Value | ${cols.map((col) => col.label).join(' | ')} |`,
        `| --- | --- | --- | ${cols.map(() => '---').join(' | ')} |`,
        ...rows.sort(),
        '',
        `Token files for ${targets.join(', ')}: ${tokenFiles(targets).join(', ')} (in \`generated/\`; on a deployed studio under \`/spec/tokens/\`).`,
        '',
      )

    // interactive prototype behaviour that uses this frame
    const behaviour = []
    for (const f of c.proto) {
      const ps = read(f)
      for (const m of ps.matchAll(new RegExp(`['"]${esc(frameId)}['"]`, 'g'))) {
        // climb from the occurrence (e.g. inside `frames: {...}`) to the screen definition that has an id and title
        let start = m.index
        let obj = ''
        for (let k = 0; k < 4; k++) {
          obj = objectAround(ps, start)
          if (/\bid: /.test(obj) && /\btitle: /.test(obj)) break
          start = ps.lastIndexOf(obj) - 1
          if (start < 0) break
        }
        if (obj.length < 6000 && /\btitle: /.test(obj) && !behaviour.some((b) => b.obj === obj)) behaviour.push({ f, obj })
      }
    }
    if (behaviour.length) {
      lines.push('## Interactive prototype', '', 'Live behaviour (Prototype tab > Interactive). Engine: `src/proto/live/engine.tsx`; component behaviour: `' + relative(workspaceRoot(), dir) + '/master/live.tsx`.', '')
      for (const b of behaviour.slice(0, 3)) lines.push(`\`${rel(b.f)}\``, '', '```tsx', b.obj, '```', '')
    }
    // the component's spec file (<Screen>.md beside it; may not exist yet) and the file listing the frame
    return { title, markdown: lines.join('\n'), componentFile, specFile: componentFile ? componentFile.replace(/\.tsx$/, '.md') : null, frameFile: file }
  }

  return { spec, allFrames, invalidate: () => (cache = null) }
}

/** Index.html with the spec embedded (readable without running JS) and a link to the raw markdown. */
export function injectSpec(html, { title, markdown }, mdHref) {
  const safe = markdown.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const head = `<title>${title.replace(/</g, '&lt;')} · Design Studio</title>\n    <link rel="alternate" type="text/markdown" href="${mdHref}" />\n    <meta name="description" content="Frame spec for AI agents and developers: code, components, tokens, notes. Raw markdown: ${mdHref}" />`
  const body = `<article id="frame-spec" style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:pre-wrap" aria-hidden="true"><p>Frame spec (markdown: <a href="${mdHref}">${mdHref}</a>)</p><pre>${safe}</pre></article>`
  // functions, because a replacement given as text reads "$'" and its like, which code such as '$' + price holds, as parts of the page
  return html.replace(/<title>[^<]*<\/title>/, () => head).replace(/<body[^>]*>/, (open) => `${open}\n    ${body}`)
}
