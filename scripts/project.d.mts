export const ROOT: string
export function activeProject(): string
export function projectDir(name?: string): string
export function workspaceRoot(): string
export function outDir(): string
export function findWorkspaceProject(from?: string): string | null
export function deployTarget(): string
export function pascal(s: string): string
export const TARGETS: string[]
export const DEFAULT_TARGETS: string[]
export function projectSettings(dir?: string): { title: string; prefix: string; dart: string; deploy: string; publish?: string; targets: string[] }
export function projectIcon(dir?: string): { file: string; type: string; problem?: string }
export const MODULES: string
export function resolveDep(pkg: string, file: string): string
export function cacheDir(dir?: string): string
export function viteConfig(dir?: string): string
export function deployStateFile(): string
export function targetsInUse(projectTs: string, fallback: string[]): string[]
export function targetsInUseIn(dir: string): string[]
