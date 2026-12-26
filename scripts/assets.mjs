// Assets of a design project (design/assets/ and its folders: images, fonts, audio...), for the MCP server's list_assets and get_asset tools and the
// build. The build publishes them for remote mode, behind the site's password, under their own names:
//   /spec/assets.json       one row per file: name, type, bytes, width, height, sha256, svgKey, usedIn (source files)
//   /spec/assets/<name>     the file as the designer added it (name: its path in design/assets/, e.g. fonts/inter.woff2)
// The studio itself loads them through Vite (master/ds.ts asset()), which renames them with a hash or inlines small
// ones as data: URLs; the sha256 (or svgKey: Vite rewrites the quotes and spaces of an SVG it inlines) maps an image
// rendered in a frame back to its file.
import { createHash, randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path'

export const MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.json': 'application/json',
}
/** MIME type of a file name (application/octet-stream when unknown). */
export const mimeOf = (name) => MIME[extname(name).toLowerCase()] ?? 'application/octet-stream'
/** Hex sha256 of a buffer. */
export const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')
/** sha256 of SVG markup without whitespace and quotes: the same for a file and the data: URL Vite inlines it as. */
export const svgKey = (buf) => sha256(buf.toString('utf8').replace(/[\s"']+/g, ''))

/** Pixel size of a PNG, JPEG, GIF, WebP or SVG ({ width, height }), or null when it cannot be read. */
export function imageSize(buf, name = '') {
  const ascii = (at, n) => buf.toString('latin1', at, at + n)
  try {
    if (buf.length >= 24 && buf.readUInt32BE(0) === 0x89504e47 && ascii(12, 4) === 'IHDR') return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
    if (buf.length >= 10 && ascii(0, 4) === 'GIF8') return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) }
    if (buf.length >= 30 && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') {
      const chunk = ascii(12, 4)
      if (chunk === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff }
      if (chunk === 'VP8L') {
        const [b0, b1, b2, b3] = [buf[21], buf[22], buf[23], buf[24]]
        return { width: 1 + (((b1 & 0x3f) << 8) | b0), height: 1 + (((b3 & 0xf) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)) }
      }
      if (chunk === 'VP8X') return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) }
      return null
    }
    if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
      // walk the segments to the first frame header (SOF0-SOF15, not DHT C4, JPG C8 or DAC CC)
      let i = 2
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) return null
        const marker = buf[i + 1]
        if (marker === 0xff) {
          i++
          continue
        }
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) }
        if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) i += 2
        else i += 2 + buf.readUInt16BE(i + 2)
      }
      return null
    }
    if (extname(name).toLowerCase() === '.svg' || /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/.test(ascii(0, 512))) {
      const tag = buf.toString('utf8').match(/<svg\b[^>]*>/)?.[0]
      if (!tag) return null
      const attr = (n) => tag.match(new RegExp(`\\s${n}\\s*=\\s*["']([^"']*)["']`))?.[1]
      const px = (v) => (v && /^\s*[\d.]+\s*(px)?\s*$/.test(v) ? Number.parseFloat(v) : null)
      const box = attr('viewBox')?.trim().split(/[\s,]+/).map(Number)
      const width = px(attr('width')) ?? (box?.length === 4 ? box[2] : null)
      const height = px(attr('height')) ?? (box?.length === 4 ? box[3] : null)
      return width != null && height != null ? { width, height } : null
    }
  } catch {
    return null
  }
  return null
}

/** Asset files of a project: their paths in design/assets/ with forward slashes (logo.svg, fonts/inter.woff2), sorted. */
export function assetNames(dir) {
  const walk = (at, prefix) =>
    readdirSync(at, { withFileTypes: true })
      .filter((e) => !e.name.startsWith('.'))
      .flatMap((e) => (e.isDirectory() ? walk(join(at, e.name), `${prefix}${e.name}/`) : e.isFile() ? [prefix + e.name] : []))
  const root = join(dir, 'assets')
  return existsSync(root) ? walk(root, '').sort() : []
}

