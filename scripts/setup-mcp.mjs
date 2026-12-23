// `specbeacon setup-mcp`: registers the studio's MCP server in the workspace, so agents there get its tools
// (frames, specs, screenshots, components, tokens, typecheck). `specbeacon init` runs it.
//   .mcp.json                 Claude Code (project scope), and VS Code in a chat with the Copilot harness, which wants a type
//   .kiro/settings/mcp.json   Kiro (workspace)
//   opencode.json             opencode 2 (project config, mcp.servers); an existing opencode.jsonc is used instead when
//                             it is plain JSON (no comments or trailing commas)
// Other servers and settings in those files are kept. An existing "design-studio" entry is left alone unless --force.
// No secrets are written: local mode reads design/ and the dev server at STUDIO_URL.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { cli } from './cli-name.mjs'

export const SERVER = {
  command: 'specbeacon',
  args: ['mcp'],
  env: { STUDIO_URL: 'http://localhost:5173' },
}
const BY_HAND = `add the server by hand, see ${fileURLToPath(new URL('../docs/mcp-setup.md', import.meta.url))}`
const READ_TOOLS = ['read_design_link', 'get_overview', 'list_files', 'list_frames', 'list_flows', 'get_section', 'get_frame_spec', 'screenshot_frame', 'list_assets', 'list_components', 'list_tokens', 'get_token_file', 'check']
const mcpServers = (cfg) => (cfg.mcpServers ??= {})
const TARGETS = [
  { file: '.mcp.json', tool: 'Claude Code', entry: { type: 'stdio', ...SERVER }, servers: mcpServers },
  { file: join('.kiro', 'settings', 'mcp.json'), tool: 'Kiro', entry: { ...SERVER, autoApprove: READ_TOOLS }, servers: mcpServers },
  {
    file: 'opencode.json',
    alt: 'opencode.jsonc',
    tool: 'opencode',
    fresh: { $schema: 'https://opencode.ai/config.json' },
    entry: { type: 'local', command: [SERVER.command, ...SERVER.args], environment: SERVER.env },
    // opencode 2 puts servers under mcp.servers; opencode 1 put them straight under mcp, which 2 does not read
    servers: (cfg) => {
      if (cfg.mcp && Object.keys(cfg.mcp).some((k) => k !== 'servers' && k !== 'timeout')) return null
      return ((cfg.mcp ??= {}).servers ??= {})
    },
  },
]

/** Writes the configs; returns one line per file (what happened). */
export function setupMcp(workspace, { force = false } = {}) {
  const out = []
  for (const t of TARGETS) {
    const path = join(workspace, t.alt && !existsSync(join(workspace, t.file)) && existsSync(join(workspace, t.alt)) ? t.alt : t.file)
    const name = relative(workspace, path)
    let cfg = { ...t.fresh }
    if (existsSync(path)) {
      try {
        cfg = JSON.parse(readFileSync(path, 'utf8'))
      } catch {
        out.push(`${name}: not changed (it is not plain JSON; ${BY_HAND})`)
        continue
      }
    }
    const servers = t.servers(cfg)
    if (!servers) {
      out.push(`${name}: not changed (its "mcp" block is in an older ${t.tool} format; ${BY_HAND})`)
      continue
    }
    const had = servers['design-studio']
    if (had && !force) {
      out.push(`${name}: already has a "design-studio" server (${t.tool}); left as is (--force replaces it)`)
      continue
    }
    servers['design-studio'] = t.entry
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, JSON.stringify(cfg, null, 2) + '\n')
    out.push(`${name}: ${had ? 'replaced' : 'added'} the "design-studio" server (${t.tool})`)
  }
  return out
}

// run directly (not imported); pathToFileURL encodes spaces like import.meta.url does
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const workspace = process.argv[2]
  for (const l of setupMcp(workspace, { force: process.argv.includes('--force') })) console.log(`  ${l}`)
  console.log(`\nRestart the agent (or reconnect its MCP servers) to load the tools. Claude Code asks once to approve the project's server.\nOther agents (Cursor, VS Code, Codex): https://studio.tnodes.com/docs/agents. Keep ${cli()} dev running for screenshots.`)
}
