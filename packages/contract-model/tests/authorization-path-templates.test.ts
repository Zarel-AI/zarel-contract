// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Published authorization path templates — spec
 * `20260722-185941-authz-structural-keys`, T004/T005.
 *
 * The templates are GENERATED from the canonical vocabulary rather than
 * hand-maintained, so this suite checks the derivation, not a transcription:
 * adding a section to `CONTRACT_SECTION_NAMES` must add its route with no other
 * edit. That property is what keeps the HTTP surface inside ADR-0136's
 * seven-mirror gate.
 */

import {
    AUTHORIZATION_FAMILIES,
    AUTHORIZATION_PATH_TEMPLATES,
    AUTHORIZATION_COLLECTION_TEMPLATE,
    ALL_AUTHORIZATION_ACTIONS,
    CONTRACT_SECTION_NAMES,
    RUNTIME_RESOURCES,
    onPathToPublishedPath,
    publishedPathToOnPath,
    classifyOnPath,
    onPathName,
} from '@zarel-ai/contract-model/authoring/schemas';

describe('authorization path templates (T005)', () => {
    it('emits one template per config section and per runtime resource, `system` among them, plus the operational families', () => {
        // +5: `records`, `flows`, `llm/services`, `channels` (ADR-0141 FR-033) and `mcp`.
        expect(AUTHORIZATION_PATH_TEMPLATES).toHaveLength(CONTRACT_SECTION_NAMES.length + RUNTIME_RESOURCES.length + 5);
        expect(AUTHORIZATION_PATH_TEMPLATES.find((template) => template.onPath === 'system'))
            .toEqual({ kind: 'runtime', onPath: 'system', path: '/contract/authorization/{role}/system', parameters: ['role'], isDynamic: false });
    });

    // The one operational family with TWO name segments, so the template carries two parameters
    // and a URL with fewer or more segments is not one of its grants.
    it('publishes `mcp/{namespace}/{tool}` as two real segments, and only exactly two', () => {
        const mcp = AUTHORIZATION_PATH_TEMPLATES.find((t) => t.kind === 'mcp');
        expect(mcp).toEqual({
            kind: 'mcp',
            onPath: 'mcp/{namespace}/{tool}',
            path: '/contract/authorization/{role}/mcp/{namespace}/{tool}',
            parameters: ['role', 'namespace', 'tool'],
            isDynamic: true,
        });
        expect(publishedPathToOnPath(['mcp', 'stripe', 'create_charge'])).toBe('mcp/stripe/create_charge');
        expect(onPathToPublishedPath('admin', 'mcp/stripe/create_charge')).toBe('/contract/authorization/admin/mcp/stripe/create_charge');
        expect(publishedPathToOnPath(['mcp', 'stripe'])).toBeNull();
        expect(publishedPathToOnPath(['mcp', 'stripe', 'create_charge', 'extra'])).toBeNull();
    });

    it('covers every config section, including the two nested ones', () => {
        const configPaths = AUTHORIZATION_PATH_TEMPLATES.filter((t) => t.kind === 'config').map((t) => t.path);
        expect(configPaths).toContain('/contract/authorization/{role}/channels');
        expect(configPaths).toContain('/contract/authorization/{role}/channels/keys');
        // The whole point: literal segments, so nothing is percent-encoded and
        // the HTTP edge's URI normalization has nothing to corrupt.
        for (const path of configPaths) expect(path).not.toContain('%2F');
    });

    it('applies the ADR-0066 casing rule as a derivable transform, not a lookup', () => {
        const mcp = AUTHORIZATION_PATH_TEMPLATES.find((t) => t.onPath === 'mcp_servers');
        expect(mcp?.path).toBe('/contract/authorization/{role}/mcp-servers');
    });

    it('declares every path parameter that appears in its own template', () => {
        for (const template of AUTHORIZATION_PATH_TEMPLATES) {
            const inPath = [...template.path.matchAll(/\{([a-z_]+)\}/g)].map((m) => m[1]!);
            expect(inPath).toEqual([...template.parameters]);
        }
    });

    it('every template descends from the collection template', () => {
        for (const template of AUTHORIZATION_PATH_TEMPLATES) {
            expect(template.path.startsWith(`${AUTHORIZATION_COLLECTION_TEMPLATE}/`)).toBe(true);
        }
    });

    it('produces no duplicate paths (a collision would make routing order-dependent)', () => {
        const paths = AUTHORIZATION_PATH_TEMPLATES.map((t) => t.path);
        expect(new Set(paths).size).toBe(paths.length);
    });
});