/** Source files of the design (.ts, .tsx, .css) outside generated/, assets/ and node_modules. */
function sourceFiles(dir, at = dir, out = []) {
  for (const e of readdirSync(at, { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue
    const p = join(at, e.name)
    if (e.isDirectory()) {
      if (at === dir && (e.name === 'generated' || e.name === 'assets')) continue
      sourceFiles(dir, p, out)
    } else if (/\.(tsx?|css)$/.test(e.name)) out.push(p)
  }
  return out
}

/**
 * The project's asset files: name, MIME type, bytes, pixel width and height (null when unreadable), sha256, svgKey
 * (SVG files, else null) and the source files that name them (paths relative to design/).
 */
export function assetList(dir) {
  const names = assetNames(dir)
  if (!names.length) return []
  const usedIn = new Map(names.map((n) => [n, []]))
  // whole names only (logo.png is not in big-logo.png); longest first, for a name that starts another
  const any = new RegExp(`(?<![\\w.-])(?:${[...names].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'g')
  for (const file of sourceFiles(dir)) {
    const hits = new Set(readFileSync(file, 'utf8').match(any) ?? [])
    for (const n of hits) usedIn.get(n).push(relative(dir, file).split(sep).join('/'))
  }
  return names.map((name) => {
    const buf = readFileSync(join(dir, 'assets', name))
    const size = imageSize(buf, name)
    const type = mimeOf(name)
    return { name, type, bytes: buf.length, width: size?.width ?? null, height: size?.height ?? null, sha256: sha256(buf), svgKey: type === 'image/svg+xml' ? svgKey(buf) : null, usedIn: usedIn.get(name).sort() }
  })
}

/** Bytes of one asset by name (assetNames), or null when the project has no such file. */
export function readAsset(dir, name) {
  if (!assetNames(dir).includes(name)) return null
  return readFileSync(join(dir, 'assets', name))
}

/** Writes dist/spec/assets.json and copies the files to dist/spec/assets/ for remote mode. Returns the rows. */
export function writeAssets(dist, dir) {
  const rows = assetList(dir)
  const out = join(dist, 'spec', 'assets')
  mkdirSync(out, { recursive: true })
  for (const r of rows) {
    mkdirSync(dirname(join(out, r.name)), { recursive: true })
    copyFileSync(join(dir, 'assets', r.name), join(out, r.name))
  }
  writeFileSync(join(dist, 'spec', 'assets.json'), JSON.stringify(rows, null, 1))
  return rows
}

/** A path with its links followed, spelled as on the disk. Its last parts may not exist yet. */
function realPath(path) {
  try {
    return realpathSync.native(path)
  } catch {
    if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`${path} is a link to something that does not exist.`)
    if (basename(path) === '..') throw new Error(`${dirname(path)} does not exist.`)
    return dirname(path) === path ? path : join(realPath(dirname(path)), basename(path))
  }
}
const kind = (file) => extname(file).toLowerCase().replace('.jpeg', '.jpg') || basename(file)

/**
 * Saves a file the agent asked for and returns its path, and whether it replaced one. `to` is resolved against `base`,
 * the folder the agent was started in; when it names a folder (ends with / or exists as one), the file gets the design's
 * `name`. The design can be a stranger's, so a file stays in `base`, also through links, takes the place only of its own
 * kind (no logo becomes .zshrc or package.json), and replaces another one only when `to` names it.
 */
export function saveFile(base, to, name, data) {
  const root = realPath(resolve(base))
  const asked = to.replace(/^~(?=[/\\])/, homedir())
  if (!isAbsolute(asked) && [parse(root).root, realPath(homedir())].includes(root)) throw new Error(`The agent was started in ${root}, not in a project: give save_to as an absolute path.`)
  // a `..` after a link: Windows drops both, as resolve() does, and other systems follow the link first
  let path = realPath(sep === '\\' ? resolve(root, asked) : isAbsolute(asked) ? asked : `${root}/${asked}`)
  const isFolder = /[/\\]$/.test(to) || !!statSync(path, { throwIfNoEntry: false })?.isDirectory()
  const own = name.split(/[/\\]/).pop()
  if (isFolder) path = realPath(join(path, own))
  const rel = relative(root, path)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error(`save_to must be a file inside ${root} (the folder the agent was started in), not ${path}.`)
  if (kind(path) !== kind(own)) throw new Error(`${name} cannot be saved as ${path}: the file must ${extname(own) ? 'end in' : 'be named'} ${kind(own)}, and a folder must end in /.`)
  const replaced = existsSync(path)
  if (replaced && isFolder) {
    if (!readFileSync(path).equals(data)) throw new Error(`${path} is there already, with other content. Give the whole path of the file in save_to, to replace it or to save under another name.`)
    return { path, replaced }
  }
  mkdirSync(dirname(path), { recursive: true })
  if (isFolder) writeFileSync(path, data, { flag: 'wx' }) // fails when another agent was quicker
  else {
    // the old file goes only when the new one is whole, and keeps its content where it has another name
    const part = `${path}.${randomUUID()}.part`
    writeFileSync(part, '', { flag: 'wx' })
    try {
      writeFileSync(part, data)
      renameSync(part, path)
    } finally {
      rmSync(part, { force: true })
    }
  }
  return { path, replaced }
}
