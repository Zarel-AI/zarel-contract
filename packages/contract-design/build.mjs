// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Build `@zarel-ai/contract-design`: the `zarel-contract-design` skill, laid out in `dist/skills/zarel-contract-design/`
 * the way a skill directory is read (`SKILL.md`, `references/`, `scripts/`). That is a place `npx skills sync` finds in an
 * installed package (`dist/skills/<name>/SKILL.md`), which is how a repository installs the skill for any agent, at the
 * version of the package it pins. `dist/SKILL.md` is not found by it.
 *
 * The skill's source (`skill/`) holds only `SKILL.template.md`, the one file written by hand, and not named `SKILL.md` so
 * that no installer reading this repository's git tree finds an incomplete skill here. Everything else is a build
 * output that is never tracked, each from the one package that states it:
 *   - `references/schema.json`: the schema `@zarel-ai/contract` publishes (`@zarel-ai/contract/schema.json`);
 *   - `references/vocabularies.md`: every closed vocabulary of that schema with all its values, written by
 *     `generators/generate-vocabularies.ts`, so the next value the language gains is in the skill with no edit of its prose;
 *   - `scripts/validate.mjs` and `scripts/THIRD-PARTY-NOTICES.txt`: `contract-validate`'s own `build`
 *     (`esbuild.mjs`, into its `dist/skill/`), which `build:functional` runs before this package;
 *   - the shape blocks of `SKILL.template.md`, rewritten in place by `generators/generate-skill-shapes.ts`: they sit
 *     inside the hand-written prose, so the file must be readable before any build, and
 *     `tests/skill-shapes.test.ts` holds them to the generator.
 * So a consumer's skill is the one this commit's engine emits.
 *
 * Usage: node build.mjs [--out <dir>] [--no-generate]
 *   --out          the build output root (default `dist`); the skill is `<dir>/skills/zarel-contract-design/`.
 *   --no-generate  do not rewrite the template's shape blocks (the test's staging). The vocabularies file is written either way:
 *                  nothing tracks it.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const SKILL_DIR = resolve(here, 'skill');
const require = createRequire(import.meta.url);
// The validator `contract-validate`'s build bundles; found through that package, wherever the install put it.
const VALIDATOR_DIR = resolve(dirname(require.resolve('@zarel-ai/contract-validate/package.json')), 'dist', 'skill');

const args = process.argv.slice(2);
const outIndex = args.indexOf('--out');
const root = resolve(here, outIndex >= 0 ? args[outIndex + 1] : 'dist');
const out = resolve(root, 'skills', 'zarel-contract-design');

if (!args.includes('--no-generate')) {
    execFileSync('npx', ['tsx', resolve(here, 'generators', 'generate-skill-shapes.ts')], { cwd: here, stdio: 'inherit' });
}

rmSync(root, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(resolve(SKILL_DIR, 'SKILL.template.md'), resolve(out, 'SKILL.md'));
mkdirSync(resolve(out, 'references'));
cpSync(require.resolve('@zarel-ai/contract/schema.json'), resolve(out, 'references', 'schema.json'));
execFileSync('npx', ['tsx', resolve(here, 'generators', 'generate-vocabularies.ts'), resolve(out, 'references', 'vocabularies.md')], { cwd: here, stdio: 'inherit' });
mkdirSync(resolve(out, 'scripts'));
cpSync(resolve(VALIDATOR_DIR, 'validate.mjs'), resolve(out, 'scripts', 'validate.mjs'));
cpSync(resolve(VALIDATOR_DIR, 'THIRD-PARTY-NOTICES.txt'), resolve(out, 'scripts', 'THIRD-PARTY-NOTICES.txt'));
console.log(`Laid the contract-design skill out in ${out}`);
