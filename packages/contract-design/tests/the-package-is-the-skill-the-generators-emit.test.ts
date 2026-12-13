// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * What `@zarel-ai/contract-design` ships is the skill its generators emit for this commit.
 *
 * Zarel-AI/zarel-cloud cannot copy the skill (a copy goes stale with the first change to the language), so the
 * skill is a package of its own, at its own version. This holds, for the laid-out package:
 *   1. it holds exactly `SKILL.md`, `references/schema.json`, `scripts/validate.mjs` and `scripts/THIRD-PARTY-NOTICES.txt`;
 *   2. `references/schema.json` is the schema `@zarel-ai/contract` publishes (`@zarel-ai/contract/schema.json`);
 *   3. `scripts/validate.mjs` and its notices are the ones `contract-validate`'s build bundles (`dist/skill/`), which nothing tracks;
 *   4. `SKILL.md` is the tracked file, whose shape blocks this package's `skill-shapes.test.ts` holds to the
 *      generator, so the package equals it byte for byte.
 * It needs the engine built (`npm run build:all`).
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const PACKAGE = resolve(__dirname, '..');
const SKILL_DIR = resolve(PACKAGE, 'skill');
const VALIDATE_PACKAGE = dirname(require.resolve('@zarel-ai/contract-validate/package.json'));
// What `contract-validate`'s build bundles, in its `dist/`: the output the build cache and the build order cover.
const BUNDLED_VALIDATOR = join(VALIDATE_PACKAGE, 'dist', 'skill');

function filesUnder(dir: string, prefix = ''): string[] {
    return readdirSync(join(dir, prefix), { withFileTypes: true })
        .flatMap((e) => (e.isDirectory() ? filesUnder(dir, join(prefix, e.name)) : [join(prefix, e.name)]))
        .sort();
}

describe('the published skill is what the generators emit', () => {
    let staged: string;

    beforeAll(() => {
        staged = mkdtempSync(join(tmpdir(), 'skill-package-'));
        const run = spawnSync('node', ['build.mjs', '--no-generate', '--out', staged], { cwd: PACKAGE, encoding: 'utf8' });
        expect({ status: run.status, stderr: run.stderr }).toEqual({ status: 0, stderr: '' });
    }, 120_000);
    afterAll(() => rmSync(staged, { recursive: true, force: true }));

    it('holds the skill\'s four files and nothing else', () => {
        expect(filesUnder(staged)).toEqual([
            'SKILL.md',
            'references/schema.json',
            'scripts/THIRD-PARTY-NOTICES.txt',
            'scripts/validate.mjs',
        ]);
    });

    it('holds the schema the contract package publishes', () => {
        const published = readFileSync(require.resolve('@zarel-ai/contract/schema.json'), 'utf8');
        expect(readFileSync(join(staged, 'references/schema.json'), 'utf8')).toBe(published);
    });

    it('holds the validator and notices contract-validate builds, and the tracked SKILL.md', () => {
        for (const file of ['validate.mjs', 'THIRD-PARTY-NOTICES.txt']) {
            expect(readFileSync(join(staged, 'scripts', file), 'utf8')).toBe(readFileSync(join(BUNDLED_VALIDATOR, file), 'utf8'));
        }
        expect(readFileSync(join(staged, 'SKILL.md'), 'utf8')).toBe(readFileSync(join(SKILL_DIR, 'SKILL.md'), 'utf8'));
    });

    it('source holds only SKILL.md, the one file written by hand', () => {
        expect(filesUnder(SKILL_DIR)).toEqual(['SKILL.md']);
    });
});
