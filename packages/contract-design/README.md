# @zarel-ai/contract-design

The `zarel-contract-design` skill — `SKILL.md`, `references/schema.json` and the offline validator
`scripts/validate.mjs` — published at the version of the
engine packages of the release that built it.

A repository that pins an engine version installs the skill of that version, so the validator and the
schema it teaches are the language the engine it runs accepts. Do not copy the skill: its validator,
schema and shape blocks are generated from the engine's source and go stale with the first change to the
language.

```
npm install --save-dev @zarel-ai/contract-design
# the skill is node_modules/@zarel-ai/contract-design/dist/{SKILL.md,references,scripts}
```

`npm run build` runs the generator (`generate-skill-shapes.ts` renders the shape blocks of `SKILL.md` from the schema) and lays the
skill out in `dist/`: `SKILL.md` from `skill/` (the one tracked file), `references/schema.json` from `@zarel-ai/contract/schema.json`, and
`scripts/` from `contract-validate`'s build; the skill is built from the public surface alone (`tests/the-skill-builds-from-the-public-surface.test.ts`); the validator bundle is written first by `contract-validate`'s build. No copy of the schema or the validator is tracked: `tests/the-package-is-the-skill-the-generators-emit.test.ts`
holds the laid-out skill equal to what those packages build for the commit.
