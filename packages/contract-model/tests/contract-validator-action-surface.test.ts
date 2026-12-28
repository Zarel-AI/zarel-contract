// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * ADR-0085: action-surface validator tests (FR-001a / FR-003 / US3 acceptance scenarios).
 */

import { ValidationError } from '@zarel-ai/core';
import { validateActionSurface } from '../src/parser/contract-validator-action-surface';
import type { SystemContract } from '../src/parser/contract-schema';

/** What a `create` or `update` action declares it writes: its whole input. */
const WRITES_NOTE = { writes: [{ entity: 'orders', field: 'note' }] };

function makeContract(overrides: Partial<SystemContract> = {}): SystemContract {
    return {
        spec_version: '1.0' as never,
        metadata: { name: 'test-tenant' } as never,
        roles: [] as never,
        entities: [{ name: 'orders', label: 'Order', description: '', fields: [{ name: 'note', type: 'string' }] }] as never,
        // THE `authorization` ROOT, WHICH IS WHERE RECORD GRANTS ACTUALLY LIVE. A first
        // draft of this fixture invented `policies` on the entity and asserted against it with
        // `as never`; the authoring `EntitySchema` is `.strict()` and has no such key, so the
        // record half of the rule reserved nothing and the whole describe block passed over a
        // contract with no tools at all. A code review caught it by running the validator against
        // a real contract.
        authorization: [{
            role: 'admin',
            grants: [{ on: 'records/orders', actions: [{ read: { fields: { kind: 'all' } } }, { update: { fields: { kind: 'only', only: [{ field: 'status' }] } } }] }],
        }] as never,
        ...overrides,
    } as SystemContract;
}

