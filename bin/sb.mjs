#!/usr/bin/env node
// `sb`, short for `specbeacon`: the same command. It has a bin entry of its own so that hints and help can say `sb`
// wherever npm starts it from, a symlink or a Windows shim.
globalThis.specbeaconCalledAs = 'sb'
await import('./design-studio.mjs')
