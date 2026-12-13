// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The action surface is judged over the contract a publish or a granular edit leaves the
 * tenant holding, and the document check defers only the rule that reads the rest of it.
 *
 * `POST/PUT/PATCH /contract/actions` parse one action's shape and no contract, so every rule
 * `validateActionSurface` states was optional there. `actionSurfaceViolations` is the same five
 * rules as refusals, judged over `storedContractShapeOf` by `effectiveContractRefusals`.
 *
 * `alias-shadows-tool` reads the entities and grants a contract composes tools from, which an
 * `upsert` fragment does not hold whole: a fragment exposing `get_tickets` collides with a
 * `tickets` entity only storage declares. It is deferred with the other rules over the stored
 * contract. `reserved-namespace`, `unique-action-name` and `valid-verb` are each action's own and
 * its section's, so the document is judged by them whatever the option says.
 */
import { ValidationError } from '@zarel-ai/core';
import { actionSurfaceViolations } from '../src/parser/contract-validator-action-surface';
import { validateContract } from '../src/parser/contract-validator';
import { SystemContractSchema, type SystemContract } from '../src/parser/contract-schema';
import { storedContractShapeOf, type StoredContractSource } from '../src/parser/contract-validator-stored';

/** A fragment exposing an alias named after the read tool of an entity the fragment declares. */
function shadowing(extra: ReadonlyArray<Record<string, unknown>> = []): SystemContract {
    return SystemContractSchema.parse({
        entities: [{ name: 'tickets', fields: [{ name: 'title', type: 'string' }] }],
        roles: [{ name: 'agent' }],
        authorization: [{ role: 'agent', grants: [{ on: 'records/tickets', actions: [{ read: { fields: { kind: 'all' } } }] }] }],
        actions: [{ name: 'get_tickets', entity: 'tickets', type: 'update', expose_as_mcp_tool: true, effects: { writes: [{ entity: 'tickets', field: 'title' }] } }, ...extra],
    });
}

/** A stored contract, as `loadTenantContract` answers it: the loaded field spells its type `field_type`. */
function stored(actions: StoredContractSource['actions']): StoredContractSource {
    return {
        entities: [{ name: 'tickets', fields: [{ name: 'title', field_type: 'string' }] }],
        roles: [{ name: 'agent' }],
        authorization: [{ role: 'agent', grants: [{ on: 'records/tickets', actions: [{ read: { fields: { kind: 'all' } } }] }] }],
        actions,
    } as unknown as StoredContractSource;
}

describe('the action surface is judged over the contract an edit leaves', () => {
    it('refuses the alias over the document when it is judged over itself', () => {
        for (const options of [undefined, { effectiveContractRules: 'document' as const }]) {
            expect(() => validateContract(shadowing(), options)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/violates rule "alias-shadows-tool"/)]) }));
        }
    });

    it('leaves the alias to the stored contract when the publish defers', () => {
        expect(() => validateContract(shadowing(), { effectiveContractRules: 'deferred' })).not.toThrow();
    });

    it('still judges each action\'s own rules and its section\'s names on the document when the publish defers', () => {
        const repeated = shadowing([
            { name: 'close_ticket', entity: 'tickets', type: 'update', effects: { writes: [{ entity: 'tickets', field: 'title' }] } },
            { name: 'close_ticket', entity: 'tickets', type: 'delete' },
        ]);
        expect(() => validateContract(repeated, { effectiveContractRules: 'deferred' })).toThrow(ValidationError);
        expect(() => validateContract(repeated, { effectiveContractRules: 'deferred' })).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/violates rule "unique-action-name"/)]) }));
        expect(() => validateContract(repeated, { effectiveContractRules: 'deferred' })).not.toThrow(/alias-shadows-tool/);
    });

    it('judges every rule over the contract a tenant holds', () => {
        const refusals = actionSurfaceViolations(storedContractShapeOf(stored([
            { name: 'get_tickets', entity: 'tickets', type: 'update', expose_as_mcp_tool: true, effects: { writes: [{ entity: 'tickets', field: 'title' }] } },
            { name: 'entity', entity: 'tickets', type: 'update', effects: { writes: [{ entity: 'tickets', field: 'title' }] } },
            { name: 'reopen', entity: 'tickets', type: 'reopen' },
            { name: 'reopen', entity: 'tickets', type: 'update', effects: { writes: [{ entity: 'tickets', field: 'title' }] } },
        ] as never)));

        expect(refusals).toHaveLength(4);
        expect(refusals.join('\n')).toMatch(/Action 'get_tickets' violates rule "alias-shadows-tool"/);
        expect(refusals.join('\n')).toMatch(/Action 'entity' violates rule "reserved-namespace"/);
        expect(refusals.join('\n')).toMatch(/Action 'reopen' violates rule "valid-verb"/);
        expect(refusals.join('\n')).toMatch(/Action 'reopen' violates rule "unique-action-name"/);
    });

    it('answers nothing for a stored action surface that breaks no rule, an alias replacing its own generic included', () => {
        expect(actionSurfaceViolations(storedContractShapeOf(stored([
            { name: 'read_ticket_summary', entity: 'tickets', type: 'read', expose_as_mcp_tool: true },
            { name: 'get_tickets', entity: 'tickets', type: 'read', expose_as_mcp_tool: true },
        ] as never)))).toEqual([]);
    });
});
