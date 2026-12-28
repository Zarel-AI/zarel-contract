// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A channel's ingress keys are the section `channels/keys` (ADR-0157): the path the section had,
 * `channels/credentials`, is refused at parse naming the section's path, whatever it grants, and no
 * channel may take a name that would make a `channels/<name>` on-path read as a section or as a
 * runtime resource.
 *
 * Contract-package-only (no DB).
 */
import {
    CONTRACT_SECTION_NAMES,
    RENAMED_SECTION_PATHS,
    RUNTIME_RESOURCES,
    classifyOnPath,
    onPathName,
    renamedSectionGuidance,
} from '@zarel-ai/contract-model/authoring/schemas';
import { ChannelNameSchema, RESERVED_CHANNEL_NAMES } from '@zarel-ai/contract-model/authoring/validators';
import { ContractParser } from '../src/authoring';
import { AuthorizationSchema } from '../src/parser/authorization-schemas';

const SECTIONS: ReadonlyArray<string> = CONTRACT_SECTION_NAMES;

const messagesOf = (input: unknown): string[] => {
    const result = AuthorizationSchema.safeParse(input);
    return result.success ? [] : result.error.issues.map((issue) => issue.message);
};

const grantOn = (on: string, action: string): unknown => [{ role: 'admin', grants: [{ on, actions: [{ [action]: {} }] }] }];

const REFUSAL = '\'channels/credentials\' is no section of the contract (ADR-0157): grant on `channels/keys`.';

describe('the section of a channel\'s ingress keys is `channels/keys`', () => {
    it('is a contract section, granted by the section verbs and naming no channel', () => {
        expect(SECTIONS).toContain('channels/keys');
        expect(classifyOnPath('channels/keys')).toBe('config');
        expect(onPathName('channels/keys')).toBeUndefined();
        expect(messagesOf([{ role: 'admin', grants: [{ on: 'channels/keys', actions: [{ read: {} }, { update: {} }] }] }])).toEqual([]);
    });

    it('holds no section under the path it had', () => {
        expect(SECTIONS).not.toContain('channels/credentials');
        expect(classifyOnPath('channels/credentials')).not.toBe('config');
    });
});

describe('a grant on the path the section had is told the section\'s path', () => {
    // `use` is the one action a channel's item path admits, so without the refusal it would parse as a
    // grant on a channel named `credentials`; `read` and `update` are what the section was granted with.
    it.each(['read', 'update', 'use'])('refuses `%s` on `channels/credentials`, naming `channels/keys`', (action) => {
        expect(messagesOf(grantOn('channels/credentials', action))).toEqual([REFUSAL]);
    });

    it('refuses it once, on the grant\'s `on`, and judges none of its statements', () => {
        const result = AuthorizationSchema.safeParse([{
            role: 'admin',
            grants: [{ on: 'channels/credentials', actions: [{ read: {} }, { read: {} }, { execute: {} }] }],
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
            '      - on: channels/credentials',
            '        actions:',
            '          - read: {}',
        ].join('\n');
        expect(() => ContractParser.parse(document)).toThrow(/'channels\/credentials' is no section of the contract \(ADR-0157\): grant on `channels\/keys`\./);
        expect(() => ContractParser.parse(document.replace('channels/credentials', 'channels/keys'))).not.toThrow();
    });

    it('sends every renamed path to a section that exists, and is itself no section', () => {
        expect(Object.keys(RENAMED_SECTION_PATHS)).toEqual(['channels/credentials', 'api_keys']);
        for (const [was, now] of Object.entries(RENAMED_SECTION_PATHS)) {
            expect(SECTIONS).toContain(now);
            expect(SECTIONS).not.toContain(was);
            expect(renamedSectionGuidance(was)).toBe(`'${was}' is no section of the contract (ADR-0157): grant on \`${now}\`.`);
        }
    });

    it('answers any other path with nothing, a name every object inherits included', () => {
        for (const path of ['channels/keys', 'channels', 'channels/whatsapp', 'credentials/channel', 'toString', 'constructor', '__proto__']) {
            expect(renamedSectionGuidance(path)).toBeUndefined();
        }
    });
});

describe('a channel takes no name that an on-path under `channels/` already means', () => {
    it.each(['keys', 'directives', 'bindings', 'credentials'])('refuses a channel named `%s` as reserved', (name) => {
        expect(RESERVED_CHANNEL_NAMES.has(name)).toBe(true);
        const parsed = ChannelNameSchema.safeParse(name);
        expect(parsed.success).toBe(false);
        expect(parsed.success ? [] : parsed.error.issues.map((issue) => issue.message))
            .toEqual(['reserved word: this identifier is not usable as a channel_name name']);
    });

    it('reserves the last segment of every section, renamed section and runtime resource under `channels/`', () => {
        const under = (paths: ReadonlyArray<string>): string[] =>
            paths.filter((path) => path.startsWith('channels/')).map((path) => path.slice('channels/'.length));
        const meant = [
            ...under(SECTIONS),
            ...under(Object.keys(RENAMED_SECTION_PATHS)),
            ...under(RUNTIME_RESOURCES.map((resource) => resource.path)),
        ];
        expect(meant.sort()).toEqual(['bindings', 'credentials', 'directives', 'keys']);
        for (const name of meant) expect(RESERVED_CHANNEL_NAMES.has(name)).toBe(true);
    });

    it('still admits an ordinary channel name', () => {
        expect(ChannelNameSchema.safeParse('whatsapp').success).toBe(true);
        expect(classifyOnPath('channels/whatsapp')).toBe('channels');
    });
});
