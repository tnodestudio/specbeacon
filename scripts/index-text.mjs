// What a spec index (spec/index.json) reads as, without the project on disk. Imported by read-tools.mjs, which also
// runs in a Cloudflare Worker: no node: modules here.
import { sectionMarkdown } from './sections.mjs'

export const TOKEN_FILES = ['tokens.css', 'tailwind.css', 'tokens.ts', 'tokens.native.ts', 'tokens.dart', 'tokens.swift', 'tokens.email.json']

/** Section markdown from an index (frames get their notes from index.notes). */
export function sectionSpec(index, fileId, path, origin = '') {
  const withNotes = { ...index, frames: index.frames.map((f) => ({ ...f, notes: index.notes?.[f.id] })) }
  return sectionMarkdown(withNotes, fileId, path, origin)
}

/** The stack as lines for agents ("react-native: framework expo@58.1.3, navigation @react-navigation/native@7.5.3"). */
export function stackLines(stack, targets) {
  return targets.filter((t) => stack[t]).map((t) => `${t}: ${Object.entries(stack[t]).map(([job, e]) => `${job} ${e}`).join(', ')}`)
}
