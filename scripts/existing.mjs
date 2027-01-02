// The app that is already in a workspace: `specbeacon init` offers to start the design from it instead of from the starter.
//
// It finds the apps (package.json, pubspec.yaml, Swift with a user interface, or a plain site with stylesheets), what
// they are built with and at which versions, and the files where their design lives. Tokens kept
// as CSS variables are taken over at once (scripts/css-tokens.mjs); reading a theme in any other language and redrawing
// screens is the agent's work, and fromCode() writes the brief for it.
import { readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { DEFAULT_STACK } from './stack.mjs'

// not the app's own source: installed, built, or only there to test or show something
const SKIP = new Set(['node_modules', 'bower_components', 'dist', 'build', 'out', 'coverage', 'vendor', 'Pods', 'DerivedData', 'target', 'test', 'tests', '__tests__', '__mocks__', 'e2e', 'fixtures', 'examples', 'storybook-static'])
const MAX = 20000 // files and folders looked at, for an init in a folder that holds everything
/** Web frameworks, the one that says most first: a Nuxt app has vue too. */
const WEB = ['nuxt', '@sveltejs/kit', 'astro', '@angular/core', 'react', 'vue', 'svelte', 'solid-js', 'preact']

const STYLE = /\.(css|scss|sass|less)$|^tailwind\.config\.[cm]?[jt]s$|^components\.json$|^([\w.-]*[-_.])?(theme|themes|tokens|colou?rs|typography|palette|design[-_]?system)\.(tsx?|jsx?|mjs|json|dart|swift)$|^(App)?(Theme|Colou?rs?|Typography)\.swift$/i
const PARTS = new Set(['components', 'ui', 'widgets'])
const SCREENS = new Set(['screens', 'pages', 'views', 'routes', 'app', 'features'])
const ASSETS = new Set(['assets', 'public', 'fonts', 'images', 'icons'])

const text = (file) => {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}
const json = (file) => {
  try {
    return JSON.parse(text(file)) ?? {}
  } catch {
    return {}
  }
}

/** Files and folders of the workspace as relative paths, nearest first. */
function walk(root) {
  const files = []
  const dirs = ['']
  for (let i = 0; i < dirs.length && files.length + dirs.length < MAX; i++) {
    let entries = []
    try {
      entries = readdirSync(join(root, dirs[i]), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))
    } catch {
      // a folder that may not be read
    }
    for (const e of entries) {
      const path = dirs[i] ? `${dirs[i]}/${e.name}` : e.name
      if (e.isFile()) files.push(path)
      else if (e.isDirectory() && !e.name.startsWith('.') && !SKIP.has(e.name)) dirs.push(path)
    }
  }
  return { files, dirs: dirs.slice(1) }
}

const inside = (path, dir) => !dir || path === dir || path.startsWith(`${dir}/`)
const folder = (path) => (dirname(path) === '.' ? '' : dirname(path))

/** The version of an npm package that an app uses: the installed one, else the one its range starts at, else ''. */
function npmVersion(root, dir, name, range) {
  for (let d = dir; ; d = folder(d)) {
    const { version } = json(join(root, d, 'node_modules', name, 'package.json'))
    if (version) return version
    if (!d) break
  }
  return String(range).match(/^[~^>=v\s]*(\d+\.\d+[\w.+-]*)/)?.[1] ?? ''
}

/** The app a package.json describes, or null when it has no user interface. */
function npmApp(root, file) {
  const dir = folder(file)
  const p = json(join(root, file))
  const deps = { ...p.peerDependencies, ...p.devDependencies, ...p.dependencies }
  const web = WEB.find((n) => deps[n])
  const target = deps['react-native'] || deps.expo ? 'react-native' : deps.next ? 'nextjs' : web ? 'react' : null
  if (!target) return null
  const jobs = target === 'react' && web !== 'react' ? { framework: web, build: 'vite' } : DEFAULT_STACK[target]
  const libs = Object.entries(jobs).filter(([, name]) => deps[name])
  const stack = Object.fromEntries(libs.map(([job, name]) => [job, [name, npmVersion(root, dir, name, deps[name])].filter(Boolean).join('@')]))
  // React Native without Expo
  if (target === 'react-native' && !stack.framework) {
    const { [target]: framework, ...rest } = stack
    return { dir, target, stack: { framework, ...rest } }
  }
  return { dir, target, stack }
}

/** The app a pubspec.yaml describes, or null when it is a Dart package without Flutter. */
function flutterApp(root, file) {
  const s = text(join(root, file))
  if (!/^\s+sdk:\s*flutter\s*$/m.test(s)) return null
  const version = (name) => s.match(new RegExp(`^\\s+${name}:\\s*["']?[\\^>=\\s]*(\\d+\\.\\d+[\\w.+-]*)`, 'm'))?.[1]
  const stack = {}
  for (const [job, name] of Object.entries(DEFAULT_STACK.flutter)) {
    if (name !== 'flutter' && !new RegExp(`^\\s+${name}:`, 'm').test(s)) continue
    stack[job] = [name, version(name)].filter(Boolean).join('@')
  }
  return { dir: folder(file), target: 'flutter', stack }
}

/** The folder of the Xcode project or Swift package that a file belongs to, else the top folder it is in. */
function swiftRoot(file, files, dirs) {
  const roots = [...dirs.filter((d) => d.endsWith('.xcodeproj')), ...files.filter((f) => basename(f) === 'Package.swift')].map(folder)
  return roots.filter((d) => inside(file, d)).sort((a, b) => b.length - a.length)[0] ?? (file.includes('/') ? file.split('/')[0] : '')
}

/**
 * The apps in a workspace and where their design lives, or null when there is no code to take one from.
 * { apps: [{ dir, target }], targets, stack: { target: { job: "name@version" } }, styles, components, screens, assets }
 */
