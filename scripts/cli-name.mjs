// The name a person typed for the command: `sb` when it was started by the sb bin (bin/sb.mjs), else `specbeacon`.
// bin/design-studio.mjs hands it to the scripts it starts in SPECBEACON_CALLED_AS.
// Text that names a command for a person is built with cli(); what an agent reads or is given to run (rules, templates, the
// MCP server, its setup line) says `specbeacon` as written, because `sb` is also Storybook's command; the MCP server drops the variable (studio-mcp.mjs).
export const CALLED_AS = 'SPECBEACON_CALLED_AS'

/** Subcommands, for telling a command from the product's name in text the hosted studio wrote. */
export const COMMANDS = ['init', 'dev', 'build', 'tokens', 'typecheck', 'check', 'deploy', 'publish', 'browse', 'status', 'login', 'logout', 'mcp', 'drift', 'setup-mcp', 'stack', 'update-rules', 'update']

/** The name to print in a hint, an error or a prompt a person reads. */
export const cli = () => (process.env[CALLED_AS] === 'sb' ? 'sb' : 'specbeacon')

/** An answer of the hosted studio, which says `specbeacon <command>`, with the name this command was called by. */
export const shown = (text) => (cli() === 'specbeacon' ? text : text.replace(new RegExp(`\\bspecbeacon(?= (?:${COMMANDS.join('|')})\\b)`, 'g'), cli()))
