// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The skill is built from the engine's PUBLIC surface alone, so it can leave this repository one day (decision 7 of the engine's
 * public-surface spec). What it is built from: this package's build and its generator (`generators/generate-skill-shapes.ts`, `generators/generate-vocabularies.ts`). Each import of an `@zarel-ai/*` package in them is `@zarel-ai/contract`, `@zarel-ai/contract-validate` or
 * `@zarel-ai/sdk`, at a subpath that package DECLARES in its `exports` — never `core`, never a package's `src` by path.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const PACKAGE = resolve(__dirname, '..');
const PUBLIC = ['@zarel-ai/contract', '@zarel-ai/contract-validate', '@zarel-ai/sdk'];
const BUILT_FROM = [
    'build.mjs',
    'generators/skill-shapes.ts',
    'generators/generate-skill-shapes.ts',
    'generators/generate-vocabularies.ts',
];

/** Every module specifier a file imports, requires or resolves. */
export function specifiersOf(text: string): string[] {
    const found = [...text.matchAll(/(?:\bfrom\s+|\bimport\s*\(\s*|\brequire(?:\.resolve)?\s*\(\s*)['"]([^'"]+)['"]/g)].map((m) => m[1] ?? '');
    return found.concat([...text.matchAll(/^\s*import\s+['"]([^'"]+)['"]/gm)].map((m) => m[1] ?? ''));
}

const exportsOf = (name: string): string[] => Object.keys((JSON.parse(readFileSync(require.resolve(`${name}/package.json`), 'utf8')) as { exports: Record<string, unknown> }).exports);

describe('the skill is built from the public surface', () => {
    it('reads each of its build inputs', () => {
        for (const file of BUILT_FROM) expect(readFileSync(join(PACKAGE, file), 'utf8').length).toBeGreaterThan(0);
    });

    it.each(BUILT_FROM)('%s imports an engine package only at a declared subpath of a public one', (file) => {
        const bad: string[] = [];
        for (const spec of specifiersOf(readFileSync(join(PACKAGE, file), 'utf8'))) {
            if (spec.startsWith('.')) {
                // A path into another package's source is not the surface; this package's own folder is.
                const target = resolve(PACKAGE, file, '..', spec);
                const ownFolder = target.startsWith(PACKAGE);
                if (!ownFolder) bad.push(`${spec} reaches a path outside the skill`);
                continue;
            }
            if (!spec.startsWith('@zarel-ai/')) continue;
            const name = PUBLIC.find((p) => spec === p || spec.startsWith(`${p}/`));
            if (name === undefined) { bad.push(`${spec} is not a public package`); continue; }
            const subpath = spec === name ? '.' : `.${spec.slice(name.length)}`;
            if (!exportsOf(name).includes(subpath)) bad.push(`${spec} is no subpath ${name} declares`);
        }
        expect(bad).toEqual([]);
    });

    it('judges what it should: the instrument refuses an internal import', () => {
        const sample = ['import { ownValue } from \'@zarel-ai/core\';', 'const x = require.resolve(\'@zarel-ai/contract/schema.json\');'].join('\n');
        expect(specifiersOf(sample)).toEqual(['@zarel-ai/core', '@zarel-ai/contract/schema.json']);
        expect(exportsOf('@zarel-ai/contract')).toContain('./schema.json');
        expect(exportsOf('@zarel-ai/contract')).not.toContain('./authoring/not-a-subpath');
    });
});