export function findExisting(root) {
  const { files, dirs } = walk(root)
  const apps = []
  for (const f of files) {
    const app = basename(f) === 'package.json' ? npmApp(root, f) : basename(f) === 'pubspec.yaml' ? flutterApp(root, f) : null
    if (app) apps.push(app)
  }
  // the ios/ folder of a React Native or Flutter app is part of that app
  const native = apps.filter((a) => a.target === 'react-native' || a.target === 'flutter')
  const swift = files.find((f) => f.endsWith('.swift') && !native.some((a) => inside(f, a.dir)) && /^\s*import (SwiftUI|UIKit)\b/m.test(text(join(root, f))))
  if (swift) apps.push({ dir: swiftRoot(swift, files, dirs), target: 'swift', stack: DEFAULT_STACK.swift })
  // a site without one of these frameworks: templates of a server, or plain HTML
  if (!apps.length && files.some((f) => /\.(css|scss|sass|less)$/.test(f))) apps.push({ dir: '', target: 'react', stack: null })
  if (!apps.length) return null

  const stack = {}
  for (const a of apps) if (a.stack) stack[a.target] ??= a.stack
  const own = (path) => apps.some((a) => inside(path, a.dir))
  /** Folders with one of these names, without the ones inside another of them. */
  const named = (names) => {
    const all = dirs.filter((d) => own(d) && names.has(basename(d).toLowerCase()))
    return all.filter((d) => !all.some((o) => o !== d && inside(d, o)))
  }
  return {
    apps: apps.map(({ dir, target }) => ({ dir, target })),
    targets: [...new Set(apps.map((a) => a.target))],
    stack,
    styles: files.filter((f) => own(f) && STYLE.test(basename(f)) && !/\.min\.css$/.test(f)),
    components: named(PARTS),
    screens: named(SCREENS),
    assets: named(ASSETS),
  }
}

/** "nextjs in apps/web, flutter in apps/mobile" */
export const describe = (found) => found.apps.map((a) => `${a.target === 'react' ? 'web' : a.target} in ${a.dir || 'this folder'}`).join(', ')

const list = (paths, max = 20) => (paths.length ? [...paths.slice(0, max).map((p) => `- \`${p}\``), ...(paths.length > max ? [`- and ${paths.length - max} more`] : [])].join('\n') : '- none found by name: look for them')

const leftLine = (left) => {
  const files = Object.entries(left).map(([file, names]) => `\`${file}\` (${names.slice(0, 8).join(', ')}${names.length > 8 ? ` and ${names.length - 8} more` : ''})`)
  return files.length ? ` These stylesheets give variables another value, which was not taken: ${files.join('; ')}. Ask the user which app the design is for, or whether it needs both.` : ''
}

/** The brief for the agent that brings the existing design into design/ (design/FROM-CODE.md). `took` names the tokens init took from the app's CSS, if any, and `left` the values it did not take because another stylesheet came first. */
export const fromCode = (found, title, took = '', left = {}) => `# Bring the existing design of ${title} into design/

This project had code when \`specbeacon init\` ran, and the user chose to start from its design. ${took ? `\`init\` put ${took} from the app's CSS variables into \`tokens.json\`; the other tokens and the example screens are still the starter's.` : '\`tokens.json\` and the example screens are still the starter\'s.'} Do the steps below before any new design, then delete this file.

Take what the code has; do not redesign it. Paths are relative to the workspace. Do not change the app's code.

## Where to look
Apps: ${describe(found)}

Colours, type, spacing, radius, shadows:
${list(found.styles)}

Components:
${list(found.components)}

Screens:
${list(found.screens)}

Images and fonts:
${list(found.assets)}

## Steps
1. **Tokens.** ${took ? `Check what \`init\` took: each has the name of its CSS variable in \`$description\`, \`color.app\` has the app's colours by their own names, and the starter token of the same role (\`primary.normal\`, \`text.normal\`, …) repeats the value. Colours marked "Starter value, not from the app" still need one. Dark theme values were not taken.${leftLine(left)} Then do the rest: ` : ''}Put the code's values into \`tokens.json\`: colours as hex (convert oklch, hsl and rgb; follow variables to their value), fonts, type sizes, spacing, radius, shadows. Keep the token names that \`master/\` uses and give them the code's values; add a token for each value that has no place there, and remove starter tokens that nothing uses. Write the code's own name for a token in its \`$description\`. A font shows only when its files are loaded: put them in \`assets/\` with an \`@font-face\` in \`master/base.css\`. Then \`specbeacon tokens\`, and look at the Foundations pages.
2. **Stack.** \`studio.json\` \`"stack"\` has the framework and the libraries found in the code. Add the others the screens use (components, icons, forms) by job, at the code's versions.
3. **Components.** Redraw the shared ones (button, field, card, navigation) in \`components/\`, with the tokens and the variants the code has. Copy the images they need to \`assets/\`. Show them in the master file: a frame per component with all its variants and states, on a page "Components", in \`components/frames.tsx\` (\`export const componentFrames: FrameDef[]\`), and add \`...componentFrames\` to \`masterFrames\` in \`master/index.ts\`. Screens use these components, never a copy.
4. **Screens.** List the app's screens and ask the user which to bring in first. Draw each as the code shows it, with its states, a frame per state, its spec and the flow between them. Compare with the running app when you can.
5. Delete the example (\`screens/Example.*\`, its frames, flow and prototype) once the first real screen is in. Run \`specbeacon typecheck\` and \`specbeacon check\`.
6. Tell the user what you brought in, what is left, and where the code disagrees with itself (two near-equal blues, say): they decide which one stays. Delete this file.
`