describe('validateActionSurface (ADR-0085 / FR-001a / FR-003)', () => {
    it('accepts a clean actions block', () => {
        const c = makeContract({
            actions: [
                { name: 'place_order', entity: 'orders', type: 'create', effects: WRITES_NOTE } as never,
                { name: 'cancel_order', entity: 'orders', type: 'update', effects: WRITES_NOTE } as never,
            ] as never,
        });
        expect(() => validateActionSurface(c)).not.toThrow();
    });

    it('rejects duplicate action names with rule and offending value in the message', () => {
        const c = makeContract({
            actions: [
                { name: 'place_order', entity: 'orders', type: 'create', effects: WRITES_NOTE } as never,
                { name: 'place_order', entity: 'orders', type: 'update', effects: WRITES_NOTE } as never,
            ] as never,
        });
        expect(() => validateActionSurface(c)).toThrow(ValidationError);
        try { validateActionSurface(c); } catch (e) {
            const msg = (e as ValidationError).errors.join(', ');
            expect(msg).toContain('place_order');
            expect(msg).toContain('unique-action-name');
        }
    });

    it('allows two actions covering the same (entity, verb) pair (ADR-0085)', () => {
        // The suppression rule remains deterministic — suppress the bare
        // entity intent if ANY action covers the pair. The two actions
        // appear independently in `## Available Actions` with their
        // distinct `action.<name>` intent strings.
        const c = makeContract({
            actions: [
                { name: 'update_order_status', entity: 'orders', type: 'update', effects: WRITES_NOTE } as never,
                { name: 'cancel_order', entity: 'orders', type: 'update', effects: WRITES_NOTE } as never,
            ] as never,
        });
        expect(() => validateActionSurface(c)).not.toThrow();
    });

    it('rejects action name equal to a reserved namespace (FR-001a)', () => {
        const c = makeContract({
            actions: [
                { name: 'entity', entity: 'orders', type: 'create', effects: WRITES_NOTE } as never,
            ] as never,
        });
        expect(() => validateActionSurface(c)).toThrow(ValidationError);
        try { validateActionSurface(c); } catch (e) {
            const msg = (e as ValidationError).errors.join(', ');
            expect(msg).toContain('reserved-namespace');
            expect(msg).toContain('entity');   // offending value present in message
            expect(msg).toContain('Rename the action');
        }
    });

    it('rejects an action whose type is not a valid entity verb', () => {
        const c = makeContract({
            actions: [
                { name: 'broken_action', entity: 'orders', type: 'invent' } as never,
            ] as never,
        });
        expect(() => validateActionSurface(c)).toThrow(ValidationError);
        try { validateActionSurface(c); } catch (e) {
            const msg = (e as ValidationError).errors.join(', ');
            expect(msg).toContain('valid-verb');
            expect(msg).toContain('invent');
        }
    });

    /**
     * ══ AN ALIAS MAY NOT SHADOW A TOOL THAT ALREADY EXISTS ═══════════════════════════
     *
     * `registerActionAliasTools` pushes one alias per exposed action with NO dedup, after the
     * workflow and management registrars have run, and the MCP SDK throws on the second claim of
     * a name. Verified by running it:
     *
     *     THROWS: Tool bootstrap_state_machine_instance is already registered
     *
     * `createServerAsync` has no `try`/`catch`, so one colliding name takes down the ENTIRE
     * per-user tool surface — and `GET /runtime/tools/mcp/list` composes that same
     * server, so it answers 500 alongside the dead session. The parser is the only seam that can
     * tell the author, which is why the refusal is here and not at registration.
     */
    describe('an exposed alias cannot shadow an existing tool', () => {
        it.each([
            ['a workflow tool', 'get_flow_instance'],
            ['a workflow tool', 'list_state_machine_events'],
            ['a management tool', 'assign_role'],
            // `get_orders` is `(orders, read)`, which this action does not cover, so that generic tool
            // still registers and the alias claims the name a second time. Without this row the
            // own-pair exemption below could widen into "any composed record name is fine".
            ['the composed record tool for a granted verb it does not cover', 'get_orders'],
        ])('refuses %s: %s', (_family, name) => {
            const c = makeContract({
                actions: [{ name, entity: 'orders', type: 'update', effects: WRITES_NOTE, expose_as_mcp_tool: true } as never] as never,
            });

            expect(() => validateActionSurface(c)).toThrow(ValidationError);
            try { validateActionSurface(c); } catch (e) {
                expect((e as ValidationError).errors.join(', ')).toContain('alias-shadows-tool');
                expect((e as ValidationError).errors.join(', ')).toContain(name);
            }
        });

        it('refuses a state-machine name composed from THIS contract\'s own transition field', () => {
            const c = makeContract({
                entities: [{
                    name: 'orders', label: 'Order', description: '',
                    fields: [{ name: 'status', transitions: [{ from: 'a', to: 'b' }] }],
                }] as never,
                actions: [{
                    name: 'request_orders_status_transition', entity: 'orders', type: 'update',
                    expose_as_mcp_tool: true, effects: { writes: [{ entity: 'orders', field: 'status' }] },
                } as never] as never,
            });

            // The reserved set is COMPOSED per contract, not a fixed list: this name only exists
            // because this tenant declared a transition on `orders.status`.
            expect(() => validateActionSurface(c)).toThrow(ValidationError);
        });

        it('ACCEPTS a name composed from a verb the entity does NOT grant — the control', () => {
            // `delete_orders` is not a tool: `orders` grants only read and update, so
            // `EntityToolGenerator` registers no delete tool and there is nothing to collide with.
            // Reserving all five verbs would refuse a contract that publishes today, which a
            // review measured as a re-publish regression for existing tenants.
            const c = makeContract({
                actions: [{ name: 'delete_orders', entity: 'orders', type: 'update', effects: WRITES_NOTE, expose_as_mcp_tool: true } as never] as never,
            });

            expect(() => validateActionSurface(c)).not.toThrow();
        });

        it('ACCEPTS the generic name of the action\'s OWN pair — the alias replaces it', () => {
            // `createServerAsync` withholds the generic tool for every pair an exposed action
            // covers (`genericPairs = granted \\ aliased`), so an action named `update_orders`
            // covering `(orders, update)` registers exactly ONCE. Refusing it would reject a legal
            // contract for a conflict the registrar has already resolved — and the first version
            // of this suite pinned the refusal as correct.
            const c = makeContract({
                actions: [{ name: 'update_orders', entity: 'orders', type: 'update', effects: WRITES_NOTE, expose_as_mcp_tool: true } as never] as never,
            });

            expect(() => validateActionSurface(c)).not.toThrow();
        });

        it('ACCEPTS the same name when the action registers no tool — the control', () => {
            // The collision is a registration conflict. An action without `expose_as_mcp_tool`
            // registers nothing, is dispatched by name through `POST /runtime/actions/:name`, and
            // shadows nothing. A rule that refused it would forbid a legal contract.
            const c = makeContract({
                actions: [{ name: 'get_flow_instance', entity: 'orders', type: 'update', effects: WRITES_NOTE } as never] as never,
            });

            expect(() => validateActionSurface(c)).not.toThrow();
        });

        it('ACCEPTS a name that merely RESEMBLES a composed one — the second control', () => {
            // `get_order` is not `get_orders`. Without this, a rule matching on a prefix or a
            // substring would look identical to one matching the composed name.
            const c = makeContract({
                actions: [{ name: 'get_order', entity: 'orders', type: 'read', expose_as_mcp_tool: true } as never] as never,
            });

            expect(() => validateActionSurface(c)).not.toThrow();
        });
    });
});

/**
 * An action's `effects.writes` is the closed list of the fields it writes, its whole input, so
 * a publish holds every entry to a field the action can write.
 */
