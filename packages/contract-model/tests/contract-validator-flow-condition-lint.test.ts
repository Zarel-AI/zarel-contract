// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * QI-N7 gate (NG-2) — authoring fail-fast on an unknown flow reference.
 *
 * Flow completion is now a `system.event` rule (`event: flow.completed|flow.failed`)
 * whose flow selector lives in `condition: "flow == '<literal>'"` — a BARE payload
 * comparison. A typo in that literal must be caught at authoring/import time — never
 * degraded to a silent runtime no-match. The condition-aware lint
 * (contract-validator-flow.ts) parses the condition, validates each bare
 * `flow == '<literal>'` comparison against the declared flow names, and rejects the
 * dotted `event.flow == '<literal>'` form (which fails closed at runtime).
 */

import { SystemContractSchema, validateEventDefinitions, type SystemContract } from '../src/parser/index';

function contractWithFlowRule(rule: Record<string, unknown>): SystemContract {
    return SystemContractSchema.parse({
        metadata: { name: 'test-tenant' },
        roles: [{ name: 'admin' }],
        entities: [{
            name: 'tickets',
            fields: [{ name: 'title', type: 'string', required: true }],
        }],
        schemas: [{ name: 's1', fields: [{ name: 'a', type: 'string' }] }],
        capabilities: [{ type: 'validation', name: 'cap1', config: { schema_ref: 's1' } }],
        flows: [{
            name: 'credit_limit_flow',
            trigger: { type: 'conversational', intent: 'user needs a credit limit' },
            steps: [{ name: 's1', capability: 'cap1', input: { a: '{{trigger.a}}' } }],
        }],
        events: { rules: [rule] },
    });
}

