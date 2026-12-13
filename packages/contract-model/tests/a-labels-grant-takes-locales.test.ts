// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `locales`: the qualifier that confines a `labels` write to some locales. The on-path admits it, not the
 * family, so it parses on `labels` and nowhere else, never on `approve`, never empty and never outside the supported
 * set; and the flat grant stream carries it for the checker.
 *
 * Contract-package-only (no DB).
 */
import { ContractParser } from '@zarel-ai/contract-model/authoring';
import { buildAuthorizationConfig, iterateGrants, qualifiersFor, type AuthorizationConfig } from '@zarel-ai/contract-model/authoring/schemas';

function yamlWith(grant: string[]): string {
    return [
        'spec_version: "1.0"', 'metadata:', '  name: test-tenant-locales', 'roles:', '  - name: translator',
        'authorization:', '  - role: translator', '    grants:', ...grant,
    ].join('\n');
}

const refusalOf = (grant: string[]): string => {
    try {
        ContractParser.parse(yamlWith(grant));
    } catch (e) {
        return String((e as Error).message);
    }
    return '';
};

describe('locales — a qualifier of the `labels` on-path', () => {
    it('parses on `labels` update and is carried by the flat grant stream', () => {
        const parsed = ContractParser.parse(yamlWith([
            '      - on: labels', '        actions:', '          - read: {}', '          - update: { locales: { kind: only, only: [es] } }',
        ]));
        const grants = [...iterateGrants(parsed.authorization as AuthorizationConfig)];
        expect(grants.map((g) => [g.action, g.locales])).toEqual([['read', undefined], ['update', ['es']]]);
    });

    it('is refused on any other section, which the family never admitted', () => {
        expect(refusalOf(['      - on: entities', '        actions:', '          - update: { locales: { kind: only, only: [es] } }'])).toMatch(/locales.*not applicable/);
    });

    it('is refused on `approve`, empty, and outside the supported locales', () => {
        expect(refusalOf(['      - on: labels', '        actions:', '          - approve: { locales: { kind: only, only: [es] } }'])).toMatch(/locales.*not applicable/);
        expect(refusalOf(['      - on: labels', '        actions:', '          - update: { locales: { kind: only, only: [] } }'])).toMatch(/at least one locale/);
        expect(refusalOf(['      - on: labels', '        actions:', '          - update: { locales: { kind: only, only: [xx] } }'])).not.toBe('');
    });

    it('is the path\'s to admit: the same action on another section answers no `locales`', () => {
        expect(qualifiersFor('config', 'update', 'labels')).toEqual(['locales']);
        expect(qualifiersFor('config', 'update', 'entities')).toEqual([]);
        expect(qualifiersFor('config', 'update')).toEqual([]);
    });

    it('survives the flat stream and back, which is what a stored grant takes to the export', () => {
        const config: AuthorizationConfig = [{ role: 'translator', grants: [{ on: 'labels', actions: [{ read: {} }, { update: { locales: { kind: 'only', only: ['es'] } } }] }] }];
        expect(buildAuthorizationConfig(iterateGrants(config))).toEqual(config);
    });
});