describe('on-path ↔ published-path round-trip', () => {
    const cases = [
        'metadata', 'treatment', 'mcp_servers', 'quotas', 'timezone',
        'channels', 'channels/keys',
        'records/orders', 'flows/instances/intake', 'llm/services/primary', 'system',
    ];

    it.each(cases)('%s survives the round-trip exactly', (onPath) => {
        const published = onPathToPublishedPath('platform_admin', onPath);
        expect(published).not.toBeNull();
        const segments = published!.split('/').slice(4);
        expect(publishedPathToOnPath(segments)).toBe(onPath);
    });

    it('a two-segment config section is not mistaken for an operational path', () => {
        // ADR-0138: `channels/keys` is now two segments, and `mcp_servers`
        // is the section that actually exercises the kebab/snake inverse
        // (`mcp-servers` -> `mcp_servers`) alongside `process-model`.
        expect(publishedPathToOnPath(['channels', 'keys']))
            .toBe('channels/keys');
        expect(classifyOnPath('channels/keys')).toBe('config');
    });

    describe('a flow run\'s on-path is `flows/instances/<flow>`, and nothing else is (ADR-0139 D1)', () => {
        it('refuses the old spelling, with no alias', () => {
            expect(classifyOnPath('flows/intake')).toBeNull();
            expect(publishedPathToOnPath(['flows', 'intake'])).toBeNull();
        });

        it('accepts the new one, classified as the `flows` family, naming the flow', () => {
            expect(classifyOnPath('flows/instances/intake')).toBe('flows');
            expect(onPathName('flows/instances/intake')).toBe('intake');
        });

        it('leaves bare `flows` the config section, and `flows/instances` alone the collection of every flow\'s runs (ADR-0157)', () => {
            expect(classifyOnPath('flows')).toBe('config');
            expect(classifyOnPath('flows/instances')).toBe('runtime');
            expect(classifyOnPath('flows/instances/')).toBeNull();
        });

        it('a flow named `instances` round-trips', () => {
            expect(classifyOnPath('flows/instances/instances')).toBe('flows');
            expect(onPathName('flows/instances/instances')).toBe('instances');
            expect(onPathToPublishedPath('admin', 'flows/instances/instances')).toBe('/contract/authorization/admin/flows/instances/instances');
            expect(publishedPathToOnPath(['flows', 'instances', 'instances'])).toBe('flows/instances/instances');
        });
    });

    it('distinguishes the `flows` config section from a `flows/instances/<name>` grant', () => {
        expect(publishedPathToOnPath(['flows'])).toBe('flows');
        expect(publishedPathToOnPath(['flows', 'instances', 'intake'])).toBe('flows/instances/intake');
        expect(classifyOnPath('flows')).toBe('config');
        expect(classifyOnPath('flows/instances/intake')).toBe('flows');
    });

    it('returns null for an unknown name, so the caller can answer 400 not 404 (FR-012)', () => {
        expect(publishedPathToOnPath(['not_a_section'])).toBeNull();
        expect(publishedPathToOnPath([])).toBeNull();
        expect(onPathToPublishedPath('admin', 'not_a_section')).toBeNull();
    });
});

describe('family declaration is the single source (T004)', () => {
    it('declares every on-path kind exactly once', () => {
        expect(Object.keys(AUTHORIZATION_FAMILIES).sort())
            .toEqual(['channels', 'config', 'flows', 'llm_services', 'mcp', 'records', 'runtime']);
        for (const [kind, family] of Object.entries(AUTHORIZATION_FAMILIES)) {
            expect(family.kind).toBe(kind);
            expect(family.actions.length).toBeGreaterThan(0);
        }
    });

    it('exposes the closed action vocabulary the published schema needs, without duplicates', () => {
        expect(new Set(ALL_AUTHORIZATION_ACTIONS).size).toBe(ALL_AUTHORIZATION_ACTIONS.length);
        for (const family of Object.values(AUTHORIZATION_FAMILIES)) {
            for (const action of family.actions) expect(ALL_AUTHORIZATION_ACTIONS).toContain(action);
        }
    });

    it('admits a condition on the records family alone: `when`, a boolean field of the record', () => {
        const conditioned = Object.values(AUTHORIZATION_FAMILIES).filter((family) => family.qualifiers.includes('when')).map((family) => family.kind);
        expect(conditioned).toEqual(['records']);
        // `conditions` is no qualifier of any family (ADR-0157).
        for (const family of Object.values(AUTHORIZATION_FAMILIES)) expect(family.qualifiers as ReadonlyArray<string>).not.toContain('conditions');
    });
});
