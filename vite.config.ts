import { defineConfig, normalizePath, type Plugin, type ViteDevServer } from 'vite'
import react from '@vitejs/plugin-react'
import postcss from 'postcss'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createActivity, createActivityLog } from './scripts/activity.mjs'
import { createSpecs, fileIdFor, injectSpec } from './scripts/frame-spec.mjs'
import { frameList, frameSpecFor, invalidateFrames, sectionSpecFor, writeSectionPages, writeSpecIndex } from './scripts/spec-index.mjs'
import { newVersion } from './scripts/new-version.mjs'
import { activeProject, cacheDir, outDir, projectDir, projectIcon, resolveDep, workspaceRoot } from './scripts/project.mjs'
import type { ActivityEvent, ActivityFrame } from './src/studio/activity'

// The design project the studio loads: the workspace's design/ folder (`specbeacon dev` sets STUDIO_PROJECT_DIR),
// else projects/$PROJECT of this repo (git-ignored, local).
const project = activeProject()
const dir = projectDir(project)

/**
 * Frame links (/f/<fileId>/<frameId>): open the studio on that frame. The page also embeds the frame's spec
 * (code, components, tokens, notes) as text, so AI agents can read it from the link; <link>.md is the raw spec.
 */
function frameLinks(): Plugin {
  const specs = createSpecs(__dirname, project)
  const route = /^\/f\/([^/?#]+)\/([^?#]+?)(\.md)?\/?(?:[?#].*)?$/
  let outDir = 'dist'
  let isBuild = false
  return {
    name: 'frame-links',
    configResolved(c) {
      outDir = c.build.outDir
      isBuild = c.command === 'build'
    },
    configureServer(server) {
      // which project this is: the MCP server's screenshots check it (another project's studio can hold the port)
      server.middlewares.use((_req, res, next) => {
        res.setHeader('X-Design-Studio-Project', encodeURIComponent(dir))
        next()
      })
      server.watcher.on('change', () => {
        specs.invalidate()
        invalidateFrames()
      })
      // section links: /s/<fileId>/<section path>[.md]
      server.middlewares.use(async (req, res, next) => {
        // /s/<fileId> is the whole file, /s/<fileId>/<path> a page or section
        const m = req.url?.match(/^\/s\/([^/?#.]+)(?:\/([^?#]+?))?(\.md)?\/?(?:[?#].*)?$/)
        if (!m) return next()
        const [, fileId, sectionPath = '', md] = m
        const markdown = await sectionSpecFor(project, fileId, sectionPath, `http://${req.headers.host}`, specs)
        if (md) {
          if (!markdown) {
            res.statusCode = 404
            return res.end(`No section "${sectionPath}" in file "${fileId}" (the studio can still open its link).`)
          }
          res.setHeader('Content-Type', 'text/markdown; charset=utf-8')
          return res.end(markdown)
        }
        const html = await server.transformIndexHtml(req.url!, readFileSync(path.resolve(__dirname, 'index.html'), 'utf8'))
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        res.end(markdown ? injectSpec(html, { title: sectionPath.split('/').pop() || fileId, markdown }, `/s/${fileId}${sectionPath ? `/${sectionPath}` : ''}.md`) : html)
      })
      server.middlewares.use(async (req, res, next) => {
        const m = req.url?.match(route)
        if (!m) return next()
        const [, fileId, raw, md] = m
        const s = await frameSpecFor(project, fileId, decodeURIComponent(raw), `http://${req.headers.host}`, specs)
        if (!s) {
          res.statusCode = 404
          return res.end(`No frame "${decodeURIComponent(raw)}" in this project.`)
        }
        if (md) {
          res.setHeader('Content-Type', 'text/markdown; charset=utf-8')
          return res.end(s.markdown)
        }
        const html = await server.transformIndexHtml(req.url!, readFileSync(path.resolve(__dirname, 'index.html'), 'utf8'))
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        res.end(injectSpec(html, s, `/f/${fileId}/${raw}.md`))
      })
    },
    // static build: one page (and one .md) per frame, so links work on any static host
    async closeBundle() {
      if (!isBuild) return
      const dist = path.resolve(__dirname, outDir)
      let html: string
      try {
        html = readFileSync(path.join(dist, 'index.html'), 'utf8')
      } catch {
        return
      }
      // links in the build are relative (/f/..., /s/...), so one build can be served from any host
      let n = 0
      // the frames as the canvas has them (exact file ids), each with its full spec or a short one
      const list = await frameList(project, '', specs)
      for (const f of list.frames) {
        const fileId = f.file
        const s = await frameSpecFor(project, fileId, f.id, '', specs, list)
        if (!s) continue
        const dir = path.join(dist, 'f', fileId)
        mkdirSync(path.join(dir, f.id), { recursive: true })
        writeFileSync(path.join(dir, f.id, 'index.html'), injectSpec(html, s, `/f/${fileId}/${encodeURIComponent(f.id)}.md`))
        writeFileSync(path.join(dir, `${f.id}.md`), s.markdown)
        n++
      }
      console.log(`frame links: ${n} pages`)
      // the index for agents (MCP remote mode): frames, flows, components, tokens and the token files
      const index = await writeSpecIndex(dist, { project, report: process.env.STUDIO_BUILD_REPORT })
      const sectionPages = writeSectionPages(dist, index, html, injectSpec)
      console.log(`section links: ${sectionPages} pages`)
      // /together/?f=...: the studio's page that draws frames together (src/studio/together.ts)
      mkdirSync(path.join(dist, 'together'), { recursive: true })
      writeFileSync(path.join(dist, 'together', 'index.html'), html)
      console.log(`spec index: ${index.frames.length} frames, ${index.flows.length} flows, token files ${index.allTokenFiles.join(', ')}`)
    },
  }
}

/**
 * The icon of the browser tab and the sidebar (which reads the page's icon link): the project's (studio.json "icon"),
 * else the studio's. Served as /studio-icon.<ext>; the hash in its link makes browsers drop a replaced icon.
 */
function studioIcon(): Plugin {
  const load = () => {
    const { file, type } = projectIcon(dir)
    const source = readFileSync(file)
    const fileName = `studio-icon${path.extname(file).toLowerCase()}`
    return { source, type, fileName, href: `/${fileName}?v=${createHash('sha256').update(source).digest('hex').slice(0, 8)}` }
  }
  return {
    name: 'studio-icon',
    configResolved(c) {
      const { problem } = projectIcon(dir)
      if (problem) c.logger.warn(problem)
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!/^\/studio-icon\.\w+(\?|$)/.test(req.url ?? '')) return next()
        const { source, type } = load()
        res.setHeader('Content-Type', type)
        res.end(source)
      })
    },
    generateBundle() {
      const { source, fileName } = load()
      this.emitFile({ type: 'asset', fileName, source })
    },
    transformIndexHtml() {
      const { type, href } = load()
      return [{ tag: 'link', attrs: { rel: 'icon', type, href }, injectTo: 'head' }]
    },
  }
}

// Dev server: the activity events sent so far. A page that Vite reloaded asks for those it missed (src/studio/activity.ts).
const activityLog = createActivityLog<ActivityEvent>()
const sendActivity = (server: ViteDevServer, data: ActivityEvent) => server.ws.send({ type: 'custom', event: 'studio:activity', data: activityLog.add(data) })

/**
 * Dev server: an edited tokens.json regenerates generated/ (as `specbeacon tokens` does), and the canvas and the
 * inspector update from it. When the file cannot be read (half written, invalid) the last tokens stay and the page
 * shows the error.
 */
function liveTokens(): Plugin {
  const file = path.join(dir, 'tokens.json')
  const index = path.join(dir, 'generated', 'tokens.index.json')
  // path -> value of every token, to tell the activity stream which ones an edit changed
  const values = () => {
    try {
      return new Map((JSON.parse(readFileSync(index, 'utf8')) as { path: string; value: unknown }[]).map((t) => [t.path, JSON.stringify(t.value)]))
    } catch {
      return new Map<string, string>()
    }
  }
  const read = () => {
    try {
      return readFileSync(file, 'utf8')
    } catch {
      return undefined
    }
  }
  let recheck: ReturnType<typeof setTimeout> | undefined
  let closed = false
  return {
    name: 'live-tokens',
    apply: 'serve',
    configureServer(server) {
      let last = values()
      const tell = (data: Omit<ActivityEvent, 'at' | 'path' | 'kind' | 'frames'>) => sendActivity(server, { at: Date.now(), path: path.relative(workspaceRoot(), file), kind: 'tokens', frames: [], ...data })
      let running = false
      let again = false
      // tokens.json as the last run found it: read just before the run starts, so the run reads this or a later save
      let built: string | undefined
      const build = () => {
        // one run at a time; an edit during a run needs another one
        if (running) return void (again = true)
        running = true
        built = read()
        execFile(process.execPath, [path.resolve(__dirname, 'scripts/build-tokens.mjs')], (err, stdout, stderr) => {
          running = false
          if (again) {
            again = false
            return build()
          }
          if (!err) {
            const now = values()
            tell({ tokens: [...new Set([...now.keys(), ...last.keys()])].filter((k) => now.get(k) !== last.get(k)) })
            last = now
            return server.config.logger.info(stdout.trim(), { timestamp: true })
          }
          const message = `tokens.json: ${stderr.match(/^\w*Error.*$/m)?.[0] ?? err.message}`
          tell({ error: message })
          server.config.logger.error(message, { timestamp: true })
          server.ws.send({ type: 'error', err: { message, stack: '', id: file, plugin: 'live-tokens' } })
        })
      }
      server.watcher.add(file)
      // 'add': editors and tools that save by replacing the file
      server.watcher.on('all', (event, changed) => {
        if ((event !== 'change' && event !== 'add') || path.resolve(changed) !== file) return
        build()
        // chokidar passes on one 'change' of a file and drops the others that come in the next 50 ms, with no event
        // after them: a save that soon after the last (a quick failed run, then the fixed file) would never be built.
        // Look at the file once that window is over and build again if it is not what the last run read.
        clearTimeout(recheck)
        recheck = setTimeout(() => !closed && read() !== built && build(), 100)
      })
    },
    // the server is closing: a look after this would start a run on a workspace that may be gone
    closeBundle() {
      closed = true
      clearTimeout(recheck)
    },
  }
}

/**
 * Dev server: the activity stream. Every edit of a file in the design folder goes to the studio as a
 * 'studio:activity' event with the frames it touched (scripts/activity.mjs), for the changes list, the highlight on
 * the canvas and Follow. Token edits come from liveTokens. A page asks for the events after the last it saw
 * ('studio:activity:since'), and gets them back as 'studio:activity:replay': after a reload it carries on.
 */
function liveActivity(): Plugin {
  return {
    name: 'live-activity',
    apply: 'serve',
    configureServer(server) {
      const activity = createActivity(dir)
      const specs = createSpecs(__dirname, project)
      server.ws.on('studio:activity:since', (data: { at?: number | null } | undefined, client) => client.send('studio:activity:replay', activityLog.since(typeof data?.at === 'number' ? data.at : null)))
      // frames as the canvas has them (studio file, page) and where each is written (origins: the frame list a helper
      // made it in), read again before each edit is matched; the last good ones stay while the project does not run
      let exact = new Map<string, ActivityFrame>()
      let origins: Record<string, { path: string; decl: string }> = {}
      const reread = async () => {
        invalidateFrames()
        const l = await frameList(project, '', specs).catch(() => null)
        if (!l?.exact) return
        exact = new Map(l.frames.map((f) => [f.id, { id: f.id, file: f.file, title: f.title, page: f.page, section: f.section, group: f.group }]))
        origins = l.origins
      }
      void reread()
      server.watcher.add(dir)
      // written by the CLI, not edits of the design: generated files, tokens.json (liveTokens), tsconfig.json (typecheck)
      const skip = [path.join(dir, 'generated') + path.sep, path.join(dir, 'tokens.json'), path.join(dir, 'tsconfig.json')]
      const tell = async (kind: 'add' | 'change' | 'unlink', file: string) => {
        specs.invalidate()
        await reread()
        let scanned: ReturnType<typeof specs.allFrames> = []
        let ids: string[] = []
        try {
          ids = activity.change(file, () => {
            scanned = specs.allFrames()
            // a literal entry (the scan) is found by its id; the origins find the frames helpers made
            const list = new Map<string, { id: string; source: string; title?: string; decl?: string }>(scanned.map((f) => [f.id, { id: f.id, source: f.file, title: f.title, decl: origins[f.id]?.path === f.file ? origins[f.id].decl : undefined }]))
            for (const [id, o] of Object.entries(origins)) if (!list.has(id)) list.set(id, { id, source: o.path, title: exact.get(id)?.title, decl: o.decl })
            return [...list.values()]
          })
        } catch (e) {
          server.config.logger.warn(`activity: ${(e as Error).message}`, { timestamp: true })
        }
        // a frame not read yet (new): the studio file of the frames beside it in its frame list, else a guess from its path
        const fileOf = new Map(scanned.flatMap((f) => (exact.get(f.id)?.file ? [[f.file, exact.get(f.id)!.file]] : [])))
        const frames = ids.map((id): ActivityFrame => {
          const s = scanned.find((f) => f.id === id)
          return exact.get(id) ?? { id, file: s ? (fileOf.get(s.file) ?? fileIdFor(__dirname, project, s.file, id, s.list)) : undefined, title: s?.title ?? id, page: s?.page, section: s?.section, group: s?.group }
        })
        sendActivity(server, { at: Date.now(), path: path.relative(workspaceRoot(), file), kind, frames })
      }
      // one edit at a time, in the order they came
      let queue = Promise.resolve()
      server.watcher.on('all', (event, changed) => {
        const file = path.resolve(changed)
        if (event !== 'add' && event !== 'change' && event !== 'unlink') return
        if (!file.startsWith(dir + path.sep) || skip.some((s) => file.startsWith(s)) || !/\.(tsx?|jsx?|mjs|md|json|css|svg|png|jpe?g|webp|gif)$/i.test(file)) return
        queue = queue.then(() => tell(event, file)).catch((e) => server.config.logger.warn(`activity: ${(e as Error).message}`, { timestamp: true }))
      })
    },
  }
}

/** Project files outside this install (a workspace's design/ folder) import react, icons, fonts...: resolve those from here. */
function installDeps(): Plugin {
  const from = path.join(__dirname, 'index.html')
  return {
    name: 'install-deps',
    enforce: 'pre',
    async resolveId(id, importer, opts) {
      if (!importer || importer.startsWith(__dirname + path.sep) || !/^(@[\w-]+\/)?[a-z][\w.-]*(\/|$)/i.test(id)) return null
      if (id.startsWith('@project') || id.startsWith('@studio')) return null
      return this.resolve(id, from, { ...opts, skipSelf: true })
    },
  }
}

/**
 * The studio's classes style the studio, and not the designs it draws, nor what a design puts on the page beside the
 * studio, as its dialogs. Rules without a class, as `button` and `*`, do reach a design: every design was drawn on them.
 * What a design's own css says of a class still reaches the studio.
 */
function ownStyles(): Plugin {
  // both sides by the same way, because Vite may name a file by another path, as in another letter case or on a mapped drive
  const real = (file: string) => normalizePath(realpathSync.native(file))
  const src = real(path.join(__dirname, 'src')) + '/'
  // :where() adds no weight, so the rules keep their order among themselves
  const outside = ':not(:where([data-frame-body] *, .live-screen *, .live-layer *, .concept-layer *, body > :not(#root), body > :not(#root) *))'
  return {
    name: 'own-styles',
    enforce: 'pre',
    transform(css, id) {
      const named = id.split('?')[0]
      if (!named.endsWith('.css') || !existsSync(named)) return
      const file = real(named)
      if (!file.startsWith(src) || file === `${src}studio/in-design.css`) return
      const root = postcss.parse(css, { from: file })
      root.walkRules(/\.[a-z]/i, (rule) => {
        rule.selectors = rule.selectors.map((s) => (/\.[a-z]/i.test(s) ? s.replace(/(::.*)?$/, `${outside}$1`) : s))
      })
      return { code: root.toString(), map: null }
    },
  }
}

/** Dev server: says whether this studio runs for the design folder asked about (`specbeacon browse dev`). */
function whichDesign(): Plugin {
  return {
    name: 'which-design',
    configureServer(server) {
      server.middlewares.use('/__studio', (req, res) => {
        res.statusCode = new URLSearchParams(req.url?.split('?')[1]).get('dir') === dir ? 204 : 404
        res.end()
      })
    },
  }
}

/** Dev server: says under its address when a newer version is on npm. The server does not wait for the answer. */
function sayNewVersion(): Plugin {
  return {
    name: 'new-version',
    configureServer(server) {
      const print = server.printUrls
      server.printUrls = () => {
        print()
        newVersion().then((line) => line && server.config.logger.info(`\n  ${line}\n`))
      }
    },
  }
}

/**
 * The folders of the studio's own fonts. npm puts them inside this install when it is global, and beside it in a
 * project. What else lies beside it is the project's, so only these folders are served.
 */
const fonts = Object.keys(JSON.parse(readFileSync(path.join(__dirname, 'package.json'), 'utf8')).dependencies)
  .filter((name) => name.startsWith('@fontsource'))
  .map((name) => resolveDep(name, ''))

export default defineConfig({
  plugins: [installDeps(), ownStyles(), react(), whichDesign(), sayNewVersion(), studioIcon(), liveTokens(), liveActivity(), frameLinks()],
  resolve: {
    alias: {
      '@project': dir,
      '@studio': path.resolve(__dirname, 'src'),
    },
  },
  server: { port: 5173, fs: { allow: [__dirname, dir, ...fonts] } },
  cacheDir: process.env.STUDIO_PROJECT_DIR ? path.join(cacheDir(), 'vite') : undefined,
  build: { outDir: outDir(), emptyOutDir: true },
})
