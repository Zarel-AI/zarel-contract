// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * An `AuthorizationGrant` is discriminated by its kind: every operational kind carries the `name` of its
 * on-path and a `config` or `system` grant carries none, so a consumer narrows on `kind` where it used
 * to check `name`.
 */
import { InfrastructureError } from '@zarel-ai/core';
import {
    iterateGrants,
    isGrantOfKind,
    requireOperationalName,
    type AuthorizationConfig,
    type AuthorizationGrant,
} from '../src/domain/types/authorization';

const AUTHORIZATION: AuthorizationConfig = [{
    role: 'agent',
    grants: [
        { on: 'records/orders', actions: [{ read: { fields: { kind: 'all' } } }] },
        { on: 'flows/instances/refund', actions: [{ start: {} }] },
        { on: 'llm/services/primary', actions: [{ use: {} }] },
        { on: 'channels/whatsapp', actions: [{ use: {} }] },
        { on: 'mcp/stripe/charge', actions: [{ call: {} }] },
        { on: 'channels/credentials', actions: [{ read: {} }] },
    ],
}] as unknown as AuthorizationConfig;

describe('iterateGrants yields a name exactly for the operational kinds', () => {
    const grants: AuthorizationGrant[] = [...iterateGrants(AUTHORIZATION)];

    it('names each operational grant by what follows its prefix', () => {
        const named = grants.filter((g) => g.kind !== 'config' && g.kind !== 'system').map((g) => [g.kind, g.name]);
        expect(named).toEqual([
            ['records', 'orders'],
            ['flows', 'refund'],
            ['llm_services', 'primary'],
            ['channels', 'whatsapp'],
            ['mcp', 'stripe/charge'],
        ]);
    });

    it('names no config grant, even on a path that starts with an operational prefix', () => {
        const config = grants.filter((g) => g.kind === 'config');
        expect(config.map((g) => [g.onPath, g.name])).toEqual([['channels/credentials', undefined]]);
    });

    it('isGrantOfKind selects one kind, narrowed to carry its name', () => {
        const names: string[] = grants.filter(isGrantOfKind('records')).map((g) => g.name);
        expect(names).toEqual(['orders']);
    });
});

describe('requireOperationalName', () => {
    it('answers the name of an operational on-path', () => {
        expect(requireOperationalName('records/orders')).toBe('orders');
    });

    it.each(['channels/credentials', 'authorization', 'records/'])('throws an InfrastructureError for %s, which names no target', (onPath) => {
        expect(() => requireOperationalName(onPath)).toThrow(InfrastructureError);
    });
});
