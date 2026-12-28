// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The tenant's API keys are the section `identity/keys`: a key a tenant issues is granted as
 * `<domain>/keys`. The path the section had, `api_keys`, is refused at parse naming the section's path,
 * whatever it grants, and `identity/keys` is read as the section by every reader of an on-path: it is
 * neither the `identity` section nor the runtime resource `identity/codes`, and no family's on-path
 * starts with `identity/`, so no declared name can spell it.
 *
 * Contract-package-only (no DB).
 */
import {
    AUTHORIZATION_PATH_TEMPLATES,
    CONTRACT_SECTION_NAMES,
    OPERATIONAL_ROOT_PREFIXES,
    RENAMED_SECTION_PATHS,
    classifyOnPath,
    onPathName,
    onPathToPublishedPath,
    publishedPathToOnPath,
    renamedSectionGuidance,
} from '@zarel-ai/contract-model/authoring/schemas';
import { ContractParser } from '../src/authoring';
import { AuthorizationSchema } from '../src/parser/authorization-schemas';
import { SECTIONS_NO_ROOT_DECLARES } from '../src/parser/section-for-root';

const SECTIONS: ReadonlyArray<string> = CONTRACT_SECTION_NAMES;

const messagesOf = (input: unknown): string[] => {
    const result = AuthorizationSchema.safeParse(input);
    return result.success ? [] : result.error.issues.map((issue) => issue.message);
};

const grantOn = (on: string, action: string): unknown => [{ role: 'admin', grants: [{ on, actions: [{ [action]: {} }] }] }];

const REFUSAL = '\'api_keys\' is no section of the contract (ADR-0157): grant on `identity/keys`.';

describe('the section of the tenant\'s API keys is `identity/keys`', () => {
    it('is a contract section, granted by the section verbs and naming nothing declared', () => {
        expect(SECTIONS).toContain('identity/keys');
        expect(classifyOnPath('identity/keys')).toBe('config');
        expect(onPathName('identity/keys')).toBeUndefined();
        expect(messagesOf([{ role: 'admin', grants: [{ on: 'identity/keys', actions: [{ read: {} }, { update: {} }] }] }])).toEqual([]);
    });

    it('holds no section under the path it had', () => {
        expect(SECTIONS).not.toContain('api_keys');
        expect(classifyOnPath('api_keys')).toBeNull();
    });

    it('is declared by no root of the document', () => {
        expect(Object.keys(SECTIONS_NO_ROOT_DECLARES)).toContain('identity/keys');
    });

    it('is a section of its own beside `identity`, and neither is the runtime resource `identity/codes`', () => {
        expect(classifyOnPath('identity')).toBe('config');
        expect(classifyOnPath('identity/codes')).toBe('runtime');
        // A section verb the runtime resource does not take is refused there and admitted here.
        expect(messagesOf(grantOn('identity/keys', 'update'))).toEqual([]);
        expect(messagesOf(grantOn('identity/codes', 'update'))).not.toEqual([]);
    });

    it('is spelled by no family\'s on-path, so no declared name reads as it', () => {
        for (const prefix of Object.values(OPERATIONAL_ROOT_PREFIXES)) {
            expect('identity/keys'.startsWith(prefix)).toBe(false);
        }
        expect(classifyOnPath('identity/anything')).toBeNull();
    });

    it('is published at its own item path, and read back from it', () => {
        const template = AUTHORIZATION_PATH_TEMPLATES.find((candidate) => candidate.onPath === 'identity/keys');
        expect(template).toMatchObject({ kind: 'config', path: '/contract/authorization/{role}/identity/keys', isDynamic: false });
        expect(onPathToPublishedPath('admin', 'identity/keys')).toBe('/contract/authorization/admin/identity/keys');
        expect(publishedPathToOnPath(['identity', 'keys'])).toBe('identity/keys');
        expect(publishedPathToOnPath(['api-keys'])).toBeNull();
        expect(publishedPathToOnPath(['api_keys'])).toBeNull();
    });
});

describe('a grant on the path the section had is told the section\'s path', () => {
    it.each(['read', 'update', 'approve', 'use'])('refuses `%s` on `api_keys`, naming `identity/keys`', (action) => {
        expect(messagesOf(grantOn('api_keys', action))).toEqual([REFUSAL]);
    });

    it('refuses it once, on the grant\'s `on`, and judges none of its statements', () => {
        const result = AuthorizationSchema.safeParse([{
            role: 'admin',
            grants: [{ on: 'api_keys', actions: [{ read: {} }, { read: {} }, { execute: {} }] }],
        }]);
        expect(result.success).toBe(false);
        expect(result.success ? [] : result.error.issues.map((issue) => ({ path: issue.path, message: issue.message })))
            .toEqual([{ path: [0, 'grants', 0, 'on'], message: REFUSAL }]);
    });

    it('refuses a contract that states it, at parse, and takes the same contract granting on the section', () => {
        const document = [
            'spec_version: "1.0"',
            'metadata:',
            '  name: test-tenant-keys',
            'roles:',
            '  - name: admin',
            'entities:',
            '  - name: notes',
            '    fields:',
            '      - name: title',
            '        type: string',
            'authorization:',
            '  - role: admin',
            '    grants:',
            '      - on: api_keys',
            '        actions:',
            '          - read: {}',
        ].join('\n');
        expect(() => ContractParser.parse(document)).toThrow(/'api_keys' is no section of the contract \(ADR-0157\): grant on `identity\/keys`\./);
        expect(() => ContractParser.parse(document.replace('on: api_keys', 'on: identity/keys'))).not.toThrow();
    });

    it('names its successor, which is a section, and is itself none', () => {
        expect(RENAMED_SECTION_PATHS['api_keys']).toBe('identity/keys');
        expect(renamedSectionGuidance('api_keys')).toBe(REFUSAL);
        expect(renamedSectionGuidance('identity/keys')).toBeUndefined();
        expect(renamedSectionGuidance('identity')).toBeUndefined();
    });

    it('leaves `records/api_keys`, an entity a contract may declare, a records on-path', () => {
        expect(classifyOnPath('records/api_keys')).toBe('records');
        expect(renamedSectionGuidance('records/api_keys')).toBeUndefined();
    });
});