describe('action-writes: an action declares what it writes', () => {
    const FIELDS = [
        { name: 'note', type: 'string' },
        { name: 'total', type: 'number', compute: { expression: '1', strategy: 'read', cache: false } },
        { name: 'status', type: 'enum', options: ['open', 'closed'], transitions: [{ from: 'open', to: 'closed' }] },
    ];
    const contractWith = (action: Record<string, unknown>): SystemContract => makeContract({
        entities: [
            { name: 'orders', label: 'Order', description: '', fields: FIELDS },
            { name: 'invoices', label: 'Invoice', description: '', fields: [{ name: 'note', type: 'string' }] },
        ] as never,
        actions: [action as never] as never,
    });
    const refusals = (action: Record<string, unknown>): string => {
        try { validateActionSurface(contractWith(action)); } catch (e) { return (e as ValidationError).errors.join(' | '); }
        return '';
    };
    const writes = (...fields: Array<[string, string]>): Record<string, unknown> => ({ writes: fields.map(([entity, field]) => ({ entity, field })) });

    it.each(['create', 'update'])('refuses a %s action that declares no writes', (type) => {
        expect(refusals({ name: 'a', entity: 'orders', type })).toMatch(/"action-writes".*declares the fields it writes/);
        expect(refusals({ name: 'a', entity: 'orders', type, effects: { writes: [] } })).toMatch(/"action-writes"/);
    });

    it('refuses an entry on another entity', () => {
        expect(refusals({ name: 'a', entity: 'orders', type: 'update', effects: writes(['invoices', 'note']) }))
            .toMatch(/"action-writes".*'invoices\.note'.*only its own entity, 'orders'/);
    });

    it('refuses an entry that is no field of the entity', () => {
        expect(refusals({ name: 'a', entity: 'orders', type: 'update', effects: writes(['orders', 'nothing']) }))
            .toMatch(/"action-writes".*'nothing', which is no field of 'orders'/);
    });

    it('refuses a computed field', () => {
        expect(refusals({ name: 'a', entity: 'orders', type: 'update', effects: writes(['orders', 'total']) }))
            .toMatch(/"action-writes".*'total', a computed field/);
    });

    it('refuses a governed field on a create, and accepts it on an update — the action that moves it', () => {
        expect(refusals({ name: 'a', entity: 'orders', type: 'create', effects: writes(['orders', 'status']) }))
            .toMatch(/"action-writes".*'status', which a state machine governs/);
        expect(refusals({ name: 'a', entity: 'orders', type: 'update', effects: writes(['orders', 'status']) })).toBe('');
    });

    it.each(['read', 'list', 'delete'])('refuses writes on a %s action, which takes no input', (type) => {
        expect(refusals({ name: 'a', entity: 'orders', type, effects: writes(['orders', 'note']) })).toMatch(/"action-writes".*takes no input/);
        expect(refusals({ name: 'a', entity: 'orders', type })).toBe('');
    });

    it('accepts a create of a stored, ungoverned field of its own entity', () => {
        expect(refusals({ name: 'a', entity: 'orders', type: 'create', effects: writes(['orders', 'note']) })).toBe('');
    });
});

describe('update-reason: an update takes `reason` as why it takes its transition, so it writes no field of that name', () => {
    const withReason = (over: Record<string, unknown>): string => {
        const contract = makeContract({ entities: [{ name: 'orders', label: 'Order', description: '', fields: [{ name: 'reason', type: 'string' }] }] as never, ...over });
        try { validateActionSurface(contract); } catch (e) { return (e as ValidationError).errors.join(' | '); }
        return '';
    };
    const grant = (statement: Record<string, unknown>): Record<string, unknown> => ({ authorization: [{ role: 'clerk', grants: [{ on: 'records/orders', actions: [statement] }] }] });

    it('refuses an update grant that names it', () => {
        expect(withReason(grant({ update: { fields: { kind: 'only', only: [{ field: 'reason' }] } } }))).toMatch(/role 'clerk'.*"update-reason".*'orders\.reason'/);
    });

    it('refuses an update action that writes it', () => {
        const effects = { writes: [{ entity: 'orders', field: 'reason' }] };
        expect(withReason({ actions: [{ name: 'a', entity: 'orders', type: 'update', effects }] })).toMatch(/Action 'a'.*"update-reason"/);
        expect(withReason({ actions: [{ name: 'a', entity: 'orders', type: 'create', effects }] })).toBe('');
    });

    it('refuses a transition whose action writes it', () => {
        const fields = [{ name: 'reason', type: 'string' }, { name: 'status', type: 'enum', transitions: [{ name: 'open->rejected', as: 'reject_order', writes: ['reason'] }] }];
        expect(withReason({ entities: [{ name: 'orders', label: 'Order', description: '', fields }] })).toMatch(/Action 'reject_order'.*"update-reason"/);
    });

    it('accepts a create that writes it, and a reader', () => {
        const fields = { fields: { kind: 'only', only: [{ field: 'reason' }] } };
        expect(withReason(grant({ create: fields }))).toBe('');
        expect(withReason(grant({ read: fields }))).toBe('');
    });
});
