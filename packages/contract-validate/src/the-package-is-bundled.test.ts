// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `@zarel-ai/contract-validate` is bundled: its tarball carries the engine's packages it is made of and depends on none of them, so a
 * client installs it with `zod`, `yaml` and the temporal polyfill alone. Reads `dist`, which `npm run build -w @zarel-ai/contract-validate` writes.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..');
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
    dependencies: Record<string, string>;
    peerDependencies?: Record<string, string>;
    exports: Record<string, unknown>;
};

describe('@zarel-ai/contract-validate as a package', () => {
    it('depends on no package of the engine', () => {
        expect(Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies }).filter((name) => name.startsWith('@zarel-ai/'))).toEqual([]);
    });

    it('declares its entry and nothing below it', () => {
        expect(Object.keys(manifest.exports)).toEqual(['.', './package.json']);
    });

    it('built output imports no package of the engine', () => {
        for (const file of ['index.js', 'index.mjs', 'index.d.ts', 'index.d.mts']) {
            expect(readFileSync(join(root, 'dist', file), 'utf8')).not.toMatch(/(?:from|require\(|import\()\s*['"]@zarel-ai\//);
        }
    });
});
