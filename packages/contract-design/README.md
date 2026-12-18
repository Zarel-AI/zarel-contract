# @zarel-ai/contract-design

The `zarel-contract-design` skill — `SKILL.md`, `references/schema.json`, `references/vocabularies.md` and the offline validator
`scripts/validate.mjs` — published at the version of the
engine packages of the release that built it.

A repository that pins an engine version installs the skill of that version, so the validator and the
schema it teaches are the language the engine it runs accepts. Do not copy the skill: its validator,
schema and shape blocks are generated from the engine's source and go stale with the first change to the
language.

## Install it, for any agent

The skill follows the open [Agent Skills](https://agentskills.io) standard, and the standard installer
([`skills`](https://github.com/vercel-labs/skills)) links it into the directories each agent reads. This package is the one
way to get it: the version you install is the version you get, and `npm` pins it the way it pins `@zarel-ai/contract`.

```
npm install --save-dev --save-exact @zarel-ai/contract-design@<the engine's version> skills@1.11.0
npx skills sync -y -a claude-code -a codex -a gemini-cli -a cursor -a github-copilot
```

- **Pin.** The package version is the engine's (`@zarel-ai/contract`'s). `--save-exact` keeps `package.json` and `package-lock.json` on it.
  An upgrade of the engine is an upgrade of this package: `npm install --save-dev --save-exact @zarel-ai/contract-design@<new>` and `npx skills sync -y`.
- **Where it lands.** `.agents/skills/zarel-contract-design` is read by Codex, Gemini CLI, Cursor and GitHub Copilot, and
  `.claude/skills/zarel-contract-design` (a link to it) by Claude Code. Both are links into `node_modules`; pass `--copy` for an agent that does not follow links.
  `-g` is not for this: the link would point at one project's `node_modules`.
- **What to commit.** `package.json`, `package-lock.json` and `skills-lock.json` (the skill's name, the package version it came from and a hash of its files).
  `sync` writes the links into `.gitignore`, so they are not committed: run `npx skills sync -y` after `npm install` (as a `prepare` script, say), and
  in CI `npx skills sync --frozen-lockfile`, which exits 1 when the installed skill differs from the one `skills-lock.json` recorded.
- **Not from git.** `npx skills add Zarel-AI/zarel-contract` finds no skill: the repository tracks only the skill's template
  (`skill/SKILL.template.md`), whose `references/` and `scripts/` are build outputs. The installer reads a git ref as `owner/repo#<ref>`; `owner/repo@<ref>`
  pins only a ref that looks like a version, and otherwise installs the default branch without saying so.
- **Do not link `node_modules/@zarel-ai/contract-design/dist` into `.claude/skills/` by hand**: that reads only for Claude Code, and `dist/` is not the skill (the skill is `dist/skills/zarel-contract-design/`).

## Build

`npm run build` runs the generator (`generate-skill-shapes.ts` renders the shape blocks of `skill/SKILL.template.md` from the schema) and lays the
skill out in `dist/skills/zarel-contract-design/`, where `skills sync` finds it in an installed package: `SKILL.md` from `skill/` (the one tracked file, named
`SKILL.template.md` so that no installer reading this repository finds an incomplete skill), `references/schema.json` from `@zarel-ai/contract/schema.json`, `references/vocabularies.md` (every closed vocabulary of that schema with all its values, written by `generate-vocabularies.ts`), and
`scripts/` from `contract-validate`'s build; the skill is built from the public surface alone (`tests/the-skill-builds-from-the-public-surface.test.ts`); the validator bundle is written first by `contract-validate`'s build. No copy of the schema or the validator is tracked: `tests/the-package-is-the-skill-the-generators-emit.test.ts`
holds the laid-out skill equal to what those packages build for the commit, and holds it to the one `SKILL.md` an installer can find.
