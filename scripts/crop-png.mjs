import { PNG } from 'pngjs'; import { readFileSync, writeFileSync } from 'node:fs'
const [src, out, y0, h] = process.argv.slice(2); const p = PNG.sync.read(readFileSync(src))
const H = Math.min(Number(h), p.height - Number(y0)); const o = new PNG({ width: p.width, height: H })
for (let y = 0; y < H; y++) p.data.copy(o.data, y * p.width * 4, (y + Number(y0)) * p.width * 4, (y + Number(y0) + 1) * p.width * 4)
writeFileSync(out, PNG.sync.write(o))
