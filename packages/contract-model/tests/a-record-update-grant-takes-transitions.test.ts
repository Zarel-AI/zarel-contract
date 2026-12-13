// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `transitions`: a record `update` is confined to some transitions of the entity's state machine by the transitions its
 * state field's entry carries INSIDE `fields` (a transition lives inside the field it moves; `update` has no grant-level `transitions`).
 * They parse on `update` of `records/<entity>` and nowhere else, never empty, only as `<from>-><to>` with no `<field>.` prefix, and the
 * flat grant stream carries them qualified. Parsing alone is safe only while no contract names one: the floor judges it in the same delivery.
 *
 * Contract-package-only (no DB).
 */
import { ContractParser } from '@zarel-ai/contract-model/authoring';
import { buildAuthorizationConfig, iterateGrants, qualifiersFor, type AuthorizationConfig } from '@zarel-ai/contract-model/authoring/schemas';

function yamlWith(grant: string[]): string {
    return [
        'spec_version: "1.0"', 'metadata:', '  name: test-tenant-edges', 'roles:', '  - name: driver',
        'authorization:', '  - role: driver', '    grants:', ...grant,
    ].join('\n');
}

const refusalOf = (grant: string[]): string => {
    try {
        ContractParser.parse(yamlWith(grant), { effectiveContractRules: 'deferred' });
    } catch (e) {
        return String((e as Error).message);
    }
    return '';
};

describe('transitions — inside the field of a record `update`', () => {
    const status = (transitions: string): string => `{ fields: { kind: only, only: [{ field: status, transitions: ${transitions} }] } }`;

    it('parses on `update` and is carried by the flat grant stream', () => {
        // The grammar alone: that the transition exists in the entity's machine is judged with the stored contract (a-grant-transition-names-a-transition-of-the-entity).
        const parsed = ContractParser.parse(yamlWith([
            '      - on: records/orders', '        actions:', '          - read: { fields: { kind: all } }',
            `          - update: ${status('{ kind: only, only: [{ transition: "ready->delivering" }] }')}`,
        ]), { effectiveContractRules: 'deferred' });
        const grants = [...iterateGrants(parsed.authorization as AuthorizationConfig)];
        expect(grants.map((g) => [g.action, g.fields, g.transitions])).toEqual([['read', undefined, undefined], ['update', ['status'], ['status.ready->delivering']]]);
    });

    it('is `every transition of the field` as `{ kind: all }`, which the stream carries as the field\'s bare name', () => {
        const parsed = ContractParser.parse(yamlWith(['      - on: records/orders', '        actions:', `          - update: ${status('{ kind: all }')}`]), { effectiveContractRules: 'deferred' });
        expect([...iterateGrants(parsed.authorization as AuthorizationConfig)].map((g) => g.transitions)).toEqual([['status']]);
    });

    it('is no qualifier of `update` itself: a grant-level `transitions` is refused', () => {
        expect(refusalOf(['      - on: records/orders', '        actions:', '          - update: { fields: { kind: all }, transitions: { kind: all } }'])).toMatch(/transitions.*not applicable/);
    });

    it('is refused on every other record action, inside a field as beside it', () => {
        for (const action of ['create', 'read', 'delete', 'list']) {   // `update` takes it inside a field, `approve` as a selector of its own
            expect(refusalOf(['      - on: records/orders', '        actions:', `          - ${action}: { transitions: { kind: all } }`])).toMatch(/transitions.*not applicable/);
            expect(refusalOf(['      - on: records/orders', '        actions:', `          - ${action}: { fields: { kind: only, only: [{ field: status, transitions: { kind: all } }] } }`])).toMatch(/qualifies an 'update' grant/);
        }
    });

    it('is taken by `approve` with `checks`, and `checks` by no other action', () => {
        const ok = ContractParser.parse(yamlWith(['      - on: records/orders', '        actions:', '          - read: { fields: { kind: all } }', '          - approve: { checks: { kind: all }, transitions: { kind: only, only: [{ field: status, transitions: { kind: only, only: [{ transition: "a->b" }] } }] } }']), { effectiveContractRules: 'deferred' });
        const stream = [...iterateGrants(ok.authorization as AuthorizationConfig)];
        expect(stream.map((g) => [g.action, g.transitions])).toEqual([['read', undefined], ['approve', ['status.a->b']]]);
        const withChecks = ContractParser.parse(yamlWith(['      - on: records/orders', '        actions:', '          - approve: { transitions: { kind: all }, checks: { kind: only, only: [big_refund] } }']), { effectiveContractRules: 'deferred' });
        expect([...iterateGrants(withChecks.authorization as AuthorizationConfig)].map((g) => g.checks)).toEqual([['big_refund']]);
        expect(refusalOf(['      - on: records/orders', '        actions:', '          - update: { checks: { kind: all } }'])).toMatch(/checks.*not applicable/);
        expect(refusalOf(['      - on: records/orders', '        actions:', '          - approve: { fields: { kind: only, only: [{ field: x }] } }'])).toMatch(/fields.*not applicable/);
        // An `approve` that decides neither a transition nor a check grants nothing.
        expect(refusalOf(['      - on: records/orders', '        actions:', '          - approve: { transitions: { kind: none }, checks: { kind: none } }'])).toMatch(/decides no transition and no check/);
    });

    it('is refused on another family, empty, malformed, and as `none`', () => {
        expect(refusalOf(['      - on: flows/f', '        actions:', '          - start: { transitions: { kind: all } }'])).not.toBe('');
        expect(refusalOf(['      - on: records/orders', '        actions:', `          - update: ${status('{ kind: only, only: [] }')}`])).toMatch(/at least one transition/);
        expect(refusalOf(['      - on: records/orders', '        actions:', `          - update: ${status('{ kind: only, only: [{ transition: "ab" }] }')}`])).toMatch(/<from>-><to>/);
        // A `<field>.` prefix is not written inside the field it names.
        expect(refusalOf(['      - on: records/orders', '        actions:', `          - update: ${status('{ kind: only, only: [{ transition: "status.a->b" }] }')}`])).toMatch(/<from>-><to>/);
        expect(refusalOf(['      - on: records/orders', '        actions:', `          - update: ${status('{ kind: none }')}`])).not.toBe('');
    });

    it('is the action\'s to admit', () => {
        expect(qualifiersFor('records', 'update')).toEqual(['fields', 'when']);
        expect(qualifiersFor('records', 'create')).toEqual(['fields', 'when']);
        expect(qualifiersFor('records', 'approve')).toEqual(['transitions', 'checks']);
    });

    it('survives the flat stream and back', () => {
        const config: AuthorizationConfig = [{ role: 'driver', grants: [{ on: 'records/orders', actions: [{ read: { fields: { kind: 'all' } } }, { update: { fields: { kind: 'all' } } }] }] }];
        expect(buildAuthorizationConfig(iterateGrants(config))).toEqual(config);
    });

    it('survives it with a field\'s transitions inside, which the stream lowers and builds back', () => {
        const config: AuthorizationConfig = [{ role: 'driver', grants: [{ on: 'records/orders', actions: [{ update: { fields: { kind: 'only', only: [{ field: 'total' }, { field: 'status', transitions: { kind: 'only', only: [{ transition: 'a->b' }] } }] } } }] }] }];
        expect(buildAuthorizationConfig(iterateGrants(config))).toEqual(config);
    });
});
