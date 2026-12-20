// `specbeacon check --fix`: writes a frame's real height into its entry in the source. Only where the entry is an
// object with its own `id: '<id>'` and `height: <number>`; a height that a helper or a shared constant sets belongs to
// other frames too, so those are left to a person.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const sources = (d) =>
  readdirSync(d, { withFileTypes: true }).flatMap((e) => {
    if (e.name.startsWith('.') || e.name === 'node_modules' || e.name === 'generated') return []
    return e.isDirectory() ? sources(join(d, e.name)) : /\.tsx?$/.test(e.name) ? [join(d, e.name)] : []
  })

/** Sets the heights ({ id: height }) that the source states as numbers. Returns the ids it changed. */
export async function fixHeights(dir, heights) {
  const { default: ts } = await import('typescript')
  const fixed = []
  for (const file of sources(dir)) {
    const text = readFileSync(file, 'utf8')
    if (!Object.keys(heights).some((id) => text.includes(id))) continue
    const edits = []
    const visit = (node) => {
      if (ts.isObjectLiteralExpression(node)) {
        const value = (name) => node.properties.find((p) => ts.isPropertyAssignment(p) && p.name.getText(source).replace(/['"]/g, '') === name)?.initializer
        const [id, height] = [value('id'), value('height')]
        if (id && height && ts.isStringLiteralLike(id) && ts.isNumericLiteral(height) && Object.hasOwn(heights, id.text)) edits.push({ id: id.text, start: height.getStart(source), end: height.getEnd() })
      }
      ts.forEachChild(node, visit)
    }
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
    visit(source)
    if (!edits.length) continue
    writeFileSync(file, edits.sort((a, b) => b.start - a.start).reduce((t, e) => t.slice(0, e.start) + heights[e.id] + t.slice(e.end), text))
    fixed.push(...edits.map((e) => e.id))
  }
  return fixed
}
