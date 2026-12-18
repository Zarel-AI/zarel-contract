// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * FR-019 (spec 20261216-200929-contract-provenance, research R11.3): `metadata.version` was accepted and
 * dropped. Nothing stored it, nothing exported it, and the reference said it was "stored on the tenant
 * row". A contract's version is the one its publication makes (`contract_version`, the version hash),
 * so the key is deleted and a document carrying it is REFUSED at parse (`metadata` is `.strict()`).
 */
import { ContractParser, EntitySerializer } from '@zarel-ai/contract-model/authoring';

const doc = (metadata: string[]): string => [
    'spec_version: "1.0"', 'metadata:', ...metadata, 'roles:', '  - name: admin',
].join('\n');

describe('metadata declares no version', () => {
    it('refuses `metadata.version`, naming the key', () => {
        expect(() => ContractParser.parse(doc(['  name: versioned', '  version: "2.0"']))).toThrow(/version/);
    });

    it('parses the same document without it (the control)', () => {
        expect(() => ContractParser.parse(doc(['  name: versioned']))).not.toThrow();
    });

    it('an export writes no `metadata.version`, and its `spec_version` is the grammar, never a metadata value', () => {
        const yaml = EntitySerializer.toYAMLMultiple([], { name: 'versioned', domain: 'support' });
        expect(yaml).toMatch(/^spec_version: "1\.0"$/m);
        expect(ContractParser.parse(yaml).metadata).toEqual({ name: 'versioned', domain: 'support' });
    });
});
