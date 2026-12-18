// Dev helper: put PNGs side by side (top aligned, 20px apart, light grey ground) for visual review.
// Usage: node scripts/tile-png.mjs out.png a.png b.png ... [--max-h 1000] (taller images are cropped)
import { PNG } from 'pngjs'
import { readFileSync, writeFileSync } from 'node:fs'
const args = process.argv.slice(2)
const maxH = args.includes('--max-h') ? Number(args.splice(args.indexOf('--max-h'), 2)[1]) : Infinity
const [out, ...files] = args
const imgs = files.map((f) => PNG.sync.read(readFileSync(f)))
const gap = 20
const W = imgs.reduce((s, p) => s + p.width, 0) + gap * (imgs.length + 1)
const H = Math.min(maxH, Math.max(...imgs.map((p) => p.height))) + gap * 2
const o = new PNG({ width: W, height: H })
for (let i = 0; i < o.data.length; i += 4) o.data.set([236, 238, 240, 255], i)
let x = gap
for (const p of imgs) {
  for (let y = 0; y < Math.min(p.height, H - gap * 2); y++)
    for (let xx = 0; xx < p.width; xx++) {
      const s = (y * p.width + xx) * 4, d = ((y + gap) * W + x + xx) * 4, a = p.data[s + 3] / 255
      for (let k = 0; k < 3; k++) o.data[d + k] = Math.round(p.data[s + k] * a + o.data[d + k] * (1 - a))
    }
  x += p.width + gap
}
writeFileSync(out, PNG.sync.write(o))
