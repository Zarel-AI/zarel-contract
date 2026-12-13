// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * What `@zarel-ai/contract` promises a client, held against the package as built: ONE declared entry plus `./schema.json`, no wildcard
 * export, and a tarball that carries the engine's internals it needs (nothing in `dist` imports an `@zarel-ai` package, and the manifest
 * depends on none). Reads `dist`, which `npm run build -w @zarel-ai/contract` writes.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..');
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
    exports: Record<string, unknown>;
    dependencies: Record<string, string>;
    peerDependencies?: Record<string, string>;
};
const dist = (file: string): string => readFileSync(join(root, 'dist', file), 'utf8');

describe('@zarel-ai/contract', () => {
    it('declares one entry, its schema and its manifest, and no wildcard', () => {
        expect(Object.keys(manifest.exports)).toEqual(['.', './schema.json', './package.json']);
    });

    it('depends on no package of the engine, and its built output imports none', () => {
        expect(Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies }).filter((name) => name.startsWith('@zarel-ai/'))).toEqual([]);
        for (const file of ['index.js', 'index.mjs', 'index.d.ts', 'index.d.mts']) {
            expect(dist(file)).not.toMatch(/(?:from|require\(|import\()\s*['"]@zarel-ai\//);
        }
    });

    it('publishes the language\'s JSON Schema the model states', () => {
        expect(dist('schema.json')).toBe(readFileSync(join(root, '..', 'contract-model', 'dist', 'schema.json'), 'utf8'));
    });

    it('exports the names a client uses and answers them from the bundle', () => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- the built CommonJS entry is what a client's `require` reads
        const entry = require('../dist/index.js') as Record<string, unknown>;
        expect(Object.keys(entry).sort()).toEqual(
            ['CONTRACT_SECTION_NAMES', 'ContractParser', 'OPERATIONAL_ROOT_PREFIXES', 'SUPPORTED_LOCALES', 'WRITTEN_QUALIFIERS', 'actionsOfTransitions', 'asksAHuman',
                'checkFieldConstraints', 'checkVerbsOf', 'classifyOnPath', 'conditionsOfWhen', 'fieldConstraintChecker', 'fieldModelVisibility', 'getFieldType',
                'iterateGrants', 'localeFromFilename', 'onPathName', 'parseContractSemantic', 'qualifiersFor', 'replacesCarriedBy', 'resolveFieldOptions',
                'resolveReferenceDisplayField', 'sectionForRoot', 'selectAll', 'selectOnly', 'selectorOf', 'statementAction', 'statementQualifiers',
                'validateFieldConstraints', 'verbInputFields'].sort(),
        );
    });
});
