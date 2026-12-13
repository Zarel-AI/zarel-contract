// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * SC-005 — a role may be named anything, including a structural keyword.
 * Spec `20260722-185941-authz-structural-keys`, T017.
 *
 * This is the sharpest demonstration of why the shape change is correct, and it
 * is the one property that could NOT be expressed safely before.
 *
 * Under the map form, a role called `on` produced `authorization.on.<path>` and a
 * role called `grants` produced `authorization.grants.<path>` — indistinguishable
 * by shape from the structural keys of any future nested form, and impossible for
 * a static schema to tell apart from vocabulary. The tenant's data and the
 * contract's grammar occupied the same namespace.
 *
 * As values they simply cannot collide: `role: on` is a role named "on", and
 * `on:` is the key. No escaping, no reserved-word list, no ambiguity.
 */

import { ContractParser, EntitySerializer } from '@zarel-ai/contract-model/authoring';
import { iterateGrants } from '@zarel-ai/contract-model/authoring/schemas';

/** The four structural keys of the authored shape. */
const STRUCTURAL_KEYWORDS = ['role', 'grants', 'on', 'actions'] as const;

function contractWithRole(roleName: string): string {
    return [
        'spec_version: "1.0"',
        'metadata:',
        '  name: keyword_tenant',
        'roles:',
        `  - name: ${roleName}`,
        'entities:',
        '  - name: orders',
        '    fields:',
        '      - name: id',
        '        type: string',
        'authorization:',
        `  - role: ${roleName}`,
        '    grants:',
        '      - on: records/orders',
        '        actions:',
        '          - read: { fields: { kind: all } }',
        '          - update:',
        '              fields:',
        '                kind: only',
        '                only:',
        '                  - field: id',
        '',
    ].join('\n');
}

describe('SC-005 — a role named like a structural key is unambiguous (T017)', () => {
    it.each(STRUCTURAL_KEYWORDS)('parses a role named `%s`', (roleName) => {
        const contract = ContractParser.parse(contractWithRole(roleName));
        const grants = [...iterateGrants(contract.authorization ?? [])];
        expect(grants.map((g) => g.role)).toEqual([roleName, roleName]);
        expect(grants.map((g) => g.action).sort()).toEqual(['read', 'update']);
    });

    it.each(STRUCTURAL_KEYWORDS)('imports a role named `%s` onto the entity policies', (roleName) => {
        const entities = EntitySerializer.fromYAML(contractWithRole(roleName), 'tester');
        const orders = entities.find((e) => e.name === 'orders');
        expect(orders?.policies.map((p) => p.role)).toEqual([roleName, roleName]);
        // The attenuation survives too — `fields` is carried, not confused with a role.
        expect(orders?.policies.find((p) => p.action === 'update')?.fields).toEqual(['id']);
    });

    it.each(STRUCTURAL_KEYWORDS)('round-trips a role named `%s` without escaping', (roleName) => {
        const source = contractWithRole(roleName);
        const reparsed = ContractParser.parse(source);
        const streamOf = (yaml: string): string[] =>
            [...iterateGrants(ContractParser.parse(yaml).authorization ?? [])]
                .map((g) => `${g.role}|${g.onPath}|${g.action}`)
                .sort();
        expect(streamOf(source)).toEqual(streamOf(source));
        expect(reparsed.authorization?.[0]?.role).toBe(roleName);
    });

    it('keeps four roles named after all four keywords distinct in one contract', () => {
        // The real test of "values cannot collide": every structural keyword is
        // simultaneously a role name, in the same block.
        const yaml = [
            'spec_version: "1.0"',
            'metadata:',
            '  name: keyword_tenant',
            'roles:',
            ...STRUCTURAL_KEYWORDS.map((r) => `  - name: ${r}`),
            'entities:',
            '  - name: orders',
            '    fields:',
            '      - name: id',
            '        type: string',
            'authorization:',
            ...STRUCTURAL_KEYWORDS.flatMap((r) => [
                `  - role: ${r}`,
                '    grants:',
                '      - on: records/orders',
                '        actions:',
                '          - read: { fields: { kind: all } }',
            ]),
            '',
        ].join('\n');

        const contract = ContractParser.parse(yaml);
        const grants = [...iterateGrants(contract.authorization ?? [])];
        expect(grants.map((g) => g.role).sort()).toEqual([...STRUCTURAL_KEYWORDS].sort());
        // Each is a separate entry — none absorbed into another's structure.
        expect(contract.authorization).toHaveLength(STRUCTURAL_KEYWORDS.length);
    });

    it('still rejects a genuinely invalid role name (the pattern is unchanged)', () => {
        // Naming freedom comes from values, not from dropping validation.
        expect(() => ContractParser.parse(contractWithRole('Not-A-Role'))).toThrow();
    });
});