describe('QI-N7 — condition-aware flow-name lint on system.event flow rules', () => {
    it('rejects a rule conditioning on bare `flow` naming no declared flow', () => {
        const contract = contractWithFlowRule({
            name: 'on_typoed_flow',
            on: 'system.event',
            event: 'flow.completed',
            condition: 'flow == \'typoed_flow\'',
            do: [{ type: 'webhook', emit: 'x.done', payload: { include: ['flow'] } }],
        });
        expect(() => validateEventDefinitions(contract)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/typoed_flow/)]) }));
    });

    it('accepts a rule conditioning on bare `flow` naming a declared flow', () => {
        const contract = contractWithFlowRule({
            name: 'on_declared_flow',
            on: 'system.event',
            event: 'flow.completed',
            condition: 'flow == \'credit_limit_flow\'',
            do: [{ type: 'webhook', emit: 'x.done', payload: { include: ['flow'] } }],
        });
        expect(() => validateEventDefinitions(contract)).not.toThrow();
    });

    it('rejects the dotted `event.flow` form even for a declared flow (fails closed at runtime)', () => {
        const contract = contractWithFlowRule({
            name: 'on_dotted_event_flow',
            on: 'system.event',
            event: 'flow.completed',
            condition: 'event.flow == \'credit_limit_flow\'',
            do: [{ type: 'webhook', emit: 'x.done', payload: { include: ['flow'] } }],
        });
        expect(() => validateEventDefinitions(contract)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/event\.flow/)]) }));
    });

    it('REJECTS a flow rule with no `flow` comparison (would react to every flow — [1])', () => {
        const contract = contractWithFlowRule({
            name: 'on_any_flow',
            on: 'system.event',
            event: 'flow.failed',
            do: [{ type: 'webhook', emit: 'x.failed', payload: { include: ['flow'] } }],
        });
        expect(() => validateEventDefinitions(contract)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/must scope to a flow/)]) }));
    });

    it('REJECTS a mistyped selector field (flow_name instead of flow) — no flow comparison ([2])', () => {
        const contract = contractWithFlowRule({
            name: 'on_flow_name_typo',
            on: 'system.event',
            event: 'flow.completed',
            condition: 'flow_name == \'credit_limit_flow\'',
            do: [{ type: 'webhook', emit: 'x.done', payload: { include: ['flow'] } }],
        });
        expect(() => validateEventDefinitions(contract)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/must scope to a flow/)]) }));
    });

    it('rejects a typoed flow nested inside a compound condition', () => {
        const contract = contractWithFlowRule({
            name: 'on_compound_typo',
            on: 'system.event',
            event: 'flow.failed',
            condition: 'outcome == \'failed\' and flow == \'typoed_flow\'',
            do: [{ type: 'webhook', emit: 'x.failed', payload: { include: ['flow'] } }],
        });
        expect(() => validateEventDefinitions(contract)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/typoed_flow/)]) }));
    });

    // [4] ANY dotted event.<field> in a condition fails closed at runtime — not just event.flow.
    it('rejects a dotted `event.outcome` condition (fails closed at runtime), not only event.flow', () => {
        const contract = contractWithFlowRule({
            name: 'on_dotted_event_outcome',
            on: 'system.event',
            event: 'flow.completed',
            condition: 'event.outcome == \'completed\'',
            do: [{ type: 'webhook', emit: 'x.done', payload: { include: ['flow'] } }],
        });
        expect(() => validateEventDefinitions(contract)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/event\.outcome/)]) }));
    });

    // [5] the flow-name existence check applies to `!=` (any comparison), not just `==`.
    it('rejects a typoed flow used with `!=` (not only `==`)', () => {
        const contract = contractWithFlowRule({
            name: 'on_neq_typo',
            on: 'system.event',
            event: 'flow.completed',
            condition: 'flow != \'typoed_flow\'',
            do: [{ type: 'webhook', emit: 'x.done', payload: { include: ['flow'] } }],
        });
        expect(() => validateEventDefinitions(contract)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/typoed_flow/)]) }));
    });

    // A non-`flow` business field compared to a value that COINCIDES with a declared flow
    // name is legitimate (not a typo) and must NOT be rejected — no "did-you-mean" heuristic.
    it('accepts a non-`flow` field compared to a flow-named literal (no false-positive)', () => {
        const contract = contractWithFlowRule({
            name: 'on_business_field',
            on: 'system.event',
            event: 'flow.completed',
            condition: 'flow == \'credit_limit_flow\' and outcome == \'credit_limit_flow\'',
            do: [{ type: 'webhook', emit: 'x.done', payload: { include: ['flow'] } }],
        });
        expect(() => validateEventDefinitions(contract)).not.toThrow();
    });

    // NG-2 Option B — the typed `flow:` selector is the discoverable primary. It scopes the
    // rule on its own (no condition needed) and is validated against declared flows.
    describe('typed `flow:` selector (Option B)', () => {
        it('accepts a rule scoped by a typed `flow:` naming a declared flow, no condition', () => {
            const contract = contractWithFlowRule({
                name: 'on_typed_flow',
                on: 'system.event',
                event: 'flow.completed',
                flow: 'credit_limit_flow',
                do: [{ type: 'webhook', emit: 'x.done', payload: { include: ['flow'] } }],
            });
            expect(() => validateEventDefinitions(contract)).not.toThrow();
        });

        it('rejects a typed `flow:` naming no declared flow (typo caught at authoring time)', () => {
            const contract = contractWithFlowRule({
                name: 'on_typed_typo',
                on: 'system.event',
                event: 'flow.failed',
                flow: 'typoed_flow',
                do: [{ type: 'webhook', emit: 'x.failed', payload: { include: ['flow'] } }],
            });
            expect(() => validateEventDefinitions(contract)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/typoed_flow/)]) }));
        });

        it('the typed `flow:` satisfies the mandatory-scope requirement (no "must scope" error)', () => {
            const contract = contractWithFlowRule({
                name: 'on_typed_no_condition',
                on: 'system.event',
                event: 'flow.failed',
                flow: 'credit_limit_flow',
                do: [{ type: 'webhook', emit: 'x.failed', payload: { include: ['flow'] } }],
            });
            expect(() => validateEventDefinitions(contract)).not.toThrow();
        });

        it('accepts `flow:` alongside an extra non-scope condition filter', () => {
            const contract = contractWithFlowRule({
                name: 'on_typed_plus_filter',
                on: 'system.event',
                event: 'flow.completed',
                flow: 'credit_limit_flow',
                condition: 'outcome == \'completed\'',
                do: [{ type: 'webhook', emit: 'x.done', payload: { include: ['flow'] } }],
            });
            expect(() => validateEventDefinitions(contract)).not.toThrow();
        });

        it('still rejects a dotted `event.*` condition even when `flow:` is set', () => {
            const contract = contractWithFlowRule({
                name: 'on_typed_dotted',
                on: 'system.event',
                event: 'flow.completed',
                flow: 'credit_limit_flow',
                condition: 'event.outcome == \'completed\'',
                do: [{ type: 'webhook', emit: 'x.done', payload: { include: ['flow'] } }],
            });
            expect(() => validateEventDefinitions(contract)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/event\.outcome/)]) }));
        });

        // [code-review #2] a `flow:` on a NON-flow.* system.event rule reads a payload key that
        // event never carries → silent never-match. Must be rejected at authoring.
        it('rejects a typed `flow:` on a non-flow.* system.event rule (lifecycle.*)', () => {
            const contract = contractWithFlowRule({
                name: 'on_lifecycle_with_flow',
                on: 'system.event',
                event: 'lifecycle.provision_completed',
                flow: 'credit_limit_flow',
                do: [{ type: 'webhook', emit: 'x.done', payload: { include: ['tenant_name'] } }],
            });
            expect(() => validateEventDefinitions(contract)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/only valid on flow\.completed/)]) }));
        });

        // ADR-0138 FR-011 routed flow references through a collector that runs in a
        // FIRST pass, before the structural checks. That pass must stay scoped to
        // flow.* events: on any other system.event a `flow:` is rejected outright, so
        // reporting the name as unresolved would mask the real defect and send the
        // author to fix a name that would still be rejected once corrected.
        it('reports the selector misuse, not the unresolved name, when BOTH are wrong', () => {
            const contract = contractWithFlowRule({
                name: 'on_lifecycle_with_ghost_flow',
                on: 'system.event',
                event: 'lifecycle.provision_completed',
                flow: 'ghost_flow',
                do: [{ type: 'webhook', emit: 'x.done', payload: { include: ['tenant_name'] } }],
            });
            expect(() => validateEventDefinitions(contract)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/only valid on flow\.completed/)]) }));
            expect(() => validateEventDefinitions(contract)).not.toThrow(/does not resolve/);
        });

        // [code-review #3] a typed `flow:` AND a `flow ==` condition can silently contradict
        // (`flow: A` + "flow == 'B'" never matches). Require exactly one scope mechanism.
        it('rejects a typed `flow:` combined with a `flow ==` condition (mutually exclusive)', () => {
            const contract = contractWithFlowRule({
                name: 'on_typed_and_condition',
                on: 'system.event',
                event: 'flow.completed',
                flow: 'credit_limit_flow',
                condition: 'flow == \'credit_limit_flow\'',
                do: [{ type: 'webhook', emit: 'x.done', payload: { include: ['flow'] } }],
            });
            expect(() => validateEventDefinitions(contract)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/not both/)]) }));
        });
    });
});
