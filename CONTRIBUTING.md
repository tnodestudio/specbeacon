# Contributing

Bug reports and small pull requests are welcome. For anything larger, such as a new command, a new target or another way
of working on the canvas, open an issue first, so that we agree on it before you build it.

This repository is the `sb` tool. The hosted tnodes studio is not in it: write to hello@tnodes.com about that.
Report a security problem privately, never in an issue: [SECURITY.md](SECURITY.md).

## Set up

```
npm install
npm link                      # gives specbeacon and sb from this clone
cd <an empty folder> && sb init "Try" && sb dev
```

[AGENTS.md](AGENTS.md) describes the code, and [CLAUDE.md](CLAUDE.md) lists the commands, the style and the usual pitfalls.

## Before you open a pull request

Run what CI runs, from the root of the repository:

```
git ls-files 'bin/*.mjs' 'scripts/*.mjs' | xargs -n 1 node --check
npm test
R="$PWD"; (cd "$(mktemp -d)" && node "$R/bin/design-studio.mjs" init Check < /dev/null && node "$R/bin/design-studio.mjs" typecheck)
```

Some tests need Chrome or Chromium, and skip without it. On your first pull request the checks wait until a maintainer
starts them.

**Every merge to `main` releases to npm.** So keep a pull request to one change, and write its commit messages for the
people who will read them in [RELEASE.md](RELEASE.md): `fix: …`, `feat: …` ([which does what](README.md#releasing)).
CI writes the version and `RELEASE.md`; leave both alone.

What you contribute is under the [MIT license](LICENSE), like the rest.
