export const ALL: string
export function declarations(src: string): { decls: Map<string, string>; exports: Map<string, string>; prelude: string }
export function bindings(src: string, file: string, dir: string): { from: string | null; imported: string; local: string | null; reexport?: string }[]
export function createActivity(dir: string): {
  /** Reads `file` again (added, changed or deleted) and returns the ids of the frames the edit touched. */
  change(file: string, frames: () => { id: string; source: string; title?: string; decl?: string }[]): string[]
}
