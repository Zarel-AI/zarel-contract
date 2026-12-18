// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * What `@zarel-ai/contract-design` ships is the skill its generators emit for this commit.
 *
 * Zarel-AI/zarel-cloud cannot copy the skill (a copy goes stale with the first change to the language), so the
 * skill is a package of its own, at its own version, which `npx skills sync` links into a project from
 * `dist/skills/zarel-contract-design/`. This holds, for the laid-out package:
 *   1. it holds exactly `SKILL.md`, `references/schema.json`, `references/vocabularies.md`, `scripts/validate.mjs` and `scripts/THIRD-PARTY-NOTICES.txt`, in that directory;
 *   2. `references/schema.json` is the schema `@zarel-ai/contract` publishes (`@zarel-ai/contract/schema.json`);
 *   3. `scripts/validate.mjs` and its notices are the ones `contract-validate`'s build bundles (`dist/skill/`), which nothing tracks;
 *   4. `SKILL.md` is the tracked `skill/SKILL.template.md`, whose shape blocks this package's `skill-shapes.test.ts` holds to the
 *      generator, so the package equals it byte for byte.
 * It needs the engine built (`npm run build:all`).
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { extractVocabularies, renderVocabularies } from '../generators/skill-shapes';

const PACKAGE = resolve(__dirname, '..');
const SKILL_DIR = resolve(PACKAGE, 'skill');
const TEMPLATE = join(SKILL_DIR, 'SKILL.template.md');
// Where an installer finds the skill in the package: `skills sync` reads `dist/skills/<name>/SKILL.md` of an installed package.
const INSTALLED_AS = join('skills', 'zarel-contract-design');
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
    let skill: string;

    beforeAll(() => {
        staged = mkdtempSync(join(tmpdir(), 'skill-package-'));
        const run = spawnSync('node', ['build.mjs', '--no-generate', '--out', staged], { cwd: PACKAGE, encoding: 'utf8' });
        expect({ status: run.status, stderr: run.stderr }).toEqual({ status: 0, stderr: '' });
        skill = join(staged, INSTALLED_AS);
    }, 120_000);
    afterAll(() => rmSync(staged, { recursive: true, force: true }));

    it('holds the skill\'s five files, in the one directory an installer reads, and nothing else', () => {
        expect(filesUnder(staged)).toEqual([
            join(INSTALLED_AS, 'SKILL.md'),
            join(INSTALLED_AS, 'references/schema.json'),
            join(INSTALLED_AS, 'references/vocabularies.md'),
            join(INSTALLED_AS, 'scripts/THIRD-PARTY-NOTICES.txt'),
            join(INSTALLED_AS, 'scripts/validate.mjs'),
        ]);
    });

    it('holds the schema the contract package publishes', () => {
        const published = readFileSync(require.resolve('@zarel-ai/contract/schema.json'), 'utf8');
        expect(readFileSync(join(skill, 'references/schema.json'), 'utf8')).toBe(published);
    });

    it('holds the vocabularies the generator renders from that schema', () => {
        const published = JSON.parse(readFileSync(require.resolve('@zarel-ai/contract/schema.json'), 'utf8')) as Parameters<typeof extractVocabularies>[0];
        expect(readFileSync(join(skill, 'references/vocabularies.md'), 'utf8')).toBe(renderVocabularies(extractVocabularies(published)));
    });

    it('holds the validator and notices contract-validate builds, and the tracked SKILL.md', () => {
        for (const file of ['validate.mjs', 'THIRD-PARTY-NOTICES.txt']) {
            expect(readFileSync(join(skill, 'scripts', file), 'utf8')).toBe(readFileSync(join(BUNDLED_VALIDATOR, file), 'utf8'));
        }
        expect(readFileSync(join(skill, 'SKILL.md'), 'utf8')).toBe(readFileSync(TEMPLATE, 'utf8'));
    });

    it('source holds only the template, the one file written by hand', () => {
        expect(filesUnder(SKILL_DIR)).toEqual(['SKILL.template.md']);
    });

    it('names the skill as the directory it is installed under', () => {
        const name = /^name:\s*(\S+)\s*$/m.exec(readFileSync(join(skill, 'SKILL.md'), 'utf8'))?.[1];
        expect(name).toBe('zarel-contract-design');
    });

    it('is the only SKILL.md an installer can find in the package, so no git installer reads an incomplete one', () => {
        const everywhere = [...filesUnder(staged), ...filesUnder(PACKAGE).filter((f) => !f.startsWith('node_modules') && !f.startsWith('dist'))];
        expect(everywhere.filter((f) => f.endsWith('SKILL.md'))).toEqual([join(INSTALLED_AS, 'SKILL.md')]);
    });
});
