// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Build `@zarel-ai/contract-design`: the `zarel-contract-design` skill, laid out in `dist/` the way a skill
 * directory is read (`SKILL.md`, `references/`, `scripts/`).
 *
 * The skill's source (`skill/`) holds only `SKILL.md`, the one file written by hand. Everything else is a build
 * output that is never tracked, each from the one package that states it:
 *   - `references/schema.json`: the schema `@zarel-ai/contract` publishes (`@zarel-ai/contract/schema.json`);
 *   - `scripts/validate.mjs` and `scripts/THIRD-PARTY-NOTICES.txt`: `contract-validate`'s own `build`
 *     (`esbuild.mjs`, into its `dist/skill/`), which `build:functional` runs before this package;
 *   - the shape blocks of `SKILL.md`, rewritten in place by `generators/generate-skill-shapes.ts`: they sit
 *     inside the hand-written prose, so the file must be readable before any build, and
 *     `tests/skill-shapes.test.ts` holds them to the generator.
 * So a consumer's skill is the one this commit's engine emits.
 *
 * Usage: node build.mjs [--out <dir>] [--no-generate]
 *   --out          where to lay the skill out (default `dist`).
 *   --no-generate  do not rewrite `SKILL.md`'s shape blocks (the test's staging).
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
const out = resolve(here, outIndex >= 0 ? args[outIndex + 1] : 'dist');

if (!args.includes('--no-generate')) {
    execFileSync('npx', ['tsx', resolve(here, 'generators', 'generate-skill-shapes.ts')], { cwd: here, stdio: 'inherit' });
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(resolve(SKILL_DIR, 'SKILL.md'), resolve(out, 'SKILL.md'));
mkdirSync(resolve(out, 'references'));
cpSync(require.resolve('@zarel-ai/contract/schema.json'), resolve(out, 'references', 'schema.json'));
mkdirSync(resolve(out, 'scripts'));
cpSync(resolve(VALIDATOR_DIR, 'validate.mjs'), resolve(out, 'scripts', 'validate.mjs'));
cpSync(resolve(VALIDATOR_DIR, 'THIRD-PARTY-NOTICES.txt'), resolve(out, 'scripts', 'THIRD-PARTY-NOTICES.txt'));
console.log(`Laid the contract-design skill out in ${out}`);
