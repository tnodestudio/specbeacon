import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { ZodRawShape } from 'zod'

/** A problem to tell the agent about, in words. */
export class Fail extends Error {}

/** Where the read tools read from. */
export interface Design {
  url: string
  where: string
  index(): Promise<any>
  components(): Promise<any[]>
  tokens(): Promise<any[]>
  tokenFile(name: string): Promise<string | null>
  assets(): Promise<any[]>
  asset(name: string): Promise<Buffer | null>
  section(file: string, path: string): Promise<string | null>
  spec(file: string, frame: string): Promise<string | null>
}

/** A built studio as a design. `read` gives a file of the build (JSON parsed, text, or a Buffer), or null when the build does not have it. */
export function builtDesign(url: string, read: (path: string, as: 'json' | 'text' | 'buffer') => Promise<any>): Design

export function registerReadTools(
  server: McpServer,
  options: {
    open(args: Record<string, any>): Design | Promise<Design>
    inputs?: ZodRawShape
    frameAssets?(target: { file: string; frame: string }): Promise<CallToolResult>
    save?(to: string, name: string, data: Buffer): string
  },
): void
